#!/usr/bin/env node
// Génère un jeu de données factice (cartes dessinées, prix, historique) pour développer
// et tester l'appli hors ligne, sans dépendre de TCGplayer / Cardmarket.
//
// Usage : node tools/make-fixtures.mjs   (écrit dans fixtures/img et store-fixture/)
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ROOT } from '../pipeline/config.mjs';
import { writeJson } from '../pipeline/lib/fsutil.mjs';

const IMG = path.join(ROOT, 'fixtures/img');
const STORE = path.join(ROOT, 'store-fixture');
rmSync(IMG, { recursive: true, force: true });
rmSync(STORE, { recursive: true, force: true });
mkdirSync(IMG, { recursive: true });

let seed = 12345;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const hsl = () => `hsl(${Math.floor(rnd() * 360)},${50 + Math.floor(rnd() * 45)}%,${30 + Math.floor(rnd() * 40)}%)`;

const NAMES = ['Monkey.D.Luffy', 'Roronoa Zoro', 'Nami', 'Usopp', 'Sanji', 'Tony Tony.Chopper', 'Nico Robin', 'Franky', 'Brook', 'Jinbe', 'Trafalgar Law', 'Eustass"Captain"Kid', 'Boa Hancock', 'Shanks', 'Kaido', 'Charlotte Linlin', 'Yamato', 'Portgas.D.Ace', 'Sabo', 'Dracule Mihawk'];
const COLORS = { Red: '#c8312b', Green: '#2e8b57', Blue: '#2f6db5', Purple: '#7b3fa0', Black: '#2b2b2b', Yellow: '#d9b21c' };

const groups = [
  { groupId: 9001, name: 'Romance Dawn', abbreviation: 'OP01', publishedOn: '2022-12-02T00:00:00', prefix: 'OP01' },
  { groupId: 9002, name: 'Paramount War', abbreviation: 'OP02', publishedOn: '2023-03-10T00:00:00', prefix: 'OP02' },
  { groupId: 9003, name: 'One Piece Promotion Cards', abbreviation: 'OP-PR', publishedOn: '2022-09-30T00:00:00', prefix: 'P' },
];

function cardSvg({ name, num, color, rarity, artSeed, parallel }) {
  const save = seed;
  seed = artSeed;
  const shapes = [];
  for (let i = 0; i < 9; i++) {
    const t = rnd();
    const x = 60 + rnd() * 600;
    const y = 120 + rnd() * 520;
    const s = 60 + rnd() * 220;
    if (t < 0.4) shapes.push(`<circle cx="${x}" cy="${y}" r="${s / 2}" fill="${hsl()}"/>`);
    else if (t < 0.75) shapes.push(`<rect x="${x - s / 2}" y="${y - s / 3}" width="${s}" height="${s / 1.5}" fill="${hsl()}" transform="rotate(${Math.floor(rnd() * 90)} ${x} ${y})"/>`);
    else shapes.push(`<polygon points="${x},${y - s / 2} ${x + s / 2},${y + s / 2} ${x - s / 2},${y + s / 2}" fill="${hsl()}"/>`);
  }
  const sky = hsl();
  seed = save;
  const frame = parallel ? '#d4af37' : COLORS[color];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="716" height="1000">
  <rect width="716" height="1000" fill="#ffffff"/>
  <rect x="2" y="2" width="712" height="996" rx="36" fill="${frame}"/>
  <rect x="28" y="28" width="660" height="700" rx="10" fill="${sky}"/>
  <g clip-path="url(#c)">${shapes.join('')}</g>
  <defs><clipPath id="c"><rect x="28" y="28" width="660" height="700" rx="10"/></clipPath></defs>
  <rect x="28" y="745" width="660" height="225" rx="10" fill="#f3efe4"/>
  <text x="358" y="815" font-family="DejaVu Sans, Arial" font-size="46" font-weight="700" text-anchor="middle" fill="#222">${name.replace(/"/g, '&quot;')}</text>
  <text x="60" y="935" font-family="DejaVu Sans, Arial" font-size="30" fill="#333">${rarity}</text>
  <text x="656" y="935" font-family="DejaVu Sans, Arial" font-size="30" text-anchor="end" fill="#333">${num}</text>
</svg>`;
}

const writes = [];
const cards = [];
const tcgPrices = {};
const cmItems = [];
const cmPrices = {};
let tid = 500000;
let cid = 700000;
const day = (s) => Date.parse(`${s}T12:00:00Z`);

for (const g of groups) {
  const n = g.prefix === 'P' ? 8 : 22;
  for (let k = 1; k <= n; k++) {
    const num = g.prefix === 'P' ? `P-${String(k).padStart(3, '0')}` : `${g.prefix}-${String(k).padStart(3, '0')}`;
    const name = pick(NAMES);
    const color = pick(Object.keys(COLORS));
    const rarity = g.prefix === 'P' ? 'P' : k === 1 ? 'L' : pick(['C', 'C', 'UC', 'R', 'SR', 'SEC']);
    const base = rarity === 'SEC' ? 20 + rnd() * 80 : rarity === 'SR' ? 2 + rnd() * 15 : rarity === 'L' ? 1 + rnd() * 6 : 0.05 + rnd() * 0.6;
    const variants = [{ variant: '', usd: base, parallel: false }];
    if (['L', 'SR', 'SEC'].includes(rarity)) variants.push({ variant: 'Parallel', usd: base * (8 + rnd() * 30), parallel: true });
    if (rarity === 'SEC' && rnd() < 0.5) variants.push({ variant: 'Manga', usd: base * 60, parallel: true });
    const artBase = 1000 + k * 17 + g.groupId;
    variants.forEach((v, vi) => {
      const id = tid++;
      cards.push({ id, name, variant: v.variant, num, rarity, color, type: k === 1 ? 'Leader' : 'Character', group: g.groupId, img: 1, url: null });
      tcgPrices[id] = { market: +v.usd.toFixed(2), low: +(v.usd * 0.85).toFixed(2), mid: +(v.usd * 1.1).toFixed(2), sub: v.parallel ? 'Foil' : 'Normal' };
      const svg = cardSvg({ name, num, color, rarity, artSeed: artBase + vi * 7919, parallel: v.parallel });
      writes.push(sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toFile(path.join(IMG, `${id}.jpg`)));
    });
    // Cardmarket : Occident + Japon
    for (const [exp, factor, added] of [[5000 + g.groupId, 1.05, g.publishedOn.slice(0, 10)], [6000 + g.groupId, 0.4, '2023-09-20']]) {
      variants.forEach((v) => {
        const id = cid++;
        cmItems.push([id, `${name} (${num})`, exp, day(added), id, num]);
        const trend = +(v.usd * 0.92 * factor).toFixed(2);
        cmPrices[id] = [trend, +(trend * 0.8).toFixed(2), trend, trend, trend, trend];
      });
    }
  }
}

// Une version que seul Cardmarket connaît (comme la Treasure Rare française d'une extension) :
// un produit de plus pour OP02-005 dans l'extension occidentale, cher, sans équivalent TCGplayer.
{
  const base = cards.find((c) => c.num === 'OP02-005');
  const id = cid++;
  cmItems.push([id, `${base.name} (OP02-005)`, 5000 + base.group, day('2023-03-24'), id, 'OP02-005']);
  cmPrices[id] = [85, 70, 85, 88, 90, 92];
}

writeJson(path.join(STORE, 'latest/tcg-groups.json'), groups.map(({ prefix, ...g }) => g));
writeJson(path.join(STORE, 'latest/tcg-cards.json'), cards);
writeJson(path.join(STORE, 'latest/tcg-prices.json'), tcgPrices);
writeJson(path.join(STORE, 'latest/tcg-meta.json'), { lastUpdated: new Date().toISOString(), failed: [] });
writeJson(path.join(STORE, 'latest/cm-products.json'), { createdAt: new Date().toISOString(), items: cmItems });
writeJson(path.join(STORE, 'latest/cm-prices.json'), { createdAt: new Date().toISOString(), items: cmPrices });
writeJson(path.join(STORE, 'latest/fx.json'), { usdEur: 0.92, date: '2026-11-30' });

// Historique : TCGplayer hebdomadaire depuis 2024-02-08, Cardmarket quotidien sur 150 jours
const today = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const walkT = new Map(cards.map((c) => [c.id, tcgPrices[c.id].market * (0.5 + rnd())]));
for (let d = new Date('2024-02-08T00:00:00Z'); d < today; d = new Date(d.getTime() + 7 * 86_400_000)) {
  const tcg = {};
  for (const c of cards) {
    const target = tcgPrices[c.id].market;
    const cur = walkT.get(c.id);
    const next = Math.max(0.02, cur + (target - cur) * 0.03 + cur * (rnd() - 0.5) * 0.12);
    walkT.set(c.id, next);
    tcg[c.id] = +next.toFixed(2);
  }
  writeJson(path.join(STORE, `snapshots/${iso(d)}.json`), { d: iso(d), fx: 0.92, tcg });
}
const walkC = new Map(Object.entries(cmPrices).map(([id, a]) => [id, a[0] * (0.7 + rnd() * 0.6)]));
for (let i = 150; i >= 0; i--) {
  const d = new Date(today.getTime() - i * 86_400_000);
  const cm = {};
  for (const [id, a] of Object.entries(cmPrices)) {
    const cur = walkC.get(id);
    const next = i === 0 ? a[0] : Math.max(0.02, cur + (a[0] - cur) * 0.04 + cur * (rnd() - 0.5) * 0.06);
    walkC.set(id, next);
    cm[id] = [+next.toFixed(2), +(next * 0.8).toFixed(2)];
  }
  const file = path.join(STORE, `snapshots/${iso(d)}.json`);
  writeJson(file, { d: iso(d), fx: 0.92, cm, tcg: Object.fromEntries(cards.map((c) => [c.id, tcgPrices[c.id].market])) });
}
await Promise.all(writes);
console.log(`Fixtures : ${cards.length} cartes, ${cmItems.length} produits Cardmarket, images dans fixtures/img`);
