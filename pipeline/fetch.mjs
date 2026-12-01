#!/usr/bin/env node
// Récupère les sources (TCGplayer via tcgcsv, Cardmarket, taux de change),
// met à jour store/latest/ et écrit l'instantané du jour dans store/snapshots/.
//
// Usage : node pipeline/fetch.mjs [--force] [--only=tcg|cm|fx]

import {
  CM_PRICES_URL, CM_PRODUCTS_URL, FX_URLS, TCG_CATEGORY, TCGCSV,
} from './config.mjs';
import { getJson, getText, sleep } from './lib/http.mjs';
import { ext, normNum, parseCmName, parseTcgName, pickTcgPrice } from './lib/parse.mjs';
import { readJson, summary, todayUtc, writeJson } from './lib/fsutil.mjs';
import { P, mergeSnapshot, pruneSnapshots } from './lib/store.mjs';

const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');
const only = [...args].find((a) => a.startsWith('--only='))?.slice(7);
const want = (s) => !only || only.split(',').includes(s);

const round2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

// ---------------------------------------------------------------- TCGplayer
async function fetchTcg() {
  const prevMeta = readJson(P.latest('tcg-meta.json'), {});
  const lastUpdated = (await getText(`${TCGCSV}/last-updated.txt`)).trim();
  if (!FORCE && prevMeta.lastUpdated === lastUpdated) {
    console.log(`TCGplayer : pas de nouvelle mise à jour tcgcsv (${lastUpdated}), on garde les données existantes.`);
    return { skipped: true, lastUpdated };
  }
  const groupsRes = await getJson(`${TCGCSV}/tcgplayer/${TCG_CATEGORY}/groups`);
  const groups = (groupsRes.results || []).map((g) => ({
    groupId: g.groupId,
    name: g.name,
    abbreviation: g.abbreviation,
    publishedOn: g.publishedOn,
    isSupplemental: g.isSupplemental,
  }));
  const cards = [];
  const prices = {};
  const failed = [];
  for (const g of groups) {
    try {
      await sleep(150);
      const prods = (await getJson(`${TCGCSV}/tcgplayer/${TCG_CATEGORY}/${g.groupId}/products`)).results || [];
      await sleep(150);
      const pr = (await getJson(`${TCGCSV}/tcgplayer/${TCG_CATEGORY}/${g.groupId}/prices`)).results || [];
      const byProduct = new Map();
      for (const r of pr) {
        if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
        byProduct.get(r.productId).push(r);
      }
      for (const p of prods) {
        const numRaw = ext(p, 'Number');
        const isDon = /DON!!/i.test(p.name || '');
        if (!numRaw && !isDon) continue; // produits scellés, accessoires
        const { base, variant } = parseTcgName(p.name);
        cards.push({
          id: p.productId,
          name: base,
          variant,
          num: normNum(numRaw) || 'DON',
          rarity: ext(p, 'Rarity') || '',
          color: ext(p, 'Color') || '',
          type: ext(p, 'CardType') || '',
          group: g.groupId,
          img: p.imageCount ?? 1,
          url: p.url || null,
        });
        const rec = pickTcgPrice(byProduct.get(p.productId), p.name);
        if (rec) {
          prices[p.productId] = {
            market: round2(rec.marketPrice),
            low: round2(rec.lowPrice),
            mid: round2(rec.midPrice),
            sub: rec.subTypeName,
          };
        }
      }
    } catch (err) {
      failed.push(`${g.groupId} ${g.abbreviation || g.name}: ${err.message}`);
    }
  }
  if (cards.length === 0) throw new Error('TCGplayer : aucune carte récupérée');
  // Si quelques groupes ont échoué, on complète avec les données de la veille pour ces groupes.
  if (failed.length) {
    const prevCards = readJson(P.latest('tcg-cards.json'), []);
    const prevPrices = readJson(P.latest('tcg-prices.json'), {});
    const have = new Set(cards.map((c) => c.group));
    for (const c of prevCards) {
      if (have.has(c.group)) continue;
      cards.push(c);
      if (prevPrices[c.id]) prices[c.id] = prevPrices[c.id];
    }
  }
  writeJson(P.latest('tcg-groups.json'), groups);
  writeJson(P.latest('tcg-cards.json'), cards);
  writeJson(P.latest('tcg-prices.json'), prices);
  writeJson(P.latest('tcg-meta.json'), { lastUpdated, fetchedAt: new Date().toISOString(), failed });
  return { cards: cards.length, priced: Object.keys(prices).length, groups: groups.length, failed, lastUpdated };
}

// ---------------------------------------------------------------- Cardmarket
function parseCmDate(s) {
  if (!s) return null;
  const t = Date.parse(String(s).replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? t : null;
}

async function fetchCm() {
  const products = await getJson(CM_PRODUCTS_URL, { timeoutMs: 180_000 });
  const guide = await getJson(CM_PRICES_URL, { timeoutMs: 180_000 });
  const items = [];
  for (const p of products.products || []) {
    const { num } = parseCmName(p.name);
    items.push([p.idProduct, p.name, p.idExpansion, parseCmDate(p.dateAdded), p.idMetacard ?? null, num]);
  }
  const prices = {};
  for (const g of guide.priceGuides || []) {
    prices[g.idProduct] = [
      round2(g.avg), round2(g.low), round2(g.trend), round2(g.avg1), round2(g.avg7), round2(g.avg30),
    ];
  }
  if (!items.length || !Object.keys(prices).length) throw new Error('Cardmarket : fichiers vides');
  writeJson(P.latest('cm-products.json'), { createdAt: products.createdAt, fields: ['id', 'name', 'exp', 'added', 'metacard', 'num'], items });
  writeJson(P.latest('cm-prices.json'), { createdAt: guide.createdAt, fields: ['avg', 'low', 'trend', 'avg1', 'avg7', 'avg30'], items: prices });
  return { products: items.length, priced: Object.keys(prices).length, createdAt: guide.createdAt };
}

// ---------------------------------------------------------------- Change
async function fetchFx() {
  for (const url of FX_URLS) {
    try {
      const j = await getJson(url, { retries: 2, timeoutMs: 20_000 });
      const rate = j?.rates?.EUR;
      if (rate > 0.5 && rate < 2) {
        writeJson(P.latest('fx.json'), { usdEur: rate, date: j.date, source: url });
        return { usdEur: rate, date: j.date };
      }
    } catch (err) {
      console.warn(`Change : échec ${url} (${err.message})`);
    }
  }
  throw new Error('Change : aucune source disponible');
}

// ---------------------------------------------------------------- Principal
async function main() {
  const date = todayUtc();
  const report = [`### Récupération des données (${date})`, ''];
  const ok = {};
  for (const [name, fn] of [['tcg', fetchTcg], ['cm', fetchCm], ['fx', fetchFx]]) {
    if (!want(name)) continue;
    try {
      const r = await fn();
      ok[name] = r;
      report.push(`- **${name}** : ${JSON.stringify(r).slice(0, 400)}`);
    } catch (err) {
      report.push(`- **${name}** : ÉCHEC, ${err.message} (on garde les dernières données connues)`);
      console.error(err);
    }
  }

  // Instantané du jour à partir des dernières données connues (même si une source a échoué)
  const fx = readJson(P.latest('fx.json'), { usdEur: 0.92 }).usdEur;
  const part = { fx };
  const cmPrices = readJson(P.latest('cm-prices.json'), null);
  if (cmPrices) {
    const cm = {};
    for (const [id, a] of Object.entries(cmPrices.items)) {
      const trend = a[2];
      const low = a[1];
      if (trend != null || low != null) cm[id] = [trend, low];
    }
    part.cm = cm;
    part.cmAt = cmPrices.createdAt;
  }
  const tcgPrices = readJson(P.latest('tcg-prices.json'), null);
  if (tcgPrices) {
    const tcg = {};
    for (const [id, p] of Object.entries(tcgPrices)) {
      const v = p.market ?? p.mid ?? null;
      if (v != null) tcg[id] = v;
    }
    part.tcg = tcg;
    part.tcgAt = readJson(P.latest('tcg-meta.json'), {}).lastUpdated || null;
  }
  if (part.cm || part.tcg) {
    mergeSnapshot(date, part);
    report.push(`- instantané ${date} : ${Object.keys(part.cm || {}).length} prix Cardmarket, ${Object.keys(part.tcg || {}).length} prix TCGplayer`);
  }
  const removed = pruneSnapshots();
  if (removed) report.push(`- ${removed} anciens instantanés journaliers ramenés à un par semaine`);
  summary(report.join('\n'));

  if (!ok.tcg && !ok.cm && want('tcg') && want('cm')) {
    // Aucune source n'a répondu : on échoue seulement s'il n'existe aucune donnée antérieure.
    if (!cmPrices && !tcgPrices) process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
