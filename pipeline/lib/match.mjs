// Rapprochement produits TCGplayer <-> produits Cardmarket.
//
// Le catalogue public Cardmarket donne le nom avec le numéro ("Roronoa Zoro (OP01-001)"),
// l'extension (idExpansion, sans nom) et la date d'ajout, mais pas la version (normale,
// parallèle, SP...). Les versions d'un même numéro ont le même nom. Depuis sept. 2023,
// chaque extension existe aussi en version japonaise, avec les mêmes noms.
//
// Méthode :
//  1. Chaque extension Cardmarket est rapprochée du groupe TCGplayer qui partage le plus
//     de numéros.
//  2. Les extensions "jumelles" (mêmes numéros) sont départagées Occident / Japon :
//     la japonaise a des dates d'ajout plus éloignées de la sortie occidentale et des prix
//     plus éloignés des prix US.
//  3. Pour chaque numéro, affectation optimale (algorithme hongrois) entre versions
//     TCGplayer et produits Cardmarket, avec un coût qui combine proximité des extensions,
//     ordre de création et cohérence des prix.
//  4. Des corrections manuelles (pipeline/overrides.json) passent avant tout.

import { hungarian } from './hungarian.mjs';

const DAY = 86_400_000;

function addTo(map, key, val) {
  let s = map.get(key);
  if (!s) map.set(key, (s = new Set()));
  s.add(val);
}

function jaccard(a, b) {
  if (!a || !b || a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function overlap(a, b) {
  if (!a || !b) return 0;
  let inter = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) inter++;
  return inter;
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function quantile(arr, q) {
  if (!arr.length) return null;
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

const logRatio = (eur, usd, fx) => Math.abs(Math.log(eur / (usd * fx)));

/**
 * @param {object} p
 * @param {{id:number,num:string,group:number,usd:number|null}[]} p.tcgCards
 * @param {{groupId:number,publishedOn:string}[]} p.tcgGroups
 * @param {{id:number,num:string|null,exp:number,added:number}[]} p.cmProducts  added en ms epoch
 * @param {(id:number)=>number|null} p.cmEur  prix de référence EUR d'un produit Cardmarket
 * @param {number} p.fx  1 USD en EUR
 * @param {object} [p.overrides]
 * @param {number} [p.cmOnlyMinProducts]  taille minimale d'une extension pour y chercher des
 *   versions propres à Cardmarket (les extensions principales en ont 150 à 200)
 */
export function matchCatalog({ tcgCards, tcgGroups, cmProducts, cmEur, fx, overrides = {}, cmOnlyMinProducts = 100 }) {
  const groupPub = new Map(tcgGroups.map((g) => [g.groupId, Date.parse(g.publishedOn) || null]));

  // --- Ensembles de numéros par groupe / extension
  const numsT = new Map();
  const tByNum = new Map();
  for (const t of tcgCards) {
    if (!t.num) continue;
    addTo(numsT, t.group, t.num);
    if (!tByNum.has(t.num)) tByNum.set(t.num, []);
    tByNum.get(t.num).push(t);
  }
  const numsC = new Map();
  const cByExp = new Map();
  for (const c of cmProducts) {
    if (!c.num) continue;
    addTo(numsC, c.exp, c.num);
    if (!cByExp.has(c.exp)) cByExp.set(c.exp, []);
    cByExp.get(c.exp).push(c);
  }

  // --- 1. Groupe TCGplayer le plus proche de chaque extension
  const exps = new Map();
  for (const [e, nums] of numsC) {
    // Groupe le plus proche au sens de Jaccard : départage un set principal et ses cartes
    // "Release Event" (mêmes numéros, mais 75 cartes seulement).
    let best = null;
    let bestOv = 0;
    let bestJ = 0;
    for (const [g, gn] of numsT) {
      const ov = overlap(nums, gn);
      if (!ov) continue;
      const jac = ov / (nums.size + gn.size - ov);
      if (jac > bestJ) {
        bestJ = jac;
        bestOv = ov;
        best = g;
      }
    }
    const prods = cByExp.get(e);
    const added = prods.map((c) => c.added).filter(Number.isFinite);
    const p10 = quantile(added, 0.1);
    const info = {
      exp: e,
      size: nums.size,
      products: prods.length,
      group: best,
      coverage: nums.size ? bestOv / nums.size : 0,
      firstAdded: p10 ? new Date(p10).toISOString().slice(0, 10) : null,
      dateGap: null,
      priceGap: null,
      twin: null,
      region: 'west',
      regionReason: 'défaut',
    };
    if (best != null && info.coverage >= 0.3) {
      const pub = groupPub.get(best);
      if (pub && p10) info.dateGap = Math.abs(p10 - pub) / DAY;
      // Écart de prix médian sur les cartes qui valent quelque chose
      const gaps = [];
      const tInGroup = new Map();
      for (const t of tcgCards) if (t.group === best && t.usd >= 1) {
        if (!tInGroup.has(t.num)) tInGroup.set(t.num, []);
        tInGroup.get(t.num).push(t);
      }
      const cNum = new Map();
      for (const c of prods) {
        const eur = cmEur(c.id);
        if (!(eur > 0)) continue;
        if (!cNum.has(c.num)) cNum.set(c.num, []);
        cNum.get(c.num).push(eur);
      }
      for (const [num, ts] of tInGroup) {
        const es = cNum.get(num);
        if (!es) continue;
        let m = Infinity;
        for (const t of ts) for (const eur of es) m = Math.min(m, logRatio(eur, t.usd, fx));
        gaps.push(m);
      }
      if (gaps.length >= 3) info.priceGap = median(gaps);
    }
    exps.set(e, info);
  }

  // --- 2. Extensions jumelles : Occident ou Japon ?
  const expIds = [...numsC.keys()];
  const bestTwin = new Map();
  for (const e of expIds) {
    const ne = numsC.get(e);
    if (ne.size < 5) continue;
    let best = null;
    let bestJ = 0;
    for (const f of expIds) {
      if (f === e) continue;
      const nf = numsC.get(f);
      if (nf.size < 5) continue;
      const j = jaccard(ne, nf);
      if (j > bestJ) {
        bestJ = j;
        best = f;
      }
    }
    if (best != null && bestJ >= 0.5) bestTwin.set(e, { twin: best, j: bestJ });
  }
  const decided = new Set();
  for (const [e, { twin }] of bestTwin) {
    if (decided.has(e)) continue;
    const back = bestTwin.get(twin);
    if (!back || back.twin !== e) continue; // jumeaux mutuels seulement
    decided.add(e);
    decided.add(twin);
    const a = exps.get(e);
    const b = exps.get(twin);
    a.twin = twin;
    b.twin = e;
    let voteA = 0; // > 0 : a est japonaise
    const reasons = [];
    if (a.dateGap != null && b.dateGap != null && Math.abs(a.dateGap - b.dateGap) > 20) {
      voteA += a.dateGap > b.dateGap ? 1 : -1;
      reasons.push('dates');
    }
    if (a.priceGap != null && b.priceGap != null && Math.abs(a.priceGap - b.priceGap) > 0.08) {
      voteA += (a.priceGap > b.priceGap ? 1 : -1) * 1.2;
      reasons.push('prix');
    }
    // Depuis les sorties mondiales simultanées (2026), les deux extensions sortent le même
    // jour : la version japonaise est en général créée après l'occidentale sur Cardmarket.
    const ta = Date.parse(a.firstAdded || '');
    const tb = Date.parse(b.firstAdded || '');
    if (!reasons.includes('dates') && Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) >= 3 * DAY) {
      voteA += ta > tb ? 0.5 : -0.5;
      reasons.push('ordre de création');
    }
    if (voteA !== 0) {
      const jp = voteA > 0 ? a : b;
      jp.region = 'jp';
      jp.regionReason = `jumelle de ${jp === a ? b.exp : a.exp} (${reasons.join(' + ')})`;
      const west = jp === a ? b : a;
      west.regionReason = `jumelle de ${jp.exp} (${reasons.join(' + ')})`;
    } else {
      a.regionReason = b.regionReason = 'jumelles indécidables';
    }
  }
  for (const [e, r] of Object.entries(overrides.expansions || {})) {
    const info = exps.get(Number(e));
    if (info) {
      info.region = r;
      info.regionReason = 'correction manuelle';
    }
  }

  // --- 3. Affectation par numéro
  const affCache = new Map();
  const aff = (g, e) => {
    const k = `${g}:${e}`;
    if (!affCache.has(k)) affCache.set(k, jaccard(numsT.get(g), numsC.get(e)));
    return affCache.get(k);
  };

  const cByNum = new Map();
  for (const c of cmProducts) {
    if (!c.num) continue;
    if (!cByNum.has(c.num)) cByNum.set(c.num, []);
    cByNum.get(c.num).push(c);
  }

  // Rang de version "V.n" tel qu'affiché par Cardmarket (ordre de création dans l'extension)
  const versionOf = new Map();
  for (const list of cByNum.values()) {
    const byExp = new Map();
    for (const c of list) {
      if (!byExp.has(c.exp)) byExp.set(c.exp, []);
      byExp.get(c.exp).push(c);
    }
    for (const arr of byExp.values()) {
      arr.sort((x, y) => x.id - y.id);
      arr.forEach((c, i) => versionOf.set(c.id, arr.length > 1 ? i + 1 : 0));
    }
  }

  const byTcg = new Map();
  const stats = { west: [0, 0, 0, 0], jp: [0, 0, 0, 0] }; // [aucun, faible, moyen, fort]

  for (const [num, tList] of tByNum) {
    const cAll = cByNum.get(num) || [];
    const rankT = new Map();
    {
      const byG = new Map();
      for (const t of tList) {
        if (!byG.has(t.group)) byG.set(t.group, []);
        byG.get(t.group).push(t);
      }
      for (const arr of byG.values()) arr.sort((x, y) => x.id - y.id).forEach((t, i) => rankT.set(t.id, i));
    }
    for (const region of ['west', 'jp']) {
      const cList = cAll.filter((c) => (exps.get(c.exp)?.region || 'west') === region);
      if (!cList.length) {
        for (const t of tList) stats[region][0]++;
        continue;
      }
      const rankC = new Map();
      {
        const byE = new Map();
        for (const c of cList) {
          if (!byE.has(c.exp)) byE.set(c.exp, []);
          byE.get(c.exp).push(c);
        }
        for (const arr of byE.values()) arr.sort((x, y) => x.id - y.id).forEach((c, i) => rankC.set(c.id, i));
      }
      const cost = tList.map((t) =>
        cList.map((c) => {
          const af = aff(t.group, c.exp);
          let k = 2 * (1 - Math.min(1, af / 0.5));
          const eur = cmEur(c.id);
          if (t.usd > 0 && eur > 0) k += (1.2 * Math.min(logRatio(eur, t.usd, fx), 2.5)) / 2.5;
          else if (eur > 0) k += 0.4;
          else k += 0.8; // produit sans aucun prix : on préfère un équivalent qui en a un
          if (af >= 0.2) k += (0.6 * Math.min(Math.abs(rankT.get(t.id) - rankC.get(c.id)), 2)) / 2;
          else k += 0.3;
          return k;
        }),
      );
      const assign = hungarian(cost);
      const used = new Set();
      const single = tList.length === 1 && cList.length === 1;
      assign.forEach((j, i) => {
        if (j < 0) return;
        const k = cost[i][j];
        if (k > (single ? 2.6 : 2.0)) return;
        const c = cList[j];
        used.add(j);
        const q = k <= 0.6 ? 3 : k <= 1.2 ? 2 : 1;
        setMatch(byTcg, tList[i].id, region, { id: c.id, q, v: versionOf.get(c.id) || 0, cost: +k.toFixed(3) });
      });
      // Versions TCGplayer restées seules : rattachement approximatif si très proche
      tList.forEach((t, i) => {
        if (byTcg.get(t.id)?.[region]) return;
        let bestJ = -1;
        let bestK = Infinity;
        cList.forEach((c, j) => {
          if (cost[i][j] < bestK) {
            bestK = cost[i][j];
            bestJ = j;
          }
        });
        if (bestJ >= 0 && bestK <= 1.0) {
          const c = cList[bestJ];
          setMatch(byTcg, t.id, region, { id: c.id, q: 1, v: versionOf.get(c.id) || 0, cost: +bestK.toFixed(3), shared: true });
        }
      });
      for (const t of tList) stats[region][byTcg.get(t.id)?.[region]?.q || 0]++;
    }
  }

  // --- 3 bis. Garde-fou sur les prix : un écart énorme entre € et $ trahit presque toujours
  // une mauvaise version (promos rares listées différemment sur les deux sites).
  //  - écart > x10 : on retire le rapprochement (l'appli affichera le prix TCGplayer converti)
  //  - écart > x4  : le rapprochement est marqué incertain (≈ dans l'appli)
  const usdById = new Map(tcgCards.map((t) => [t.id, t.usd]));
  for (const [tid, m] of byTcg) {
    for (const region of ['west', 'jp']) {
      const x = m[region];
      if (!x) continue;
      const usd = usdById.get(tid);
      const eur = cmEur(x.id);
      if (!(usd >= 5 && eur > 0)) continue;
      const r = Math.abs(Math.log(eur / (usd * fx)));
      if (region === 'west' && r > Math.log(10) && x.q <= 2) m[region] = null;
      else if (r > Math.log(4)) x.q = Math.min(x.q, 1);
    }
  }
  for (const region of ['west', 'jp']) {
    stats[region] = [0, 0, 0, 0];
    for (const t of tcgCards) if (t.num) stats[region][byTcg.get(t.id)?.[region]?.q || 0]++;
  }

  // --- 4. Corrections manuelles produit par produit
  for (const [tid, o] of Object.entries(overrides.products || {})) {
    const id = Number(tid);
    for (const region of ['west', 'jp']) {
      if (!(region in o)) continue;
      if (o[region] == null) setMatch(byTcg, id, region, null);
      else setMatch(byTcg, id, region, { id: Number(o[region]), q: 3, v: versionOf.get(Number(o[region])) || 0, manual: true });
    }
  }

  // --- 5. Versions que seul Cardmarket connaît
  // Depuis OP09, chaque extension principale contient une version vendue en Europe et absente de
  // TCGplayer (la Treasure Rare française, par exemple OP18-009). Repérage prudent : produit d'une
  // extension occidentale bien rapprochée et assez grande, numéro connu de TCGplayer, rattaché à
  // aucune version, avec un prix, et au plus 3 cas dans l'extension (au-delà, ce sont des doublons
  // de création ou des promos, pas des versions à part).
  const usedCm = new Set();
  for (const m of byTcg.values()) for (const region of ['west', 'jp']) if (m[region]) usedCm.add(m[region].id);
  const orphansByExp = new Map();
  for (const c of cmProducts) {
    const e = exps.get(c.exp);
    if (!c.num || !tByNum.has(c.num) || usedCm.has(c.id) || !e || e.group == null) continue;
    if (e.region !== 'west' || e.coverage < 0.9 || e.products < cmOnlyMinProducts) continue;
    if (!orphansByExp.has(c.exp)) orphansByExp.set(c.exp, []);
    orphansByExp.get(c.exp).push(c);
  }
  const cmOnly = [];
  for (const [exp, list] of orphansByExp) {
    if (list.length > 3) continue;
    for (const c of list) {
      if (!(cmEur(c.id) > 0)) continue;
      cmOnly.push({ id: c.id, num: c.num, exp, group: exps.get(exp).group, v: versionOf.get(c.id) || 0 });
    }
  }
  cmOnly.sort((a, b) => a.id - b.id);

  return { byTcg, expansions: [...exps.values()], stats, cmOnly };
}

function setMatch(map, tid, region, val) {
  const cur = map.get(tid) || { west: null, jp: null };
  cur[region] = val;
  map.set(tid, cur);
}
