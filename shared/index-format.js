// Format binaire de l'index de reconnaissance (petit, rapide à charger, sans dépendance).
//
// Octets :
//   0   'OPIX' (magic)
//   4   u32 version (1)
//   8   u32 count
//   12  u32 dim
//   16  u32[count]       identifiants produit TCGplayer
//   ..  f32[count]       échelle de quantification de chaque vecteur
//   ..  i8[count * dim]  vecteurs quantifiés
// Tout est en little-endian. Les offsets restent alignés sur 4 octets.

const MAGIC = 0x5849504f; // 'OPIX' lu en little-endian

export function encodeIndex({ ids, scales, vectors, dim }) {
  const count = ids.length;
  if (scales.length !== count) throw new Error('scales.length != count');
  if (vectors.length !== count * dim) throw new Error('vectors.length != count * dim');
  const size = 16 + 4 * count + 4 * count + count * dim;
  const buf = new ArrayBuffer(size);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, count, true);
  dv.setUint32(12, dim, true);
  new Uint32Array(buf, 16, count).set(ids);
  new Float32Array(buf, 16 + 4 * count, count).set(scales);
  new Int8Array(buf, 16 + 8 * count, count * dim).set(vectors);
  return new Uint8Array(buf);
}

export function decodeIndex(input) {
  // Accepte ArrayBuffer, Uint8Array ou Buffer Node (on recopie si l'alignement ne convient pas).
  let buf;
  if (input instanceof ArrayBuffer) buf = input;
  else if (input.byteOffset % 4 === 0 && input.byteLength === input.buffer.byteLength) buf = input.buffer;
  else buf = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('Index invalide (magic)');
  const count = dv.getUint32(8, true);
  const dim = dv.getUint32(12, true);
  return {
    count,
    dim,
    ids: new Uint32Array(buf, 16, count),
    scales: new Float32Array(buf, 16 + 4 * count, count),
    vectors: new Int8Array(buf, 16 + 8 * count, count * dim),
  };
}

export function emptyIndex(dim) {
  return { count: 0, dim, ids: new Uint32Array(0), scales: new Float32Array(0), vectors: new Int8Array(0) };
}
