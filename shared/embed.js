// Calcul et recherche d'embeddings, partagé pipeline / appli.

export function l2normalize(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const inv = s > 0 ? 1 / Math.sqrt(s) : 0;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * inv;
  return out;
}

/**
 * Transforme les sorties brutes du modèle en un vecteur normalisé.
 * outputs : { nom: { data: Float32Array, dims: number[] } }
 * pooling :
 *  - "cls"       jeton CLS de last_hidden_state
 *  - "mean"      moyenne des jetons de patch
 *  - "cls+mean"  concaténation des deux (chacun normalisé), puis normalisation
 *  - "pooler"    sortie 2D telle quelle (pooler_output ou première sortie 2D)
 */
export function poolOutputs(outputs, pooling) {
  const list = Object.entries(outputs);
  if (pooling === 'pooler') {
    const o = outputs.pooler_output || list.map(([, v]) => v).find((v) => v.dims.length === 2);
    if (!o) throw new Error('Aucune sortie 2D pour pooling "pooler"');
    return l2normalize(o.data);
  }
  const h = outputs.last_hidden_state || list.map(([, v]) => v).find((v) => v.dims.length === 3);
  if (!h) throw new Error('Aucune sortie 3D (last_hidden_state) dans le modèle');
  const [, T, D] = h.dims;
  const data = h.data;
  const cls = data.subarray(0, D);
  const mean = new Float32Array(D);
  if (pooling !== 'cls') {
    for (let t = 1; t < T; t++) {
      const off = t * D;
      for (let d = 0; d < D; d++) mean[d] += data[off + d];
    }
    const inv = 1 / Math.max(1, T - 1);
    for (let d = 0; d < D; d++) mean[d] *= inv;
  }
  if (pooling === 'cls') return l2normalize(cls);
  if (pooling === 'mean') return l2normalize(mean);
  if (pooling === 'cls+mean') {
    const a = l2normalize(cls);
    const b = l2normalize(mean);
    const c = new Float32Array(2 * D);
    c.set(a, 0);
    c.set(b, D);
    return l2normalize(c);
  }
  throw new Error(`pooling inconnu: ${pooling}`);
}

/** Quantification int8 symétrique par vecteur. */
export function quantizeInt8(v) {
  let max = 0;
  for (let i = 0; i < v.length; i++) max = Math.max(max, Math.abs(v[i]));
  const scale = max > 0 ? max / 127 : 1;
  const q = new Int8Array(v.length);
  const inv = 1 / scale;
  for (let i = 0; i < v.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * inv)));
  return { q, scale };
}

/**
 * Les k plus proches voisins (similarité cosinus) d'un vecteur requête normalisé
 * dans un index int8 { count, dim, ids, scales, vectors }.
 * `filter` optionnel : (rang) => booléen pour restreindre la recherche.
 */
export function topK(query, index, k = 10, filter = null) {
  const { count, dim, ids, scales, vectors } = index;
  const best = []; // trié décroissant, taille <= k
  let minScore = -Infinity;
  for (let i = 0; i < count; i++) {
    if (filter && !filter(i)) continue;
    const off = i * dim;
    let s = 0;
    for (let d = 0; d < dim; d++) s += vectors[off + d] * query[d];
    s *= scales[i];
    if (best.length < k || s > minScore) {
      let pos = best.length;
      while (pos > 0 && best[pos - 1].score < s) pos--;
      best.splice(pos, 0, { rank: i, id: ids[i], score: s });
      if (best.length > k) best.pop();
      minScore = best[best.length - 1].score;
    }
  }
  return best;
}
