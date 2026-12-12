const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');

const types = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/ogg', '.webm': 'audio/webm'
};

async function serveAudio(request, filePath) {
  const file = await fs.open(filePath, 'r');
  let streaming = false;
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return new Response('找不到音訊', { status: 404 });
    const size = stat.size;
    const headers = new Headers({
      'Accept-Ranges': 'bytes', 'Content-Type': types[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
    });
    let start = 0;
    let end = size - 1;
    const range = request.headers.get('range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      let valid = !!match && !!(match[1] || match[2]) && size > 0;
      if (valid && match[1]) {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : size - 1;
        valid = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start < size && start <= end;
        end = Math.min(end, size - 1);
      } else if (valid) {
        const suffix = Number(match[2]);
        valid = Number.isSafeInteger(suffix) && suffix > 0;
        start = Math.max(0, size - suffix);
      }
      if (!valid) {
        headers.set('Content-Range', `bytes */${size}`);
        headers.set('Content-Length', '0');
        return new Response(null, { status: 416, headers });
      }
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    headers.set('Content-Length', String(Math.max(0, end - start + 1)));
    const options = { status: range ? 206 : 200, headers };
    if (request.method === 'HEAD' || !size) return new Response(null, options);

    // Chromium needs an explicit byte-range response to seek custom-protocol audio.
    const stream = file.createReadStream({ start, end, autoClose: true });
    const abort = () => stream.destroy();
    request.signal.addEventListener('abort', abort, { once: true });
    stream.once('close', () => request.signal.removeEventListener('abort', abort));
    const response = new Response(Readable.toWeb(stream), options);
    streaming = true;
    if (request.signal.aborted) abort();
    return response;
  } finally {
    if (!streaming) await file.close();
  }
}

module.exports = { serveAudio };
