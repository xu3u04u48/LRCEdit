const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { configureProfile } = require('../electron/profile.cjs');
const { releaseUpdate, updateFile, verifyInstaller } = require('../electron/updates.cjs');

const version = '0.1.14';
const legacy = `LRCEdit.Setup.${version}.exe`;
const current = `LRCraft.Setup.${version}.exe`;
const bytes = Buffer.from('candidate installer');
const sha512 = createHash('sha512').update(bytes).digest('base64');
const release = (...names) => ({ tag_name: `v${version}`, draft: false, prerelease: false,
  body: '新版說明\n\n**Full Changelog**: GitHub\n', assets: names.map(name => ({ name, state: 'uploaded' })) });
const manifest = (url, extra = {}) => ({ version, path: url, sha512, files: [{ url, sha512, size: bytes.length }], ...extra });

test('accepts the legacy and current release asset names with matching metadata', () => {
  for (const name of [legacy, current]) {
    const update = releaseUpdate('0.1.13', release(name, 'latest.yml'));
    assert.equal(update.notes, '新版說明');
    assert.equal(update.downloadable, true);
    assert.deepEqual(updateFile(update, manifest(name)), { url: name, sha512, size: bytes.length });
  }
  const update = releaseUpdate('0.1.13', release(legacy, current, 'latest.yml'));
  assert.equal(updateFile(update, manifest(current)).url, current);
  assert.equal(updateFile(update, manifest(legacy)).url, legacy);
});

test('rejects arbitrary, mismatched, and unuploaded installer paths', () => {
  const update = releaseUpdate('0.1.13', release(legacy, 'latest.yml'));
  for (const name of [current, 'installer.exe', 'LRCraft.Setup.0.1.13.exe', legacy.toLowerCase(),
    `../${legacy}`, `${legacy}?x=1`, `https://example.com/${legacy}`]) {
    assert.equal(updateFile(update, manifest(name)), null, name);
  }
  assert.equal(releaseUpdate('0.1.13', release(legacy)).downloadable, false);
  const pending = release(legacy, 'latest.yml');
  pending.assets[0].state = 'new';
  assert.equal(releaseUpdate('0.1.13', pending).downloadable, false);
});

test('rejects mismatched versions, paths, checksums, and malformed manifests', () => {
  const update = releaseUpdate('0.1.13', release(legacy, 'latest.yml'));
  for (const extra of [{ version: '0.1.15' }, { path: current }, { sha512: 'mismatch' },
    { files: [null] }, { files: [{ url: legacy, sha512: 'invalid' }] },
    { files: [{ url: legacy, sha512, size: -1 }] }, { files: [{ url: legacy, sha512 }, { url: current, sha512 }] }]) {
    assert.equal(updateFile(update, manifest(legacy, extra)), null);
  }
  assert.equal(releaseUpdate('0.1.14', release(legacy)), null);
  assert.equal(releaseUpdate('0.2.0', release(legacy)), null);
  for (const extra of [{ tag_name: 'v0.1.14-beta' }, { draft: true }, { prerelease: true }]) {
    assert.throws(() => releaseUpdate('0.1.13', { ...release(legacy), ...extra }), /版本格式/);
  }
});

test('verifies actual installer bytes before launch and rejects wrong size or digest', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lrcraft-installer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, legacy);
  await writeFile(file, bytes);
  await verifyInstaller(file, { sha512, size: bytes.length });
  await assert.rejects(() => verifyInstaller(file, { sha512, size: bytes.length + 1 }), /mismatch/);
  await writeFile(file, Buffer.alloc(bytes.length));
  await assert.rejects(() => verifyInstaller(file, { sha512, size: bytes.length }), /mismatch/);
});

test('keeps the existing data and Chromium session folders across repeated startup', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lrcraft-profile-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const profile = path.join(root, 'lrc-editor');
  const files = [path.join('recovery', 'draft.json'), path.join('Local Storage', 'preferences')];
  for (const file of files) {
    await mkdir(path.dirname(path.join(profile, file)), { recursive: true });
    await writeFile(path.join(profile, file), file);
  }
  const paths = { appData: root };
  const app = { getPath: name => paths[name], setPath: (name, value) => { paths[name] = value; } };
  configureProfile(app);
  configureProfile(app);
  assert.equal(paths.userData, profile);
  assert.equal(paths.sessionData, profile);
  for (const file of files) assert.equal(await readFile(path.join(profile, file), 'utf8'), file);
});

test('creates a clean profile and propagates an inaccessible profile error', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lrcraft-profile-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = { appData: root };
  const app = { getPath: name => paths[name], setPath: (name, value) => { paths[name] = value; } };
  configureProfile(app);
  assert.equal(paths.userData, path.join(root, 'lrc-editor'));
  assert.equal(paths.sessionData, paths.userData);
  const blocked = path.join(root, 'blocked');
  await writeFile(blocked, 'file in place of directory');
  paths.appData = blocked;
  assert.throws(() => configureProfile(app));
  assert.equal(paths.userData, path.join(root, 'lrc-editor'));
});
