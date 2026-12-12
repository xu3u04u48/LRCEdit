const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Query the whole device locally. WDDM cannot reliably attribute these values to one process.
function startGpuMonitor({ signal, onSample }) {
  let stopped = false;
  let timer;
  let child;
  const kill = () => { if (child?.pid) child.kill(); };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    process.removeListener('exit', kill);
    kill();
  };
  const publish = value => { if (!stopped) onSample(value); };
  const unavailable = () => publish({ status: 'unavailable', devices: [] });
  signal.addEventListener('abort', stop, { once: true });
  process.once('exit', kill);
  if (signal.aborted) { stop(); return stop; }

  const number = value => /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : null;
  const parse = text => {
    const rows = text.trim().split(/\r?\n/).filter(Boolean);
    if (!rows.length || rows.length > 32) return null;
    const devices = [];
    for (const row of rows) {
      const fields = row.split(',').map(value => value.trim());
      if (fields.length !== 5) return null;
      const [index, name, usage, used, total] = fields;
      if (!/^\d+$/.test(index) || !name || devices.some(device => device.index === Number(index))) return null;
      const utilization = number(usage);
      const memoryUsedMiB = number(used);
      const memoryTotalMiB = number(total);
      devices.push({ index: Number(index), name: name.slice(0, 120),
        utilization: utilization !== null && utilization <= 100 ? utilization : null,
        memoryUsedMiB, memoryTotalMiB: memoryTotalMiB > 0 ? memoryTotalMiB : null });
    }
    return devices;
  };
  const poll = command => {
    if (stopped) return;
    let output = '';
    let failed = false;
    let ended = false;
    const query = spawn(command, ['--query-gpu=index,name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    child = query;
    const timeout = setTimeout(() => { failed = true; unavailable(); query.kill(); }, 3000);
    const finish = code => {
      if (ended) return;
      ended = true;
      clearTimeout(timeout);
      if (child === query) child = null;
      if (stopped) return;
      const devices = !failed && code === 0 ? parse(output) : null;
      if (devices) publish({ status: 'ok', devices });
      else unavailable();
      // Schedule only after this query exits, so polling never overlaps.
      timer = setTimeout(() => poll(command), 2000);
    };
    query.stdout.setEncoding('utf8');
    query.stdout.on('data', chunk => {
      if (output.length + chunk.length > 32 * 1024) { failed = true; query.kill(); }
      else output += chunk;
    });
    query.on('error', () => {
      failed = true;
      if (!query.pid) finish(null);
    });
    query.once('close', finish);
  };
  void (async () => {
    const candidates = [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')];
    for (const command of candidates) {
      if (stopped) return;
      if (await fs.stat(command).then(value => value.isFile(), () => false)) { poll(command); return; }
    }
    unavailable();
  })().catch(unavailable);
  return stop;
}

module.exports = { startGpuMonitor };
