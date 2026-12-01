#!/usr/bin/env node
// Vérifie que le modèle publié tourne avec onnxruntime-web (WebAssembly, le moteur utilisé dans
// le téléphone) et qu'il produit les mêmes vecteurs que onnxruntime-node, qui a servi à
// construire l'index. Échoue (code 1) si un opérateur n'est pas pris en charge ou si les
// vecteurs divergent.
//
// Usage : node tools/check-web-runtime.mjs [--n=6]

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-web/wasm';
import { TCG_IMG, loadModelConfig } from '../pipeline/config.mjs';
import { getBuffer } from '../pipeline/lib/http.mjs';
import { readJson, summary } from '../pipeline/lib/fsutil.mjs';
import { P } from '../pipeline/lib/store.mjs';
import { cardImageToPixels } from '../pipeline/lib/image-node.mjs';
import { modelPath } from '../pipeline/lib/model-node.mjs';
import { poolOutputs } from '../shared/embed.js';
import { decodeIndex } from '../shared/index-format.js';
import { pixelsToTensor } from '../shared/preprocess.js';

const N = Number(process.argv.find((a) => a.startsWith('--n='))?.slice(4) || 6);
const MIN_COSINE = 0.98;
const cfg = loadModelConfig();

async function image(id) {
  const dir = process.env.IMG_SOURCE;
  if (dir) {
    const f = path.join(dir, `${id}.jpg`);
    if (existsSync(f)) return readFileSync(f);
  }
  return getBuffer(TCG_IMG(id), { retries: 2, timeoutMs: 30_000 });
}

async function main() {
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(modelPath(cfg))), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  const index = decodeIndex(readFileSync(P.embeddings(cfg.key)));
  const known = new Set(readJson(P.latest('tcg-cards.json')).map((c) => c.id));
  const ranks = [];
  for (let k = 0; k < N; k++) {
    const r = Math.floor(((k + 0.5) / N) * index.count);
    if (known.has(index.ids[r])) ranks.push(r);
  }
  const cosines = [];
  let ms = 0;
  for (const r of ranks) {
    const id = index.ids[r];
    const px = await cardImageToPixels(await image(id), cfg);
    const tensor = pixelsToTensor(px.data, px.width, px.height, cfg.mean, cfg.std, px.channels);
    const t0 = performance.now();
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', tensor, [1, 3, cfg.inputH, cfg.inputW]) });
    ms += performance.now() - t0;
    const plain = {};
    for (const [k, v] of Object.entries(out)) plain[k] = { data: v.data, dims: v.dims };
    const vec = poolOutputs(plain, cfg.pooling);
    let dot = 0;
    let norm = 0;
    for (let d = 0; d < index.dim; d++) {
      const g = index.vectors[r * index.dim + d] * index.scales[r];
      dot += g * vec[d];
      norm += g * g;
    }
    cosines.push(dot / Math.sqrt(norm));
  }
  const min = Math.min(...cosines);
  const ok = cosines.length > 0 && min >= MIN_COSINE;
  summary(
    `### Contrôle du moteur du navigateur (onnxruntime-web)\n- ${cosines.length} cartes, similarité avec l'index : min ${min.toFixed(4)} (seuil ${MIN_COSINE}), ${(ms / Math.max(1, cosines.length)).toFixed(0)} ms par analyse sur 1 cœur\n- ${ok ? 'OK' : 'ÉCHEC : le modèle ne se comporte pas comme dans le pipeline'}`,
  );
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  summary(`### Contrôle du moteur du navigateur\n- ÉCHEC : ${err.message}`);
  process.exit(1);
});
