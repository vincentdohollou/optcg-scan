// Données de l'appli : catalogue, prix, historique, réglages de prix.
import { fmtEur, fmtUsd, parseIso, todayEpochDay } from './format.js';
import { cleanShape } from './portfolio.js';
import { CM_ONLY_BASE } from '../../shared/ids.js';

const BASE = new URL('./', document.baseURI).href;
export const url = (p) => new URL(p, BASE).href;

export const state = {
  manifest: null,
  cards: [], // cartes du catalogue
  byId: new Map(),
  byNum: new Map(),
  groups: {},
  prices: {},
  fx: 0.92,
  asOf: {},
  history: new Map(), // shard -> Promise<object>
};

const F = { cmTrend: 0, cmLow: 1, cmAvg1: 2, cmAvg7: 3, cmAvg30: 4, cmAvg: 5, tcgMarket: 6, tcgLow: 7, jpTrend: 8 };

export async function loadManifest() {
  const res = await fetch(url('data/manifest.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`manifest.json introuvable (${res.status})`);
  state.manifest = await res.json();
  return state.manifest;
}

export async function loadCatalog() {
  const m = state.manifest;
  const [cat, pr] = await Promise.all([
    fetch(url(m.files.catalog)).then((r) => r.json()),
    fetch(url(m.files.prices)).then((r) => r.json()),
  ]);
  state.groups = cat.groups;
  state.cards = cat.cards.map((c) => {
    const g = cat.groups[c.g] || ['', '', ''];
    return {
      id: c.i,
      name: c.n,
      variant: c.v || '',
      num: c.no,
      rarity: c.r || '',
      color: c.c || '',
      type: c.t || '',
      group: c.g,
      set: g[0] || g[1],
      setName: g[1],
      released: g[2],
      cm: c.cm ?? null,
      cmQ: c.cq ?? 0,
      cmV: c.cv ?? 0,
      jp: c.jp ?? null,
      jpQ: c.jq ?? 0,
      // Version que seul Cardmarket connaît (Treasure Rare française...) : ni image ni prix TCGplayer
      cmOnly: Boolean(c.x),
      key: searchKey(`${c.n} ${c.no} ${c.v || ''} ${g[0] || ''} ${g[1] || ''} ${c.r || ''}`),
    };
  });
  state.byId = new Map(state.cards.map((c) => [c.id, c]));
  state.byNum = new Map();
  for (const c of state.cards) {
    if (!state.byNum.has(c.num)) state.byNum.set(c.num, []);
    state.byNum.get(c.num).push(c);
  }
  state.prices = pr.p;
  state.fx = pr.fx || 0.92;
  state.asOf = pr.asOf || {};
}

export function searchKey(s) {
  return String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const imgUrl = (id, size = '200w') =>
  id >= CM_ONLY_BASE
    ? url('icons/no-image.svg') // pas d'image officielle pour les versions propres à Cardmarket
    : `${state.manifest?.imgBase || 'https://tcgplayer-cdn.tcgplayer.com/product/'}${id}_${size}.jpg`;

export function rawPrices(id) {
  const a = state.prices[id] || [];
  const o = {};
  for (const [k, i] of Object.entries(F)) o[k] = a[i] ?? null;
  return o;
}

export const BASES = {
  trend: { label: 'Tendance Cardmarket', short: 'tendance' },
  avg7: { label: 'Moyenne 7 jours Cardmarket', short: 'moy. 7 j' },
  avg30: { label: 'Moyenne 30 jours Cardmarket', short: 'moy. 30 j' },
  low: { label: 'Prix le plus bas Cardmarket', short: 'prix bas' },
  tcg: { label: 'TCGplayer (converti en €)', short: 'TCGplayer' },
};

// Prix Cardmarket à utiliser pour chaque base, avec son repli quand il manque (ex. aucune offre
// en vente : pas de prix bas, on prend la tendance). On garde la base réellement utilisée pour
// que le libellé affiché dise la vérité.
const CM_FIELDS = { trend: ['cmTrend', 'cmAvg7'], avg7: ['cmAvg7', 'cmTrend'], avg30: ['cmAvg30', 'cmTrend'], low: ['cmLow', 'cmTrend'] };
const FIELD_BASIS = { cmTrend: 'trend', cmAvg7: 'avg7', cmAvg30: 'avg30', cmLow: 'low' };
function cmPick(p, basis) {
  for (const f of CM_FIELDS[basis] || CM_FIELDS.trend) if (p[f] != null) return { eur: p[f], basis: FIELD_BASIS[f] };
  return null;
}

/**
 * Prix de référence d'une carte selon la base choisie.
 * Retourne { eur, source: 'cm' | 'tcg', approx: bool, cmBasis } ; repli sur TCGplayer converti si
 * Cardmarket manque. cmBasis : la base Cardmarket réellement utilisée (après repli).
 */
export function refPrice(id, basis = 'trend') {
  const p = rawPrices(id);
  const card = state.byId.get(id);
  const pick = cmPick(p, basis === 'tcg' ? 'trend' : basis);
  if (basis !== 'tcg' && pick) return { eur: pick.eur, source: 'cm', approx: (card?.cmQ ?? 0) <= 1, cmBasis: pick.basis };
  if (p.tcgMarket != null) return { eur: p.tcgMarket * state.fx, source: 'tcg', approx: basis !== 'tcg' };
  if (pick) return { eur: pick.eur, source: 'cm', approx: true, cmBasis: pick.basis };
  return { eur: null, source: null, approx: false };
}

/**
 * Les deux prix d'une carte, pour les afficher côte à côte sur la même carte :
 * Cardmarket (en €, selon la base choisie) et TCGplayer (en $, avec l'équivalent en €).
 * refSource dit lequel compte dans les totaux (le lot, la collection).
 */
export function pricePair(id, basis = 'trend') {
  const p = rawPrices(id);
  const card = state.byId.get(id);
  const cm = cmPick(p, basis === 'tcg' ? 'trend' : basis);
  return {
    cm: cm == null ? null : { eur: cm.eur, approx: (card?.cmQ ?? 0) <= 1, label: BASES[cm.basis].short },
    tcg: p.tcgMarket == null ? null : { usd: p.tcgMarket, eur: p.tcgMarket * state.fx },
    refSource: refPrice(id, basis).source,
  };
}

/**
 * Prix périmés ? Les deux sources sont mises à jour chaque jour ; au-delà de 60 h, la mise à jour
 * de la nuit a échoué (ou l'appli est restée ouverte depuis longtemps).
 */
export const STALE_HOURS = 60;
export function isStale(src) {
  const d = parseIso(state.asOf?.[src]);
  return Boolean(d) && Date.now() - d.getTime() > STALE_HOURS * 3_600_000;
}

export function priceLabel(id, basis) {
  const r = refPrice(id, basis);
  if (r.eur == null) return 'Prix inconnu';
  return `${r.approx ? '≈ ' : ''}${fmtEur(r.eur)}`;
}

export function secondaryLine(id) {
  const p = rawPrices(id);
  const parts = [];
  if (p.tcgMarket != null) parts.push(`TCGplayer ${fmtUsd(p.tcgMarket)}`);
  if (p.jpTrend != null) parts.push(`JP ${fmtEur(p.jpTrend)}`);
  if (p.cmLow != null) parts.push(`dès ${fmtEur(p.cmLow)}`);
  return parts.join(' · ');
}

// ------------------------------------------------------------ Historique
export function loadHistory(id) {
  const m = state.manifest;
  const n = m.files.historyShards || 64;
  const shard = id % n;
  if (!state.history.has(shard)) {
    const p = fetch(url(`${m.files.history}${String(shard).padStart(2, '0')}.json?v=${m.files.historyV}`))
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
    state.history.set(shard, p);
  }
  return state.history.get(shard).then((s) => s[id] || {});
}

/** Valeur d'une série à une date (dernière valeur connue avant ou à cette date). */
export function valueAt(series, day) {
  if (!series?.length) return null;
  let v = null;
  for (const [d, x] of series) {
    if (d > day) break;
    v = x;
  }
  return v;
}

/**
 * Variation sur `days` jours de la série de référence (Cardmarket, sinon TCGplayer), ou de la
 * série demandée (`key` : 'e' Cardmarket, 'u' TCGplayer).
 * Repli : tendance vs moyenne 30 j du guide Cardmarket quand l'historique est trop court.
 */
export function changeOver(id, hist, days = 30, key = null) {
  const today = todayEpochDay();
  const s = cleanShape(key ? hist?.[key] : hist?.e?.length ? hist.e : hist?.u);
  if (s?.length >= 2) {
    const first = s[0][0];
    if (today - first >= days - 3) {
      const now = s[s.length - 1][1];
      const then = valueAt(s, today - days);
      if (now && then) return { ratio: now / then - 1, label: `${days} j` };
    }
  }
  if (key === 'u') return null;
  const p = rawPrices(id);
  if (p.cmTrend && p.cmAvg30) return { ratio: p.cmTrend / p.cmAvg30 - 1, label: 'vs moy. 30 j' };
  return null;
}

export function variantsOf(card) {
  return (state.byNum.get(card.num) || []).slice().sort((a, b) => (a.released || '').localeCompare(b.released || '') || a.id - b.id);
}

export function cardmarketUrl(card) {
  return `https://www.cardmarket.com/fr/OnePiece/Products/Search?searchString=${encodeURIComponent(card.num)}`;
}
export function tcgplayerUrl(card) {
  if (card.cmOnly) return null;
  return `https://www.tcgplayer.com/product/${card.id}`;
}
// Ventes eBay terminées d'une carte notée (PSA 10 par défaut). Les annonces ne reprennent pas
// les libellés TCGplayer mot pour mot : on garde la première partie de la version, sans l'année,
// pour ne pas exclure de ventes (« Dash Pack 2025 » devient « Dash Pack »,
// « Illustration Box Vol.1 · Textured » devient « Illustration Box Vol.1 »).
export function ebayGradedUrl(card, grade = 'PSA 10') {
  // « Cardmarket V.2 » ne veut rien dire sur eBay : sans version, la recherche reste large
  const version = card.cmOnly ? '' : String(card.variant || '').split(' · ')[0].replace(/\b(19|20)\d{2}\b/g, '');
  const q = [card.name, card.num, version, grade].join(' ').replace(/\s+/g, ' ').trim();
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1`;
}
