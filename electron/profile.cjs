const { mkdirSync } = require('node:fs');
const path = require('node:path');

function configureProfile(app) {
  // v0.1.13 used the package name for both Electron and Chromium storage.
  const profile = path.join(app.getPath('appData'), 'lrc-editor');
  mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}

module.exports = { configureProfile };
