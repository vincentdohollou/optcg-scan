#!/usr/bin/env node
// Assemble les fichiers servis à l'appli (web/public/data/) à partir de store/ :
//   catalog.json   cartes + rapprochement Cardmarket
//   prices.json    derniers prix
//   history/NN.json  historiques (répartis en fichiers, chargés à la demande)
//   index.bin      vecteurs de reconnaissance
//   manifest.json  point d'entrée (versions, modèle, seuils)

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HISTORY_SHARDS, WEB_DATA, loadModelConfig } from './config.mjs';
import { ensureDir, readJson, summary, writeBytes, writeJson } from './lib/fsutil.mjs';
import { P, listSnapshotDates, readOverrides, readSnapshot } from './lib/store.mjs';
import { matchCatalog } from './lib/match.mjs';
import { decodeIndex, encodeIndex } from '../shared/index-format.js';
import { CM_ONLY_BASE } from '../shared/ids.js';

const cfg = loadModelConfig();
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 10);
const epochDay = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

function writeData(name, content) {
  const file = path.join(WEB_DATA, name);
  if (typeof content === 'string') {
    ensureDir(path.dirname(file));
    writeFileSync(file, content);
  } else writeBytes(file, content);
  return hash(content);
}

function main() {
  const cards = readJson(P.latest('tcg-cards.json'));
  const groupsList = readJson(P.latest('tcg-groups.json'), []);
  const tcgPrices = readJson(P.latest('tcg-prices.json'), {});
  const tcgMeta = readJson(P.latest('tcg-meta.json'), {});
  const cmProductsRaw = readJson(P.latest('cm-products.json'), { items: [] });
  const cmPricesRaw = readJson(P.latest('cm-prices.json'), { items: {} });
  const fx = readJson(P.latest('fx.json'), { usdEur: 0.92 }).usdEur;
  const groups = new Map(groupsList.map((g) => [g.groupId, g]));

  // ------------------------------------------------ Rapprochement Cardmarket
  const usdOf = (id) => tcgPrices[id]?.market ?? tcgPrices[id]?.mid ?? null;
  const cmRow = (id) => cmPricesRaw.items[id] || null;
  const cmEur = (id) => {
    const a = cmRow(id);
    return a ? a[2] ?? a[0] ?? a[1] ?? null : null;
  };
  const { byTcg, expansions, stats, cmOnly } = matchCatalog({
    tcgCards: cards.map((c) => ({ id: c.id, num: c.num, group: c.group, usd: usdOf(c.id) })),
    tcgGroups: groupsList,
    cmProducts: cmProductsRaw.items.map(([id, , exp, added, , num]) => ({ id, num, exp, added })),
    cmEur,
    fx,
    overrides: readOverrides(),
    // Les données factices (tools/make-fixtures.mjs) n'ont que de petites extensions
    cmOnlyMinProducts: Number(process.env.CM_ONLY_MIN_PRODUCTS) || 100,
  });

  // Versions que seul Cardmarket connaît : nom, couleur et type repris de la version TCGplayer du
  // même numéro, extension = celle où Cardmarket la vend.
  const tByNum = new Map();
  for (const c of cards) {
    if (!tByNum.has(c.num)) tByNum.set(c.num, []);
    tByNum.get(c.num).push(c);
  }
  const extras = cmOnly.map((o) => {
    const sibs = (tByNum.get(o.num) || []).slice().sort((a, b) => a.id - b.id);
    const s = sibs.find((c) => c.group === o.group && !c.variant) || sibs.find((c) => c.group === o.group) || sibs[0];
    return { id: CM_ONLY_BASE + o.id, cmId: o.id, name: s.name, num: o.num, group: o.group, color: s.color, type: s.type, v: o.v };
  });

  // ------------------------------------------------ Catalogue
  const sorted = [...cards, ...extras].sort((a, b) => {
    const pa = groups.get(a.group)?.publishedOn || '';
    const pb = groups.get(b.group)?.publishedOn || '';
    return pb.localeCompare(pa) || a.num.localeCompare(b.num) || a.id - b.id;
  });
  const catalog = {
    v: 1,
    groups: Object.fromEntries(groupsList.map((g) => [g.groupId, [g.abbreviation || '', g.name, (g.publishedOn || '').slice(0, 10)]])),
    cards: sorted.map((c) => {
      if (c.cmId) {
        // x : version propre à Cardmarket (pas d'image, pas de prix TCGplayer)
        const e = { i: c.id, n: c.name, no: c.num, g: c.group, v: c.v ? `Cardmarket V.${c.v}` : 'Cardmarket', x: 1 };
        if (c.color) e.c = c.color;
        if (c.type) e.t = c.type;
        return Object.assign(e, { cm: c.cmId, cq: 3, cv: c.v || undefined });
      }
      const m = byTcg.get(c.id) || {};
      const e = { i: c.id, n: c.name, no: c.num, g: c.group };
      if (c.variant) e.v = c.variant;
      if (c.rarity) e.r = c.rarity;
      if (c.color) e.c = c.color;
      if (c.type) e.t = c.type;
      if (m.west) Object.assign(e, { cm: m.west.id, cq: m.west.q, cv: m.west.v || undefined });
      if (m.jp) Object.assign(e, { jp: m.jp.id, jq: m.jp.q });
      return e;
    }),
  };
  const catalogJson = JSON.stringify(catalog);

  // ------------------------------------------------ Prix
  // [tendance, bas, moy1, moy7, moy30, moyenne] Cardmarket, [market, bas] TCGplayer, tendance JP
  const cmCols = (w) => [w?.[2] ?? null, w?.[1] ?? null, w?.[3] ?? null, w?.[4] ?? null, w?.[5] ?? null, w?.[0] ?? null];
  const prices = {};
  for (const c of cards) {
    const m = byTcg.get(c.id) || {};
    const w = m.west ? cmRow(m.west.id) : null;
    const j = m.jp ? cmRow(m.jp.id) : null;
    const t = tcgPrices[c.id];
    prices[c.id] = [...cmCols(w), t?.market ?? t?.mid ?? null, t?.low ?? null, j?.[2] ?? j?.[0] ?? null];
  }
  for (const x of extras) prices[x.id] = [...cmCols(cmRow(x.cmId)), null, null, null];
  const pricesJson = JSON.stringify({
    fields: ['cmTrend', 'cmLow', 'cmAvg1', 'cmAvg7', 'cmAvg30', 'cmAvg', 'tcgMarket', 'tcgLow', 'jpTrend'],
    asOf: { cm: cmPricesRaw.createdAt || null, tcg: tcgMeta.lastUpdated || null },
    fx,
    p: prices,
  });

  // ------------------------------------------------ Historique
  const dates = listSnapshotDates();
  const shards = Array.from({ length: HISTORY_SHARDS }, () => ({}));
  const series = new Map(); // id -> {e:[], u:[], j:[]}
  for (const c of [...cards, ...extras]) series.set(c.id, { e: [], u: [], j: [] });
  const push = (arr, day, v) => {
    if (v == null || !Number.isFinite(v)) return;
    const last = arr[arr.length - 1];
    if (last && last[1] === v) {
      // Valeur identique : on ne garde que les extrémités du plateau
      const prev = arr[arr.length - 2];
      if (prev && prev[1] === v) last[0] = day;
      else arr.push([day, v]);
      return;
    }
    arr.push([day, v]);
  };
  for (const date of dates) {
    const snap = readSnapshot(date);
    if (!snap) continue;
    const day = epochDay(date);
    for (const c of cards) {
      const s = series.get(c.id);
      const m = byTcg.get(c.id);
      if (snap.tcg) push(s.u, day, snap.tcg[c.id]);
      if (snap.cm && m?.west) push(s.e, day, snap.cm[m.west.id]?.[0]);
      if (snap.cm && m?.jp) push(s.j, day, snap.cm[m.jp.id]?.[0]);
    }
    if (snap.cm) for (const x of extras) push(series.get(x.id).e, day, snap.cm[x.cmId]?.[0]);
  }
  for (const [id, s] of series) {
    const o = {};
    if (s.e.length) o.e = s.e;
    if (s.u.length) o.u = s.u;
    if (s.j.length) o.j = s.j;
    if (Object.keys(o).length) shards[id % HISTORY_SHARDS][id] = o;
  }
  rmSync(path.join(WEB_DATA, 'history'), { recursive: true, force: true });
  const histHashes = shards.map((s, i) => writeData(`history/${String(i).padStart(2, '0')}.json`, JSON.stringify(s)));
  const historyV = hash(histHashes.join(''));

  // ------------------------------------------------ Index de reconnaissance
  const idxFile = P.embeddings(cfg.key);
  let indexInfo = { count: 0, dim: 0 };
  let indexV = null;
  if (existsSync(idxFile)) {
    const full = decodeIndex(readFileSync(idxFile));
    const keep = new Set(cards.map((c) => c.id));
    const ranks = [];
    for (let i = 0; i < full.count; i++) if (keep.has(full.ids[i])) ranks.push(i);
    const ids = new Uint32Array(ranks.length);
    const scales = new Float32Array(ranks.length);
    const vectors = new Int8Array(ranks.length * full.dim);
    ranks.forEach((r, k) => {
      ids[k] = full.ids[r];
      scales[k] = full.scales[r];
      vectors.set(full.vectors.subarray(r * full.dim, (r + 1) * full.dim), k * full.dim);
    });
    const bytes = encodeIndex({ ids, scales, vectors, dim: full.dim });
    indexV = writeData('index.bin', bytes);
    indexInfo = { count: ranks.length, dim: full.dim };
  } else {
    console.warn(`Pas d'index de reconnaissance pour le modèle ${cfg.key} (lancer pipeline/embed.mjs)`);
  }

  // ------------------------------------------------ Manifeste
  const calib = readJson(P.calibration(cfg.key), null);
  const catalogV = writeData('catalog.json', catalogJson);
  const pricesV = writeData('prices.json', pricesJson);
  const manifest = {
    v: 1,
    builtAt: new Date().toISOString(),
    model: {
      key: cfg.key,
      name: cfg.name,
      file: `model/${cfg.file}?v=${cfg.key}`,
      inputW: cfg.inputW,
      inputH: cfg.inputH,
      inset: cfg.inset,
      pooling: cfg.pooling,
      mean: cfg.mean,
      std: cfg.std,
    },
    thresholds: calib?.thresholds || cfg.thresholds,
    calibrated: Boolean(calib),
    files: {
      catalog: `data/catalog.json?v=${catalogV}`,
      prices: `data/prices.json?v=${pricesV}`,
      index: indexV ? `data/index.bin?v=${indexV}` : null,
      history: `data/history/`,
      historyV,
      historyShards: HISTORY_SHARDS,
    },
    counts: { cards: cards.length, cmOnly: extras.length, indexed: indexInfo.count, dim: indexInfo.dim, snapshots: dates.length, firstSnapshot: dates[0] || null },
    asOf: { cm: cmPricesRaw.createdAt || null, tcg: tcgMeta.lastUpdated || null, fx },
    imgBase: process.env.IMG_BASE || 'https://tcgplayer-cdn.tcgplayer.com/product/',
  };
  writeJson(path.join(WEB_DATA, 'manifest.json'), manifest, { pretty: true });

  // ------------------------------------------------ Rapport
  const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)} %` : '-');
  const tot = cards.length;
  const w = stats.west;
  const j = stats.jp;
  const lines = [
    `### Construction des données de l'appli`,
    `- ${tot} cartes, ${indexInfo.count} reconnaissables (${pct(indexInfo.count, tot)}), ${dates.length} instantanés de prix (depuis ${dates[0] || '-'})`,
    `- Prix Cardmarket (Occident) : fort ${pct(w[3], tot)}, moyen ${pct(w[2], tot)}, faible ${pct(w[1], tot)}, aucun ${pct(w[0], tot)}`,
    `- Prix Cardmarket (Japon) : fort ${pct(j[3], tot)}, moyen ${pct(j[2], tot)}, faible ${pct(j[1], tot)}, aucun ${pct(j[0], tot)}`,
    `- Seuils de reconnaissance : ${JSON.stringify(manifest.thresholds)}${calib ? ' (calibrés)' : ' (par défaut)'}`,
    `- Versions vues seulement sur Cardmarket (impressions européennes) : ${extras.length}`,
  ];
  const cmOnlyRows = extras.map((x) => {
    const g = groups.get(x.group);
    const r = cmRow(x.cmId);
    return `| ${x.cmId} | ${x.num} | ${x.name} | ${g ? g.abbreviation || g.name : '-'} | V.${x.v || 1} | ${r?.[2] ?? '-'} |`;
  });
  summary(lines.join('\n'));
  const expRows = expansions
    .sort((a, b) => (b.firstAdded || '').localeCompare(a.firstAdded || ''))
    .map((e) => {
      const g = groups.get(e.group);
      return `| ${e.exp} | ${e.region} | ${g ? `${g.abbreviation || ''} ${g.name}` : '-'} | ${(e.coverage * 100).toFixed(0)} % | ${e.products} | ${e.firstAdded || '-'} | ${e.dateGap?.toFixed(0) ?? '-'} | ${e.priceGap?.toFixed(2) ?? '-'} | ${e.regionReason} |`;
    });
  const report = [
    `# Rapprochement TCGplayer / Cardmarket`,
    ``,
    `Généré le ${manifest.builtAt}. Corrections possibles dans \`pipeline/overrides.json\`.`,
    ``,
    lines.slice(1).join('\n'),
    ``,
    `## Extensions Cardmarket`,
    ``,
    `| idExpansion | région | groupe TCGplayer le plus proche | couverture | produits | 1er ajout | écart dates (j) | écart prix (log) | raison |`,
    `|---|---|---|---|---|---|---|---|---|`,
    ...expRows,
    ``,
    `## Versions vues seulement sur Cardmarket`,
    ``,
    `Produits d'une extension principale qu'aucune version TCGplayer ne prend (en pratique, la Treasure Rare française de chaque extension). Ils entrent dans l'appli sous l'identifiant ${CM_ONLY_BASE} + idProduct, sans image.`,
    ``,
    `| idProduct | numéro | nom | extension | version | tendance (€) |`,
    `|---|---|---|---|---|---|`,
    ...cmOnlyRows,
  ].join('\n');
  ensureDir(path.dirname(P.report('matching.md')));
  writeFileSync(P.report('matching.md'), report);
}

main();
