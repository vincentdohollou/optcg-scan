import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCatalog } from '../lib/match.mjs';

// Scénario inspiré des vraies données (OP01, Zoro leader normal et parallèle) :
// une extension occidentale et sa jumelle japonaise, plus une extension promo.
function scenario() {
  const day = (s) => Date.parse(`${s}T12:00:00Z`);
  const tcgGroups = [
    { groupId: 3188, publishedOn: '2022-12-02T00:00:00' },
    { groupId: 17675, publishedOn: '2022-09-30T00:00:00' },
  ];
  const tcgCards = [];
  const cmProducts = [];
  const eur = new Map();
  let tid = 450000;
  let cid = 690000;
  // 20 numéros OP01 : version normale + parallèle pour les 5 premiers
  for (let n = 1; n <= 20; n++) {
    const num = `OP01-${String(n).padStart(3, '0')}`;
    const base = 0.5 + n * 0.3;
    const variants = n <= 5 ? [base, base * 150] : [base];
    for (const usd of variants) {
      tcgCards.push({ id: tid++, num, group: 3188, usd });
    }
    // Occident : ajoutés à la sortie, prix proches des prix US convertis
    for (const usd of variants) {
      const id = cid++;
      cmProducts.push({ id, num, exp: 5229, added: day('2022-12-28') });
      eur.set(id, usd * 0.92 * 1.05);
    }
  }
  // Japon : même numéros, créés en sept. 2023, prix nettement plus bas
  for (let n = 1; n <= 20; n++) {
    const num = `OP01-${String(n).padStart(3, '0')}`;
    const base = 0.5 + n * 0.3;
    const variants = n <= 5 ? [base, base * 150] : [base];
    for (const usd of variants) {
      const id = cid++;
      cmProducts.push({ id, num, exp: 6001, added: day('2023-09-20') });
      eur.set(id, usd * 0.92 * 0.35);
    }
  }
  // Promo
  tcgCards.push({ id: tid++, num: 'P-001', group: 17675, usd: 12 });
  cmProducts.push({ id: cid++, num: 'P-001', exp: 5230, added: day('2022-12-28') });
  eur.set(cid - 1, 10);
  return { tcgCards, tcgGroups, cmProducts, cmEur: (id) => eur.get(id) ?? null, fx: 0.92 };
}

test('extensions jumelles : la japonaise est détectée', () => {
  const s = scenario();
  const { expansions } = matchCatalog(s);
  const byId = Object.fromEntries(expansions.map((e) => [e.exp, e]));
  assert.equal(byId[5229].region, 'west');
  assert.equal(byId[6001].region, 'jp');
  assert.equal(byId[5229].group, 3188);
});

test('versions normale / parallèle correctement rapprochées', () => {
  const s = scenario();
  const { byTcg } = matchCatalog(s);
  const t = s.tcgCards;
  // OP01-001 normale -> premier produit Occident, parallèle -> second
  const normal = t.find((c) => c.num === 'OP01-001' && c.usd < 5);
  const parallel = t.find((c) => c.num === 'OP01-001' && c.usd > 5);
  const wN = byTcg.get(normal.id).west;
  const wP = byTcg.get(parallel.id).west;
  assert.ok(wN && wP);
  assert.ok(s.cmEur(wN.id) < 5, 'normale -> produit bon marché');
  assert.ok(s.cmEur(wP.id) > 50, 'parallèle -> produit cher');
  assert.equal(wP.v, 2);
  assert.ok(wN.q >= 2 && wP.q >= 2);
  // Japon aussi
  const jP = byTcg.get(parallel.id).jp;
  assert.ok(jP && s.cmEur(jP.id) > 20 && s.cmEur(jP.id) < s.cmEur(wP.id));
});

test('aucune carte occidentale ne reçoit un produit japonais', () => {
  const s = scenario();
  const { byTcg } = matchCatalog(s);
  const jpIds = new Set(s.cmProducts.filter((c) => c.exp === 6001).map((c) => c.id));
  for (const [, m] of byTcg) if (m.west) assert.ok(!jpIds.has(m.west.id));
});

test('corrections manuelles prioritaires', () => {
  const s = scenario();
  const target = s.tcgCards[0].id;
  const { byTcg, expansions } = matchCatalog({
    ...s,
    overrides: { products: { [target]: { west: 123456 } }, expansions: { 5230: 'jp' } },
  });
  assert.equal(byTcg.get(target).west.id, 123456);
  assert.equal(expansions.find((e) => e.exp === 5230).region, 'jp');
});

test('garde-fou : un écart de prix énorme retire ou signale le rapprochement', () => {
  const day = Date.parse('2024-01-01T00:00:00Z');
  const tcgGroups = [{ groupId: 1, publishedOn: '2024-01-01T00:00:00' }];
  const tcgCards = [
    { id: 1, num: 'P-100', group: 1, usd: 1000 }, // promo rare
    { id: 2, num: 'P-101', group: 1, usd: 100 },
  ];
  const cmProducts = [
    { id: 10, num: 'P-100', exp: 9, added: day }, // produit à 5 € : sûrement une autre version
    { id: 11, num: 'P-101', exp: 9, added: day }, // produit à 20 € : écart x5, incertain
  ];
  const eur = { 10: 5, 11: 20 };
  const { byTcg } = matchCatalog({ tcgCards, tcgGroups, cmProducts, cmEur: (id) => eur[id], fx: 1 });
  assert.equal(byTcg.get(1).west, null);
  assert.equal(byTcg.get(2).west.q, 1);
});

test('version vue seulement sur Cardmarket (Treasure Rare française) repérée', () => {
  const s = scenario();
  // Un produit de plus pour OP01-007 dans l'extension occidentale, cher, inconnu de TCGplayer
  const tr = { id: 799001, num: 'OP01-007', exp: 5229, added: Date.parse('2023-01-20T12:00:00Z') };
  s.cmProducts.push(tr);
  const eur = s.cmEur;
  s.cmEur = (id) => (id === tr.id ? 85 : eur(id));
  const { byTcg, cmOnly } = matchCatalog({ ...s, cmOnlyMinProducts: 10 });
  assert.deepEqual(cmOnly.map((c) => c.id), [tr.id]);
  assert.equal(cmOnly[0].group, 3188);
  assert.equal(cmOnly[0].v, 2, 'V.2 : créé après la version normale');
  // La version TCGplayer garde son produit Cardmarket habituel
  const t = s.tcgCards.find((c) => c.num === 'OP01-007');
  assert.notEqual(byTcg.get(t.id).west.id, tr.id);
  // Extension trop petite pour le seuil par défaut : rien
  assert.equal(matchCatalog(s).cmOnly.length, 0);
});

test('pas de version propre à Cardmarket parmi des doublons, ni sans prix, ni au Japon', () => {
  const s = scenario();
  const added = Date.parse('2023-01-20T12:00:00Z');
  // 4 produits orphelins dans la même extension : doublons de création, pas des versions
  for (let k = 0; k < 4; k++) s.cmProducts.push({ id: 799100 + k, num: `OP01-01${k}`, exp: 5229, added });
  // Orphelin sans aucun prix dans une autre extension occidentale... et un orphelin japonais
  s.cmProducts.push({ id: 799200, num: 'OP01-002', exp: 6001, added });
  const eur = s.cmEur;
  s.cmEur = (id) => (id >= 799100 && id < 799200 ? 40 : id === 799200 ? 30 : eur(id));
  assert.equal(matchCatalog({ ...s, cmOnlyMinProducts: 10 }).cmOnly.length, 0);
});
