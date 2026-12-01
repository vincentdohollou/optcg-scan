import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJson(file, fallback = undefined) {
  if (!existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Fichier absent : ${file}`);
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Écriture atomique (fichier temporaire puis renommage). */
export function writeJson(file, data, { pretty = false } = {}) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data));
  renameSync(tmp, file);
}

export function writeBytes(file, bytes) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, file);
}

export function listFiles(dir, re) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => !re || re.test(f)).sort();
}

export function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

/** Ajoute une ligne au résumé de job GitHub Actions (si disponible) et l'affiche. */
export function summary(md) {
  console.log(md);
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) writeFileSync(f, md + '\n', { flag: 'a' });
}
