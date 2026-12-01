#!/usr/bin/env node
// Calcule les vecteurs de reconnaissance des cartes qui n'en ont pas encore
// (ou dont l'image TCGplayer a changé), et met à jour le cache store/embeddings/.
//
// Usage : node pipeline/embed.mjs [--limit=N] [--recheck-days=90]

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { TCG_IMG, loadModelConfig } from './config.mjs';
import { getBuffer, mapLimit } from './lib/http.mjs';
import { readJson, summary, todayUtc, writeBytes, writeJson } from './lib/fsutil.mjs';
import { P } from './lib/store.mjs';
import { cardImageToTensor } from './lib/image-node.mjs';
import { embed, loadSession } from './lib/model-node.mjs';
import { decodeIndex, encodeIndex } from '../shared/index-format.js';
import { quantizeInt8 } from '../shared/embed.js';

const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const LIMIT = Number(argv.limit || process.env.EMBED_LIMIT || Infinity);
const RECHECK_DAYS = Number(argv['recheck-days'] || 90);
const RECHECK_EVERY = 7; // jours entre deux vérifications d'image pour les sorties récentes
const PLACEHOLDER_MIN = 5; // une même image sur >= 5 produits = image provisoire
const IMG_SOURCE = process.env.IMG_SOURCE || null; // dossier local d'images (tests hors ligne)

const cfg = loadModelConfig();

function loadCache() {
  const file = P.embeddings(cfg.key);
  const vectors = new Map(); // id -> { q: Int8Array, scale }
  let dim = null;
  if (existsSync(file)) {
    const idx = decodeIndex(readFileSync(file));
    dim = idx.dim;
    for (let i = 0; i < idx.count; i++) {
      vectors.set(idx.ids[i], { q: idx.vectors.slice(i * idx.dim, (i + 1) * idx.dim), scale: idx.scales[i] });
    }
  }
  const meta = readJson(P.embeddings(cfg.key).replace(/\.bin$/, '.meta.json'), {});
  return { vectors, meta, dim };
}

function saveCache({ vectors, meta, dim }) {
  const ids = [...vectors.keys()].sort((a, b) => a - b);
  const scales = new Float32Array(ids.length);
  const flat = new Int8Array(ids.length * dim);
  ids.forEach((id, i) => {
    const v = vectors.get(id);
    scales[i] = v.scale;
    flat.set(v.q, i * dim);
  });
  writeBytes(P.embeddings(cfg.key), encodeIndex({ ids: Uint32Array.from(ids), scales, vectors: flat, dim }));
  writeJson(P.embeddings(cfg.key).replace(/\.bin$/, '.meta.json'), meta);
}

async function fetchImage(id) {
  if (IMG_SOURCE) {
    for (const ext of ['jpg', 'png', 'webp']) {
      const f = path.join(IMG_SOURCE, `${id}.${ext}`);
      if (existsSync(f)) return readFileSync(f);
    }
    throw new Error('image locale absente');
  }
  try {
    return await getBuffer(TCG_IMG(id, 'in_1000x1000'), { retries: 2, timeoutMs: 30_000 });
  } catch {
    return getBuffer(TCG_IMG(id, '200w'), { retries: 2, timeoutMs: 30_000 });
  }
}

const sha = (buf) => createHash('sha1').update(buf).digest('hex').slice(0, 12);

async function main() {
  const t0 = Date.now();
  const today = todayUtc();
  const cards = readJson(P.latest('tcg-cards.json'));
  const groups = readJson(P.latest('tcg-groups.json'), []);
  const recentGroups = new Set(
    groups
      .filter((g) => Date.parse(g.publishedOn) >= Date.now() - RECHECK_DAYS * 86_400_000)
      .map((g) => g.groupId),
  );
  const cache = loadCache();

  // Images provisoires : même empreinte sur plusieurs produits
  const hashCount = new Map();
  for (const m of Object.values(cache.meta)) if (m.h) hashCount.set(m.h, (hashCount.get(m.h) || 0) + 1);

  const todo = [];
  for (const c of cards) {
    if (c.img === 0) continue;
    const m = cache.meta[c.id];
    const placeholder = m?.h && hashCount.get(m.h) >= PLACEHOLDER_MIN;
    if (!cache.vectors.has(c.id) || placeholder) {
      todo.push(c);
      continue;
    }
    const age = m?.at ? (Date.parse(today) - Date.parse(m.at)) / 86_400_000 : Infinity;
    if (recentGroups.has(c.group) && age >= RECHECK_EVERY) todo.push(c);
  }
  const work = todo.slice(0, LIMIT);
  console.log(`Embeddings (${cfg.key}) : ${cache.vectors.size} en cache, ${todo.length} à (re)calculer, traitement de ${work.length}`);
  if (!work.length) {
    summary(`### Reconnaissance\n- index à jour : ${cache.vectors.size} cartes (modèle ${cfg.key})`);
    return;
  }

  const session = await loadSession(cfg);
  let done = 0;
  let changed = 0;
  let failed = 0;
  let skippedPlaceholder = 0;
  const CHUNK = 48;
  for (let s = 0; s < work.length; s += CHUNK) {
    const chunk = work.slice(s, s + CHUNK);
    const prepared = await mapLimit(chunk, 6, async (c) => {
      try {
        const buf = await fetchImage(c.id);
        const h = sha(buf);
        const old = cache.meta[c.id];
        if (old?.h === h && cache.vectors.has(c.id) && !(hashCount.get(h) >= PLACEHOLDER_MIN)) {
          cache.meta[c.id] = { ...old, at: today };
          return null; // image inchangée
        }
        return { c, h, tensor: await cardImageToTensor(buf, cfg) };
      } catch (err) {
        failed++;
        if (failed <= 20) console.warn(`  image ${c.id} (${c.num} ${c.name}) : ${err.message}`);
        return null;
      }
    });
    for (const p of prepared) {
      if (!p) continue;
      // Une image partagée par plusieurs produits est probablement un visuel provisoire.
      const n = (hashCount.get(p.h) || 0) + (cache.meta[p.c.id]?.h === p.h ? 0 : 1);
      hashCount.set(p.h, n);
      cache.meta[p.c.id] = { h: p.h, at: today };
      if (n >= PLACEHOLDER_MIN) {
        cache.vectors.delete(p.c.id);
        skippedPlaceholder++;
        continue;
      }
      const v = await embed(session, p.tensor, cfg);
      cache.dim = cache.dim ?? v.length;
      if (cache.dim !== v.length) throw new Error(`Dimension inattendue ${v.length} (cache ${cache.dim})`);
      if (cache.vectors.has(p.c.id)) changed++;
      cache.vectors.set(p.c.id, quantizeInt8(v));
      done++;
    }
    if ((s / CHUNK) % 10 === 9) {
      saveCache(cache);
      console.log(`  ${Math.min(s + CHUNK, work.length)}/${work.length} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    }
  }
  // Nettoyage des produits provisoires qui partagent une même image
  for (const [id, m] of Object.entries(cache.meta)) {
    if (m.h && hashCount.get(m.h) >= PLACEHOLDER_MIN) cache.vectors.delete(Number(id));
  }
  if (cache.dim) saveCache(cache);
  summary(
    `### Reconnaissance\n- ${done} vecteurs calculés (${changed} images mises à jour), ${failed} échecs, ${skippedPlaceholder} images provisoires ignorées\n- index : ${cache.vectors.size} cartes, modèle ${cfg.key}, ${((Date.now() - t0) / 1000).toFixed(0)} s`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
