// Génère les icônes de l'appli (PNG) à partir d'un SVG simple : un cadre de visée
// autour d'une carte stylisée. Usage : node tools/make-icons.mjs
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ROOT } from '../pipeline/config.mjs';

const out = path.join(ROOT, 'web/public/icons');
mkdirSync(out, { recursive: true });

const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#12141a"/>
  <g transform="translate(${pad} ${pad}) scale(${(512 - 2 * pad) / 512})">
    <rect x="166" y="118" width="180" height="252" rx="18" fill="#f5b83d"/>
    <rect x="182" y="134" width="148" height="140" rx="8" fill="#12141a"/>
    <circle cx="256" cy="204" r="42" fill="#f5b83d"/>
    <rect x="182" y="290" width="148" height="18" rx="6" fill="#12141a"/>
    <rect x="182" y="318" width="96" height="14" rx="6" fill="#12141a"/>
    <g fill="none" stroke="#efefef" stroke-width="22" stroke-linecap="round" stroke-linejoin="round">
      <path d="M118 150 V96 H172"/><path d="M340 96 H394 V150"/>
      <path d="M394 338 V392 H340"/><path d="M172 392 H118 V338"/>
    </g>
  </g>
</svg>`;

const jobs = [
  ['icon-192.png', 192, 0],
  ['icon-512.png', 512, 0],
  ['icon-maskable-512.png', 512, 56],
  ['apple-touch-icon.png', 180, 24],
];
for (const [name, size, pad] of jobs) {
  await sharp(Buffer.from(svg(pad))).resize(size, size).png().toFile(path.join(out, name));
}
await sharp(Buffer.from(svg(0))).resize(64, 64).png().toFile(path.join(out, 'favicon.png'));
console.log('Icônes générées dans web/public/icons');
