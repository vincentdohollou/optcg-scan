// Organisation des données persistantes (branche git `data`, extraite dans ./store).
//
// store/
//   latest/        dernières données sources complètes (réécrites chaque jour)
//   snapshots/     un fichier par jour : prix minimaux pour l'historique
//   embeddings/    vecteurs de reconnaissance déjà calculés (par clé de modèle)
//   calibration/   seuils suggérés par l'évaluation (par clé de modèle)
//   reports/       rapports lisibles (rapprochement Cardmarket, évaluation)

import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { ROOT, STORE, DAILY_RETENTION_DAYS } from '../config.mjs';
import { listFiles, readJson, writeJson } from './fsutil.mjs';

export const P = {
  latest: (name) => path.join(STORE, 'latest', name),
  snapshotsDir: path.join(STORE, 'snapshots'),
  snapshot: (date) => path.join(STORE, 'snapshots', `${date}.json`),
  embeddings: (key) => path.join(STORE, 'embeddings', `${key}.bin`),
  calibration: (key) => path.join(STORE, 'calibration', `${key}.json`),
  report: (name) => path.join(STORE, 'reports', name),
  overrides: path.join(ROOT, 'pipeline', 'overrides.json'),
};

export function listSnapshotDates() {
  return listFiles(P.snapshotsDir, /^\d{4}-\d{2}-\d{2}\.json$/).map((f) => f.slice(0, 10));
}

export function readSnapshot(date) {
  return readJson(P.snapshot(date), null);
}

/** Fusionne `part` dans l'instantané du jour (sans écraser les clés absentes de `part`). */
export function mergeSnapshot(date, part) {
  const cur = readJson(P.snapshot(date), { d: date });
  writeJson(P.snapshot(date), { ...cur, ...part, d: date });
}

export function isoWeek(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - firstThu) / 86_400_000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${week}`;
}

/** Au-delà de DAILY_RETENTION_DAYS, ne garde qu'un instantané par semaine ISO. */
export function pruneSnapshots(now = new Date()) {
  const cutoff = new Date(now.getTime() - DAILY_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10);
  const seen = new Set();
  let removed = 0;
  for (const date of listSnapshotDates()) {
    if (date >= cutoff) continue;
    const w = isoWeek(date);
    if (seen.has(w)) {
      unlinkSync(P.snapshot(date));
      removed++;
    } else seen.add(w);
  }
  return removed;
}

export function readOverrides() {
  const file = P.overrides;
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}
