import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const require = createRequire(new URL('release/lrcraft-art/package.json', root));
const { Resvg } = require('@resvg/resvg-js');
const read = file => readFileSync(new URL(file, root), 'utf8');
const write = (file, content) => writeFileSync(new URL(file, root), content);
const folder = 'public/branding/';
const icon = read(`${folder}lrcraft-icon.svg`);
const wordmark = read(`${folder}lrcraft-wordmark.svg`);
const contents = svg => svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>')).trim();
const iconArt = contents(icon);

function lockup(azure, text) {
  const lettering = contents(wordmark).replace(/<style>[\s\S]*?<\/style>\s*/, '')
    .replaceAll('class="lrc"', `stroke="${azure}"`).replaceAll('class="craft"', `stroke="${text}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 258 64">\n  <g>\n    ${iconArt}\n  </g>\n` +
    `  <g transform="translate(75 6)">\n    ${lettering}\n  </g>\n</svg>\n`;
}

const light = lockup('#007ca8', '#1b2e41');
const dark = lockup('#42ceff', '#e9f4fa');
write(`${folder}lrcraft.svg`, light);
write(`${folder}lrcraft-dark.svg`, dark);

const sizes = [16, 24, 32, 48, 64, 128, 256];
const rasterize = (svg, width) => new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
const icoHeader = Buffer.alloc(6 + 16 * sizes.length);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(sizes.length, 4);
let offset = icoHeader.length;
const frames = sizes.map((size, index) => {
  const png = rasterize(icon, size);
  const entry = 6 + index * 16;
  icoHeader[entry] = icoHeader[entry + 1] = size % 256;
  icoHeader.writeUInt16LE(1, entry + 4);
  icoHeader.writeUInt16LE(32, entry + 6);
  icoHeader.writeUInt32LE(png.length, entry + 8);
  icoHeader.writeUInt32LE(offset, entry + 12);
  offset += png.length;
  if (size === 64 || size === 256) write(`${folder}lrcraft-${size}.png`, png);
  return png;
});
write('electron/assets/lrcraft.ico', Buffer.concat([icoHeader, ...frames]));

const card = (x, surface, artwork) => `<g transform="translate(${x} 0)">` +
  `<rect width="460" height="236" fill="${surface}"/>` +
  `<g transform="translate(52 56) scale(1.37)">${contents(artwork)}</g>` +
  [[48, 52], [32, 125], [24, 182], [16, 229]].map(([size, left]) =>
    `<g transform="translate(${left} ${175 - size / 2}) scale(${size / 64})">${iconArt}</g>`).join('') + '</g>';
const preview = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 920 236">` +
  card(0, '#f4f7fb', light) + card(460, '#0b1724', dark) + '</svg>';
write('docs/branding-preview.png', rasterize(preview, 920));
