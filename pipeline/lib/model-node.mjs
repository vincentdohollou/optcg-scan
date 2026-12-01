import { existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as ort from 'onnxruntime-node';
import { MODEL_DIR } from '../config.mjs';
import { poolOutputs } from '../../shared/embed.js';
import { getBuffer } from './http.mjs';
import { writeBytes } from './fsutil.mjs';

export function modelPath(cfg) {
  return path.join(MODEL_DIR, cfg.file);
}

/** Télécharge le modèle s'il n'est pas déjà présent (le cache CI le conserve entre exécutions). */
export async function ensureModel(cfg) {
  const file = modelPath(cfg);
  if (existsSync(file) && statSync(file).size > 64) return file;
  if (!cfg.url) throw new Error(`Modèle absent et pas d'URL : ${file}`);
  console.log(`Téléchargement du modèle ${cfg.url}`);
  const buf = await getBuffer(cfg.url, { timeoutMs: 600_000, retries: 3 });
  writeBytes(file, buf);
  console.log(`Modèle enregistré (${(buf.length / 1e6).toFixed(1)} Mo)`);
  return file;
}

export async function loadSession(cfg) {
  const file = await ensureModel(cfg);
  const session = await ort.InferenceSession.create(file, {
    intraOpNumThreads: Math.max(1, os.availableParallelism?.() ?? os.cpus().length),
    graphOptimizationLevel: 'all',
  });
  return session;
}

export async function embed(session, tensor, cfg) {
  const input = new ort.Tensor('float32', tensor, [1, 3, cfg.inputH, cfg.inputW]);
  const out = await session.run({ [session.inputNames[0]]: input });
  const plain = {};
  for (const [k, v] of Object.entries(out)) plain[k] = { data: v.data, dims: v.dims };
  return poolOutputs(plain, cfg.pooling);
}
