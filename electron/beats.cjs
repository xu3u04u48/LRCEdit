const fs = require('node:fs/promises');

async function pcmData(file, check) {
  const { size } = await file.stat();
  const header = Buffer.alloc(16);
  const read = async (offset, length) => (await file.read(header, 0, length, offset)).bytesRead === length;
  if (!await read(0, 12) || header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') return;
  let rate = 0;
  for (let offset = 12; offset + 8 <= size;) {
    check();
    if (!await read(offset, 8)) return;
    const type = header.toString('ascii', 0, 4);
    const length = header.readUInt32LE(4);
    const start = offset + 8;
    if (type === 'fmt ' && length >= 16 && await read(start, 16)) {
      if (header.readUInt16LE(0) !== 1 || header.readUInt16LE(2) !== 1 || header.readUInt16LE(14) !== 16) return;
      rate = header.readUInt32LE(4);
      if (rate < 100) return;
    } else if (type === 'data' && rate) {
      const bytes = Math.min(length, size - start);
      return { start, bytes: bytes - bytes % 2, rate };
    }
    offset = start + length + length % 2;
  }
}

async function onsets(file, data, check) {
  const hop = Math.round(data.rate / 100);
  const envelope = new Float32Array(Math.floor(data.bytes / (2 * hop)));
  const buffer = Buffer.alloc(64 * 1024);
  const bassAlpha = 1 - Math.exp(-2 * Math.PI * 160 / data.rate);
  const midAlpha = 1 - Math.exp(-2 * Math.PI * 1600 / data.rate);
  let bass = 0, mid = 0, bassPower = 0, midPower = 0, treblePower = 0;
  let lastBass = 0, lastMid = 0, lastTreble = 0, count = 0, frame = 0;
  for (let offset = 0; offset < data.bytes;) {
    check();
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, data.bytes - offset), data.start + offset);
    if (!bytesRead || bytesRead % 2) return;
    for (let i = 0; i < bytesRead; i += 2) {
      const sample = buffer.readInt16LE(i) / 32768;
      bass += (sample - bass) * bassAlpha;
      mid += (sample - mid) * midAlpha;
      bassPower += bass * bass;
      midPower += (mid - bass) ** 2;
      treblePower += (sample - mid) ** 2;
      if (++count < hop) continue;
      const low = Math.log1p(1000 * bassPower / hop);
      const body = Math.log1p(1000 * midPower / hop);
      const high = Math.log1p(1000 * treblePower / hop);
      if (frame > 0) envelope[frame] = 2 * Math.max(0, low - lastBass) +
        Math.max(0, body - lastMid) + Math.max(0, high - lastTreble);
      frame++;
      lastBass = low;
      lastMid = body;
      lastTreble = high;
      count = bassPower = midPower = treblePower = 0;
    }
    offset += bytesRead;
  }
  return { envelope, step: hop / data.rate };
}

async function tempoPeriod(envelope, step, check) {
  const min = Math.ceil(60 / (210 * step));
  const max = Math.floor(60 / (55 * step));
  const window = Math.min(envelope.length, Math.round(24 / step));
  if (window < max * 6) return;
  const windows = Math.min(7, Math.ceil(envelope.length / window));
  const correlation = new Float64Array(2 * max + 2);
  let usable = 0;
  for (let i = 0; i < windows; i++) {
    check();
    const start = windows === 1 ? 0 : Math.round(i * (envelope.length - window) / (windows - 1));
    const segment = envelope.subarray(start, start + window);
    const mean = segment.reduce((sum, value) => sum + value, 0) / window;
    const centered = segment.map(value => value - mean);
    const energy = centered.reduce((sum, value) => sum + value * value, 0);
    if (energy <= Number.EPSILON) continue;
    usable++;
    for (let lag = min - 1; lag < correlation.length; lag++) {
      let product = 0;
      for (let j = lag; j < window; j++) product += centered[j] * centered[j - lag];
      correlation[lag] += product / energy;
    }
    await new Promise(resolve => setImmediate(resolve));
  }
  if (!usable) return;
  let best = 0;
  let score = 0;
  for (let lag = min; lag <= max; lag++) {
    const value = correlation[lag];
    if (value < correlation[lag - 1] || value <= correlation[lag + 1]) continue;
    const strength = value + .45 * Math.max(0, correlation[2 * lag]);
    if (strength > score) { best = lag; score = strength; }
  }
  if (!best || correlation[best] / usable < .12) return;

  // Prefer the shorter pulse when both a beat and twice that interval are clearly present.
  const half = Math.round(best / 2);
  if (half > min && correlation[half] >= correlation[best] * .86) best = half;
  const left = correlation[best - 1], middle = correlation[best], right = correlation[best + 1];
  const curvature = left - 2 * middle + right;
  return best + (curvature < 0 ? Math.max(-.5, Math.min(.5, (left - right) / (2 * curvature))) : 0);
}

async function detectBeats(wave, check) {
  const file = await fs.open(wave, 'r');
  try {
    const data = await pcmData(file, check);
    const signal = data && await onsets(file, data, check);
    if (!signal) return;
    const period = await tempoPeriod(signal.envelope, signal.step, check);
    if (period) return { ...signal, period, bpm: 60 / (period * signal.step) };
  } finally {
    await file.close();
  }
}

function beatNear(rhythm, seconds) {
  if (!rhythm) return;
  const { envelope, period, step } = rhythm;
  const frame = Math.round(seconds / step);
  const radius = Math.floor(period / 2);
  const before = Math.min(8, Math.floor((frame - radius - 1) / period));
  const after = Math.min(8, Math.floor((envelope.length - frame - radius - 2) / period));
  if (before < 0 || after < 0 || before + after < 5) return;
  let strongest = 0, total = 0, offset = 0;
  for (let shift = -radius; shift <= radius; shift++) {
    let strength = 0;
    for (let beat = -before; beat <= after; beat++) {
      const i = Math.round(frame + shift + beat * period);
      strength += envelope[i] + .5 * (envelope[i - 1] + envelope[i + 1]);
    }
    total += strength;
    if (strength > strongest) { strongest = strength; offset = shift; }
  }
  // Keep the estimate when local beats are weak or the closest strong beat is too far away.
  if (strongest <= total / (2 * radius + 1) * 1.5 || Math.abs(offset) > period / 4) return;
  return (frame + offset) * step;
}

module.exports = { detectBeats, beatNear };
