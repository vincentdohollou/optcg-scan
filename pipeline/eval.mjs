#!/usr/bin/env node
// Évaluation de la reconnaissance : on simule des photos de cartes prises au téléphone
// (cadrage imparfait, rotation, flou, reflet, éclairage, compression JPEG, fond) à partir
// des images de référence, puis on mesure si l'index retrouve la bonne carte.
// Mesure aussi les scores obtenus sans carte (fond seul) pour proposer des seuils.
//
// Usage : node pipeline/eval.mjs [--queries=300] [--aug=3] [--negatives=120] [--seed=7] [--write-calibration]

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { CACHE, CALIBRATION_VERSION, TCG_IMG, loadModelConfig } from './config.mjs';
import { getBuffer, mapLimit } from './lib/http.mjs';
import { ensureDir, readJson, summary, todayUtc, writeBytes, writeJson } from './lib/fsutil.mjs';
import { P } from './lib/store.mjs';
import { decode, fromRaw, regionToPixels } from './lib/image-node.mjs';
import { embed, loadSession } from './lib/model-node.mjs';
import { decodeIndex } from '../shared/index-format.js';
import { topK } from '../shared/embed.js';
import { CARD_ASPECT, pixelsToTensor } from '../shared/preprocess.js';

const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const N_QUERIES = Number(argv.queries || 300);
const N_AUG = Number(argv.aug || 3);
const N_NEG = Number(argv.negatives || 120);
const IMG_SOURCE = process.env.IMG_SOURCE || null;

let seed = Number(argv.seed || 7);
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const uni = (a, b) => a + (b - a) * rng();

const cfg = loadModelConfig();

async function cardImage(id) {
  if (IMG_SOURCE) {
    for (const ext of ['jpg', 'png', 'webp']) {
      const f = path.join(IMG_SOURCE, `${id}.${ext}`);
      if (existsSync(f)) return readFileSync(f);
    }
  }
  const f = path.join(CACHE, 'img', `${id}.jpg`);
  if (existsSync(f)) return readFileSync(f);
  const buf = await getBuffer(TCG_IMG(id), { retries: 2, timeoutMs: 30_000 });
  writeBytes(f, buf);
  return buf;
}

async function background(W, H) {
  const base = [uni(20, 235), uni(20, 235), uni(20, 235)].map(Math.round);
  const noise = Buffer.alloc(W * H * 3);
  const amp = uni(4, 30);
  for (let i = 0; i < noise.length; i += 3) {
    const n = (rng() - 0.5) * amp;
    noise[i] = Math.max(0, Math.min(255, base[0] + n));
    noise[i + 1] = Math.max(0, Math.min(255, base[1] + n));
    noise[i + 2] = Math.max(0, Math.min(255, base[2] + n));
  }
  return sharp(noise, { raw: { width: W, height: H, channels: 3 } }).blur(uni(0.5, 3));
}

function glareSvg(W, H) {
  const cx = uni(0.1, 0.9) * W;
  const cy = uni(0.1, 0.9) * H;
  const rx = uni(0.08, 0.3) * W;
  const ry = uni(0.05, 0.2) * H;
  const op = uni(0.15, 0.55).toFixed(2);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><radialGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="${op}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#g)"/></svg>`,
  );
}

/** Fabrique une "photo" : la carte posée dans le cadre de visée avec défauts réalistes. */
async function fakePhoto(cardRaw, { withCard = true } = {}) {
  const cw = 480;
  const ch = Math.round(cw / CARD_ASPECT);
  const W = Math.round(cw * 1.5);
  const H = Math.round(ch * 1.35);
  const guide = { x: (W - cw) / 2, y: (H - ch) / 2, w: cw, h: ch };
  let img = await background(W, H);
  const layers = [];
  if (withCard) {
    const s = uni(0.93, 1.06);
    const angle = uni(-5, 5);
    const shear = uni(-0.03, 0.03);
    const card = await fromRaw(cardRaw)
      .resize(Math.round(cw * s), Math.round(ch * s), { fit: 'fill' })
      .ensureAlpha()
      .affine([[1, shear], [0, 1]], { background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer({ resolveWithObject: true });
    const left = Math.round(W / 2 - card.info.width / 2 + uni(-0.04, 0.04) * cw);
    const top = Math.round(H / 2 - card.info.height / 2 + uni(-0.04, 0.04) * ch);
    layers.push({ input: card.data, left, top });
  }
  if (rng() < 0.6) layers.push({ input: glareSvg(W, H), left: 0, top: 0 });
  const bgBuf = await img.png().toBuffer();
  // Le cadre (1,5 x la carte) laisse assez de place pour la rotation et le décalage simulés.
  const composed = await sharp(bgBuf).composite(layers).png().toBuffer();
  let out = sharp(composed)
    .modulate({ brightness: uni(0.65, 1.3), saturation: uni(0.7, 1.25), hue: Math.round(uni(-8, 8)) })
    .linear(uni(0.85, 1.15), uni(-12, 12));
  const sigma = uni(0, 1.6);
  if (sigma > 0.35) out = out.blur(sigma);
  const jpg = await out.jpeg({ quality: Math.round(uni(45, 85)) }).toBuffer();
  return { raw: await decode(jpg), guide };
}

const pct = (arr, q) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};
const f3 = (x) => (x == null ? '-' : x.toFixed(3));

async function main() {
  const idxFile = P.embeddings(cfg.key);
  if (!existsSync(idxFile)) throw new Error(`Index absent (${idxFile}) : lancer embed.mjs d'abord`);
  const index = decodeIndex(readFileSync(idxFile));
  const cards = readJson(P.latest('tcg-cards.json'));
  const prices = readJson(P.latest('tcg-prices.json'), {});
  const byId = new Map(cards.map((c) => [c.id, c]));
  const indexed = [...index.ids].filter((id) => byId.has(id));
  // Échantillon : moitié cartes de valeur (les plus importantes à reconnaître), moitié au hasard
  const valuable = indexed.filter((id) => (prices[id]?.market ?? 0) >= 5);
  const pick = new Set();
  while (pick.size < Math.min(N_QUERIES / 2, valuable.length)) pick.add(valuable[Math.floor(rng() * valuable.length)]);
  while (pick.size < Math.min(N_QUERIES, indexed.length)) pick.add(indexed[Math.floor(rng() * indexed.length)]);
  const queries = [...pick];
  console.log(`Évaluation ${cfg.key} : ${queries.length} cartes x ${N_AUG} photos simulées, index de ${index.count} cartes`);

  const session = await loadSession(cfg);
  const imgs = await mapLimit(queries, 6, async (id) => {
    try {
      return { id, raw: await decode(await cardImage(id)) };
    } catch {
      return null;
    }
  });

  const pos = []; // { ok, sameNum, top5, score, margin }
  let ms = 0;
  let runs = 0;
  const confusions = [];
  for (const q of imgs) {
    if (!q) continue;
    const card = byId.get(q.id);
    for (let a = 0; a < N_AUG; a++) {
      const { raw, guide } = await fakePhoto(q.raw);
      const px = await regionToPixels(raw, guide, cfg);
      const tensor = pixelsToTensor(px.data, px.width, px.height, cfg.mean, cfg.std, px.channels);
      const t = performance.now();
      const v = await embed(session, tensor, cfg);
      ms += performance.now() - t;
      runs++;
      const res = topK(v, index, 10);
      const top = res[0];
      const topCard = byId.get(top.id);
      const other = res.find((r) => byId.get(r.id)?.num !== topCard?.num);
      const margin = top.score - (other ? other.score : 0);
      const ok = top.id === q.id;
      const sameNum = topCard?.num === card.num;
      pos.push({ ok, sameNum, top5: res.slice(0, 5).some((r) => r.id === q.id), score: top.score, margin });
      if (!ok && confusions.length < 25) {
        confusions.push(`| ${card.num} ${card.name} ${card.variant || ''} | ${topCard?.num} ${topCard?.name} ${topCard?.variant || ''} | ${f3(top.score)} | ${sameNum ? 'même numéro' : 'autre carte'} |`);
      }
    }
  }
  const neg = [];
  for (let i = 0; i < N_NEG; i++) {
    const { raw, guide } = await fakePhoto(null, { withCard: false });
    const px = await regionToPixels(raw, guide, cfg);
    const tensor = pixelsToTensor(px.data, px.width, px.height, cfg.mean, cfg.std, px.channels);
    const v = await embed(session, tensor, cfg);
    neg.push(topK(v, index, 1)[0].score);
  }

  // ------------------------------------------------ Seuils suggérés
  // Les photos simulées sont plus "propres" que de vraies photos (pochettes, reflets holo,
  // éclairage) : on place les seuils plutôt du côté permissif et on compte sur la marge et la
  // confirmation sur deux analyses successives pour éviter les erreurs.
  const n = pos.length;
  const acc = pos.filter((p) => p.ok).length / n;
  const accNum = pos.filter((p) => p.sameNum).length / n;
  const top5 = pos.filter((p) => p.top5).length / n;
  const negP99 = pct(neg, 0.99);
  const negMax = Math.max(...neg);
  const posScores = pos.map((p) => p.score);
  const posP5 = pct(posScores, 0.05);
  const posP10 = pct(posScores, 0.1);
  const posMed = pct(posScores, 0.5);
  const precisionAbove = (s, key) => {
    const sel = pos.filter((p) => p.score >= s);
    return sel.length ? sel.filter((p) => p[key]).length / sel.length : 1;
  };
  const firstAbove = (from, to, key, target) => {
    for (let s = from; s < to; s += 0.005) if (precisionAbove(s, key) >= target) return s;
    return to;
  };
  // "show" : nettement au-dessus du fond, bien en dessous des vraies cartes
  const show = Math.max(negMax + 0.03, negP99 + 0.3 * (posP5 - negP99));
  // "lock" (deux analyses d'accord) : précision >= 97 % sur le numéro, mais jamais au-delà du
  // milieu entre "fond" et "bonne carte" (de vraies photos scorent moins bien que la simulation ;
  // la confirmation sur deux analyses et la marge protègent des erreurs)
  const lock = Math.max(show + 0.03, Math.min(firstAbove(show, 1, 'sameNum', 0.97), posP10, (negMax + posP5) / 2));
  // "high" (une seule analyse suffit) : précision >= 99,5 %, sans exiger plus que la médiane
  const high = Math.max(lock + 0.04, Math.min(firstAbove(lock, 1, 'sameNum', 0.995), posMed));
  const wrongMargins = pos.filter((p) => !p.sameNum).map((p) => p.margin);
  const margin = Math.min(0.06, Math.max(0.015, pct(wrongMargins, 0.9) ?? 0.03));
  const r3 = (x) => +x.toFixed(3);
  const thresholds = { show: r3(show), lock: r3(lock), high: r3(high), margin: r3(margin) };
  const table = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9].map((s) => {
    const sel = pos.filter((p) => p.score >= s);
    return `| ${s.toFixed(2)} | ${((100 * sel.length) / n).toFixed(1)} % | ${(100 * precisionAbove(s, 'sameNum')).toFixed(1)} % | ${(100 * precisionAbove(s, 'ok')).toFixed(1)} % | ${((100 * neg.filter((x) => x >= s).length) / neg.length).toFixed(1)} % |`;
  });

  const lines = [
    `### Évaluation de la reconnaissance (${cfg.name}, clé ${cfg.key})`,
    `- ${n} photos simulées de ${queries.length} cartes, index de ${index.count} cartes`,
    `- **Bonne version exacte en 1er : ${(acc * 100).toFixed(1)} %**, bon numéro en 1er : ${(accNum * 100).toFixed(1)} %, bonne version dans les 5 premières : ${(top5 * 100).toFixed(1)} %`,
    `- Temps moyen d'inférence (CPU du runner) : ${(ms / runs).toFixed(0)} ms`,
    `- Scores bonne carte : p5 ${f3(pct(posScores, 0.05))}, médiane ${f3(pct(posScores, 0.5))} ; sans carte : médiane ${f3(pct(neg, 0.5))}, p99 ${f3(negP99)}, max ${f3(negMax)}`,
    `- Seuils suggérés : ${JSON.stringify(thresholds)}`,
    '',
    '| seuil | photos au-dessus | bon numéro | bonne version | fonds au-dessus |',
    '|---|---|---|---|---|',
    ...table,
    '',
    '| carte attendue | carte trouvée | score | type d\'erreur |',
    '|---|---|---|---|',
    ...confusions,
  ];
  summary(lines.join('\n'));
  ensureDir(path.dirname(P.report('eval.md')));
  writeFileSync(P.report('eval.md'), `# Évaluation de la reconnaissance\n\nGénéré le ${todayUtc()}.\n\n${lines.join('\n')}\n`);
  if (argv['write-calibration']) {
    writeJson(P.calibration(cfg.key), { version: CALIBRATION_VERSION, date: todayUtc(), thresholds, acc, accNum, top5, samples: n }, { pretty: true });
    console.log(`Calibration écrite : ${P.calibration(cfg.key)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
