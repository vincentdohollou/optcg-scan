import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normNum, parseCmName, parseTcgName, pickTcgPrice, isCardNumber } from '../lib/parse.mjs';
import { hungarian } from '../lib/hungarian.mjs';
import { encodeIndex, decodeIndex } from '../../shared/index-format.js';
import { l2normalize, poolOutputs, quantizeInt8, topK } from '../../shared/embed.js';
import { insetRect, pixelsToTensor } from '../../shared/preprocess.js';

test('parseTcgName : retire le numéro court et garde la variante', () => {
  assert.deepEqual(parseTcgName('Roronoa Zoro (001) (Parallel)'), { base: 'Roronoa Zoro', variant: 'Parallel' });
  assert.deepEqual(parseTcgName('Roronoa Zoro (025)'), { base: 'Roronoa Zoro', variant: '' });
  assert.deepEqual(parseTcgName('Monkey.D.Luffy (047) (Premium Card Collection -Live Action Edition-)'), {
    base: 'Monkey.D.Luffy',
    variant: 'Premium Card Collection -Live Action Edition-',
  });
  assert.deepEqual(parseTcgName('Nami (Championship 25-26 Regionals Season 1)'), {
    base: 'Nami',
    variant: 'Championship 25-26 Regionals Season 1',
  });
  assert.deepEqual(parseTcgName('Eustass"Captain"Kid (051) (Alternate Art) (Manga)'), {
    base: 'Eustass"Captain"Kid',
    variant: 'Alternate Art · Manga',
  });
});

test('parseTcgName : crochets, numéro après tiret, parenthèses collées au nom', () => {
  assert.deepEqual(parseTcgName('Monkey.D.Luffy (Super Pre-Release) [Participant]'), { base: 'Monkey.D.Luffy', variant: 'Super Pre-Release · Participant' });
  assert.deepEqual(parseTcgName('Monkey.D.Luffy - ST01-001 [Serial Number]'), { base: 'Monkey.D.Luffy', variant: 'Serial Number' });
  assert.deepEqual(parseTcgName('Mr.3(Galdino) - OP09-056'), { base: 'Mr.3(Galdino)', variant: '' });
  assert.deepEqual(parseTcgName('Monkey.D.Luffy (001) (Offline Regional 2024 Vol. 2) [Finalist]'), { base: 'Monkey.D.Luffy', variant: 'Offline Regional 2024 Vol. 2 · Finalist' });
});

test('parseCmName : extrait le numéro', () => {
  assert.deepEqual(parseCmName('Roronoa Zoro (OP01-001)'), { base: 'Roronoa Zoro', num: 'OP01-001' });
  assert.deepEqual(parseCmName('Monkey.D.Luffy (P-001)'), { base: 'Monkey.D.Luffy', num: 'P-001' });
  assert.deepEqual(parseCmName('Booster sans numéro'), { base: 'Booster sans numéro', num: null });
  assert.equal(normNum(' op01–120 '), 'OP01-120');
  assert.ok(isCardNumber('ST01-012'));
  assert.ok(isCardNumber('EB01-003'));
  assert.ok(isCardNumber('PRB01-001'));
  assert.ok(!isCardNumber('Parallel'));
});

test('pickTcgPrice : préfère Foil pour une parallèle', () => {
  const recs = [
    { subTypeName: 'Normal', marketPrice: 2 },
    { subTypeName: 'Foil', marketPrice: 900 },
  ];
  assert.equal(pickTcgPrice(recs, 'Luffy (Parallel)').marketPrice, 900);
  assert.equal(pickTcgPrice(recs, 'Luffy').marketPrice, 2);
  assert.equal(pickTcgPrice([{ subTypeName: 'Foil', marketPrice: null, lowPrice: 3 }], 'x').lowPrice, 3);
});

test('hungarian : affectation optimale rectangulaire', () => {
  assert.deepEqual(hungarian([[4, 1, 3], [2, 0, 5], [3, 2, 2]]), [1, 0, 2]);
  assert.deepEqual(hungarian([[1, 9], [9, 1], [5, 5]]), [0, 1, -1]);
  assert.deepEqual(hungarian([[1, 2, 0.5]]), [2]);
  assert.deepEqual(hungarian([]), []);
});

test('index binaire : aller-retour', () => {
  const dim = 5;
  const ids = Uint32Array.from([10, 20, 30]);
  const scales = Float32Array.from([0.1, 0.2, 0.3]);
  const vectors = Int8Array.from([1, 2, 3, 4, 5, -1, -2, -3, -4, -5, 127, 0, -127, 0, 1]);
  const bytes = encodeIndex({ ids, scales, vectors, dim });
  const back = decodeIndex(Buffer.from(bytes));
  assert.equal(back.count, 3);
  assert.equal(back.dim, dim);
  assert.deepEqual([...back.ids], [10, 20, 30]);
  assert.deepEqual([...back.vectors], [...vectors]);
  assert.ok(Math.abs(back.scales[2] - 0.3) < 1e-6);
});

test('quantification + topK retrouvent le bon vecteur', () => {
  const rnd = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  const r = rnd(42);
  const dim = 64;
  const n = 200;
  const raw = Array.from({ length: n }, () => l2normalize(Float32Array.from({ length: dim }, r)));
  const ids = Uint32Array.from({ length: n }, (_, i) => 1000 + i);
  const scales = new Float32Array(n);
  const vectors = new Int8Array(n * dim);
  raw.forEach((v, i) => {
    const { q, scale } = quantizeInt8(v);
    scales[i] = scale;
    vectors.set(q, i * dim);
  });
  const index = { count: n, dim, ids, scales, vectors };
  const noisy = l2normalize(raw[77].map((x) => x + r() * 0.05));
  const res = topK(noisy, index, 5);
  assert.equal(res[0].id, 1077);
  assert.ok(res[0].score > 0.9);
  assert.ok(res[0].score > res[1].score);
});

test('poolOutputs : cls, mean, cls+mean', () => {
  // T = 3 jetons, D = 2
  const data = Float32Array.from([1, 0, 0, 2, 0, 4]);
  const out = { last_hidden_state: { data, dims: [1, 3, 2] } };
  assert.deepEqual([...poolOutputs(out, 'cls')], [1, 0]);
  assert.deepEqual([...poolOutputs(out, 'mean')], [0, 1]);
  const cm = poolOutputs(out, 'cls+mean');
  assert.equal(cm.length, 4);
  assert.ok(Math.abs(cm[0] - Math.SQRT1_2) < 1e-6 && Math.abs(cm[3] - Math.SQRT1_2) < 1e-6);
  assert.deepEqual([...poolOutputs({ pooler_output: { data: Float32Array.from([3, 4]), dims: [1, 2] } }, 'pooler')].map((x) => +x.toFixed(3)), [0.6, 0.8]);
});

test('prétraitement : marge intérieure et normalisation', () => {
  assert.deepEqual(insetRect(0, 0, 100, 200, 0.1), { x: 10, y: 20, w: 80, h: 160 });
  const px = Uint8Array.from([255, 0, 128, 255]);
  const t = pixelsToTensor(px, 1, 1, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], 4);
  assert.ok(Math.abs(t[0] - 1) < 1e-6 && Math.abs(t[1] + 1) < 1e-6 && Math.abs(t[2] - 0.0039) < 1e-3);
});
