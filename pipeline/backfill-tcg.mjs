#!/usr/bin/env node
// Rattrapage de l'historique TCGplayer à partir des archives quotidiennes de tcgcsv
// (disponibles depuis le 2024-02-08) : un point par semaine pour le passé, un par jour
// pour les RECENT_DAILY derniers jours. Idempotent : une semaine (ou un jour récent) déjà
// couverte dans store/snapshots/ n'est jamais retéléchargée, et une archive absente (404)
// est notée pour ne pas être redemandée. Après le premier passage, ce script ne télécharge
// donc plus rien, sauf pour combler un jour où la récupération quotidienne aurait échoué.
//
// Usage : node pipeline/backfill-tcg.mjs [--from=2024-02-08] [--recent-daily=30] [--max=400]
// Nécessite la commande `7z` (paquet p7zip-full).

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { CACHE, TCG_CATEGORY, TCGCSV } from './config.mjs';
import { getBuffer, sleep } from './lib/http.mjs';
import { ensureDir, readJson, summary, todayUtc, writeBytes, writeJson } from './lib/fsutil.mjs';
import { P, isoWeek, listSnapshotDates, mergeSnapshot, readSnapshot } from './lib/store.mjs';
import { pickTcgPrice } from './lib/parse.mjs';

const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const FROM = argv.from || '2024-02-08';
const RECENT_DAILY = Number(argv['recent-daily'] || 30);
const MAX = Number(argv.max || 400);

const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function plan(hasTcg, unavailable) {
  const today = todayUtc();
  const recentStart = addDays(today, -RECENT_DAILY);
  const covered = new Set();
  for (const [d, has] of hasTcg) if (has) covered.add(isoWeek(d));
  const out = [];
  for (let d = FROM; d < recentStart; d = addDays(d, 7)) {
    const w = isoWeek(d);
    if (!covered.has(w) && !unavailable.has(d)) {
      out.push(d);
      covered.add(w);
    }
  }
  for (let i = RECENT_DAILY; i >= 1; i--) {
    const d = addDays(today, -i);
    if (d >= FROM && !hasTcg.get(d) && !unavailable.has(d)) out.push(d);
  }
  return out;
}

async function main() {
  const cards = readJson(P.latest('tcg-cards.json'), []);
  const nameOf = new Map(cards.map((c) => [c.id, `${c.name} (${c.variant || ''})`]));
  const hasTcg = new Map(listSnapshotDates().map((d) => [d, Boolean(readSnapshot(d)?.tcg)]));
  const unavailableFile = P.latest('backfill-unavailable.json');
  const unavailable = new Set(readJson(unavailableFile, []));
  const dates = plan(hasTcg, unavailable);
  const work = dates.slice(0, MAX);
  console.log(`Rattrapage TCGplayer : ${dates.length} dates manquantes, traitement de ${work.length}`);
  const tmpRoot = ensureDir(path.join(CACHE, 'archives'));
  let ok = 0;
  let missing = 0;
  for (const date of work) {
    const url = `${TCGCSV}/archive/tcgplayer/prices-${date}.ppmd.7z`;
    const file = path.join(tmpRoot, `prices-${date}.7z`);
    const out = path.join(tmpRoot, `x-${date}`);
    try {
      const buf = await getBuffer(url, { retries: 2, timeoutMs: 180_000 });
      writeBytes(file, buf);
      rmSync(out, { recursive: true, force: true });
      execFileSync('7z', ['x', '-y', `-o${out}`, file], { stdio: 'ignore' });
      const catDir = path.join(out, date, String(TCG_CATEGORY));
      if (!existsSync(catDir)) {
        console.warn(`  ${date} : pas de données One Piece dans l'archive`);
        missing++;
        unavailable.add(date);
        continue;
      }
      const byProduct = new Map();
      for (const g of readdirSync(catDir)) {
        const f = path.join(catDir, g, 'prices');
        if (!existsSync(f)) continue;
        let j;
        try {
          j = JSON.parse(readFileSync(f, 'utf8'));
        } catch {
          continue;
        }
        for (const r of j.results || []) {
          if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
          byProduct.get(r.productId).push(r);
        }
      }
      const tcg = {};
      for (const [id, recs] of byProduct) {
        const rec = pickTcgPrice(recs, nameOf.get(id) || '');
        const v = rec?.marketPrice ?? rec?.midPrice ?? null;
        if (v != null) tcg[id] = Math.round(v * 100) / 100;
      }
      mergeSnapshot(date, { tcg, tcgAt: `archive ${date}` });
      ok++;
      if (ok % 10 === 0) console.log(`  ${ok}/${work.length} (${date}, ${Object.keys(tcg).length} prix)`);
    } catch (err) {
      if (err.status === 404) {
        missing++;
        unavailable.add(date);
      }
      console.warn(`  ${date} : ${err.message}`);
    } finally {
      rmSync(file, { force: true });
      rmSync(out, { recursive: true, force: true });
    }
    await sleep(1200); // on reste discret avec tcgcsv
  }
  writeJson(unavailableFile, [...unavailable].sort());
  if (!work.length) {
    console.log('Rattrapage TCGplayer : rien à télécharger.');
    return;
  }
  summary(`### Rattrapage historique TCGplayer\n- ${ok} dates ajoutées, ${missing} indisponibles, ${dates.length - work.length} restantes`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
