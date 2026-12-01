// Sauvegarde / restauration de la collection (web/src/store.js), avec un localStorage simulé.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const store = await import('../../web/src/store.js');

test('aller-retour : exportData puis parseBackup', () => {
  store.addToCollection(111, 2);
  store.addToCollection(222, 1);
  const b = store.parseBackup(JSON.stringify(store.exportData()));
  assert.deepEqual(b.collection.map((x) => [x.id, x.qty]).sort(), [[111, 2], [222, 1]]);
});

test('fichiers refusés avec un message clair', () => {
  assert.throws(() => store.parseBackup('pas du json'), /format illisible/);
  assert.throws(() => store.parseBackup('{"app":"autre"}'), /pas une sauvegarde OP Scan/);
  assert.throws(() => store.parseBackup('{"app":"op-scan","version":99}'), /version plus récente/);
});

test('contenu nettoyé : identifiants invalides ignorés, doublons fusionnés, quantités bornées', () => {
  const b = store.parseBackup(JSON.stringify({
    app: 'op-scan',
    version: 1,
    collection: [{ id: 5, qty: 2 }, { id: 5, qty: 3 }, { id: -1, qty: 1 }, { id: 'x', qty: 1 }, { id: 6, qty: 0 }, { id: 7, qty: 1e9 }, null],
  }));
  assert.deepEqual(b.collection.map((x) => [x.id, x.qty]), [[5, 5], [7, 9999]]);
  assert.deepEqual(b.lot, []);
});

test('restauration : remplacer ou ajouter', () => {
  store.clearCollection();
  store.addToCollection(1, 1);
  const file = store.parseBackup(JSON.stringify({ app: 'op-scan', version: 1, collection: [{ id: 1, qty: 2 }, { id: 2, qty: 1 }] }));
  store.applyBackup(file, 'merge');
  assert.deepEqual(store.collection.items.map((x) => [x.id, x.qty]).sort(), [[1, 3], [2, 1]]);
  store.applyBackup(file, 'replace');
  assert.deepEqual(store.collection.items.map((x) => [x.id, x.qty]).sort(), [[1, 2], [2, 1]]);
  assert.equal(store.collectionCount(), 3);
});
