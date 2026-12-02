// Calculs du portefeuille (sans DOM, testables sous Node).
//
// Principe, comme un portefeuille d'actions à quantités constantes : la valeur passée de la
// collection actuelle est reconstituée carte par carte. Pour chaque carte, la courbe de prix
// sert à connaître sa variation (en %) ; elle est recalée pour que son dernier point égale le
// prix affiché aujourd'hui. Ainsi la courbe du portefeuille finit exactement sur la valeur totale
// affichée, et les variations ne dépendent pas de l'écart de niveau entre deux sources de prix.
//
// Source de la courbe d'une carte :
//  - base Cardmarket : historique Cardmarket s'il couvre la période, sinon historique TCGplayer
//    (forme seulement, marqué "estimé") : l'historique Cardmarket ne démarre qu'à la mise en service
//  - base TCGplayer : historique TCGplayer

/** Valeurs d'une série [[jour, valeur]...] (triée) aux jours demandés (triés), en prolongeant à plat. */
export function sampleSeries(series, days) {
  const out = new Array(days.length);
  if (!series?.length) return out.fill(null);
  let j = 0;
  let cur = series[0][1];
  for (let i = 0; i < days.length; i++) {
    while (j < series.length && series[j][0] <= days[i]) {
      cur = series[j][1];
      j++;
    }
    out[i] = cur;
  }
  return out;
}

/**
 * Coupe une série à sa dernière rupture : un saut de plus de x5 d'un point au suivant est
 * presque toujours un changement de produit côté source (version reclassée, mauvaise
 * catégorie), pas un vrai mouvement de marché. Seule la partie après la rupture est gardée.
 */
export const JUMP = 5;
export function cleanShape(s) {
  if (!s?.length) return s;
  let cut = 0;
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1][1];
    const b = s[i][1];
    if (a > 0 && b > 0 && (b / a > JUMP || a / b > JUMP)) cut = i;
  }
  return cut ? s.slice(cut) : s;
}

/** Courbe utilisée pour une carte et sa source ('cm' | 'tcg' | null). */
export function pickShape(hist, { basis, hasCm, start }) {
  const e = cleanShape(hist?.e);
  const u = cleanShape(hist?.u);
  const covers = (s) => s?.length >= 2 && s[0][0] <= start + 2;
  if (basis !== 'tcg' && hasCm && covers(e)) return { s: e, source: 'cm' };
  if (u?.length >= 2) return { s: u, source: 'tcg' };
  if (basis !== 'tcg' && e?.length >= 2) return { s: e, source: 'cm' };
  return { s: null, source: null };
}

/**
 * @param {{id:number, qty:number}[]} items
 * @param {object} o
 * @param {(id:number)=>number|null} o.price       prix unitaire actuel (€) selon la base choisie
 * @param {(id:number)=>object} o.history          historique { e, u } de la carte (déjà chargé)
 * @param {(id:number)=>boolean} o.hasCm           la carte a un produit Cardmarket rapproché
 * @param {string} o.basis
 * @param {number|null} o.days                     période (null = tout l'historique)
 * @param {number} o.today                         jour courant (jours depuis 1970)
 * @param {number} [o.maxPoints=160]
 */
export function computePortfolio(items, { price, history, hasCm, basis, days, today, maxPoints = 160 }) {
  const held = items.map((it) => ({ ...it, p0: price(it.id) })).filter((it) => it.p0 != null && it.qty > 0);
  // Fin de la période : dernier jour où l'on a des prix (souvent la veille au matin)
  let end = 0;
  let first = Infinity;
  const hists = new Map();
  for (const it of held) {
    const h = history(it.id) || {};
    hists.set(it.id, h);
    for (const s of [h.e, h.u]) {
      if (!s?.length) continue;
      end = Math.max(end, s[s.length - 1][0]);
      first = Math.min(first, s[0][0]);
    }
  }
  if (!end) end = today;
  const start = days ? end - days : Number.isFinite(first) ? first : end - 30;

  // Jours échantillonnés pour la courbe (quotidien sur les périodes courtes)
  const span = Math.max(1, end - start);
  const step = Math.max(1, Math.ceil(span / maxPoints));
  const grid = [];
  for (let d = start; d < end; d += step) grid.push(d);
  grid.push(end);

  const totals = new Array(grid.length).fill(0);
  const perCard = new Map();
  let estimated = 0;
  let flat = 0;
  for (const it of held) {
    const { s, source } = pickShape(hists.get(it.id), { basis, hasCm: hasCm(it.id), start });
    let ratio = null;
    if (!s) {
      flat += it.qty;
      for (let i = 0; i < grid.length; i++) totals[i] += it.p0 * it.qty;
    } else {
      const vals = sampleSeries(s, grid);
      const last = vals[vals.length - 1];
      const scale = last > 0 ? it.p0 / last : 0;
      for (let i = 0; i < grid.length; i++) totals[i] += (vals[i] ?? last) * scale * it.qty;
      const v0 = vals[0];
      // Carte apparue pendant la période : pas de variation significative
      if (v0 > 0 && s[0][0] <= start + 2) ratio = last / v0 - 1;
      if (source === 'tcg' && basis !== 'tcg') estimated += it.qty;
    }
    const before = ratio == null ? it.p0 : it.p0 / (1 + ratio);
    perCard.set(it.id, { ratio, abs: (it.p0 - before) * it.qty, value: it.p0 * it.qty, source });
  }
  const total = held.reduce((sum, it) => sum + it.p0 * it.qty, 0);
  const startValue = totals[0];
  return {
    total,
    start: grid[0],
    end,
    change: startValue > 0 ? { abs: total - startValue, ratio: total / startValue - 1 } : null,
    series: grid.map((d, i) => [d, Math.round(totals[i] * 100) / 100]),
    perCard,
    estimated,
    flat,
  };
}

/** Plus fortes hausses et baisses (en %), en ignorant les variations nulles. */
export function movers(perCard, n = 5) {
  const rows = [...perCard.entries()].filter(([, v]) => v.ratio != null && Math.abs(v.ratio) >= 0.001);
  const up = rows.filter(([, v]) => v.ratio > 0).sort((a, b) => b[1].ratio - a[1].ratio).slice(0, n);
  const down = rows.filter(([, v]) => v.ratio < 0).sort((a, b) => a[1].ratio - b[1].ratio).slice(0, n);
  return { up, down };
}
