import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanShape, computePortfolio, movers, pickShape, sampleSeries } from '../../web/src/portfolio.js';

test('sampleSeries : valeur connue à chaque jour, prolongée à plat', () => {
  const s = [[10, 1], [12, 2], [15, 3]];
  assert.deepEqual(sampleSeries(s, [8, 10, 11, 12, 14, 15, 20]), [1, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual(sampleSeries(null, [1, 2]), [null, null]);
});

test('pickShape : Cardmarket si son historique couvre la période, sinon TCGplayer', () => {
  const h = { e: [[100, 5], [101, 6]], u: [[50, 4], [101, 7]] };
  assert.equal(pickShape(h, { basis: 'trend', hasCm: true, start: 100 }).source, 'cm');
  assert.equal(pickShape(h, { basis: 'trend', hasCm: true, start: 70 }).source, 'tcg');
  assert.equal(pickShape(h, { basis: 'tcg', hasCm: true, start: 100 }).source, 'tcg');
  assert.equal(pickShape({}, { basis: 'trend', hasCm: true, start: 100 }).source, null);
});

test('portefeuille : la courbe finit sur la valeur totale et la variation est cohérente', () => {
  // Carte A : 10 € aujourd'hui, son prix a doublé sur la période (courbe TCGplayer en $)
  // Carte B : 5 € aujourd'hui, prix stable ; 2 exemplaires
  const hist = {
    1: { u: [[100, 4], [130, 8]] },
    2: { u: [[100, 3], [130, 3]] },
  };
  const p = computePortfolio([{ id: 1, qty: 1 }, { id: 2, qty: 2 }], {
    price: (id) => ({ 1: 10, 2: 5 })[id],
    history: (id) => hist[id],
    hasCm: () => true,
    basis: 'trend',
    days: 30,
    today: 131,
  });
  assert.equal(p.total, 20);
  assert.equal(p.series.at(-1)[1], 20);
  assert.equal(p.series[0][1], 15); // A valait 5 € (moitié), B 2 x 5 €
  assert.ok(Math.abs(p.change.ratio - 1 / 3) < 1e-9);
  assert.ok(Math.abs(p.change.abs - 5) < 1e-9);
  assert.ok(Math.abs(p.perCard.get(1).ratio - 1) < 1e-9);
  assert.equal(p.perCard.get(2).ratio, 0);
  assert.equal(p.estimated, 3); // base Cardmarket mais courbe TCGplayer
  const m = movers(p.perCard);
  assert.deepEqual(m.up.map(([id]) => id), [1]);
  assert.deepEqual(m.down, []);
});

test('portefeuille : carte sans prix ignorée, carte sans historique comptée à plat', () => {
  const p = computePortfolio([{ id: 1, qty: 1 }, { id: 2, qty: 1 }, { id: 3, qty: 4 }], {
    price: (id) => ({ 1: 10, 2: null, 3: 1 })[id],
    history: (id) => (id === 1 ? { u: [[0, 1], [10, 2]] } : {}),
    hasCm: () => false,
    basis: 'trend',
    days: 10,
    today: 10,
  });
  assert.equal(p.total, 14);
  assert.equal(p.flat, 4);
  assert.equal(p.perCard.has(2), false);
  assert.equal(p.perCard.get(3).ratio, null);
  assert.equal(p.series.at(-1)[1], 14);
});

test('rupture de données (produit reclassé) : seule la partie récente compte', () => {
  // Cas réel : une version passe de 1 700 $ à 54 $ d'un coup chez TCGplayer
  const s = [[1, 1600], [8, 1700], [15, 54.56], [22, 54.56], [29, 56]];
  assert.deepEqual(cleanShape(s), [[15, 54.56], [22, 54.56], [29, 56]]);
  assert.deepEqual(cleanShape([[1, 10], [2, 30], [3, 40]]), [[1, 10], [2, 30], [3, 40]]); // x3 : vrai mouvement
  const p = computePortfolio([{ id: 1, qty: 1 }], {
    price: () => 56, history: () => ({ u: s }), hasCm: () => true, basis: 'trend', days: 28, today: 29,
  });
  assert.equal(p.perCard.get(1).ratio, null); // variation inconnue sur la période, pas -97 %
  assert.equal(p.series[0][1], 56 * 54.56 / 56);
});
