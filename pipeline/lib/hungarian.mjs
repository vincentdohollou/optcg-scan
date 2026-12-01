// Affectation de coût minimal (algorithme hongrois, O(n^3)) pour une matrice rectangulaire.
// Retourne assign[i] = j (ou -1) pour chaque ligne i.

export function hungarian(cost) {
  const nRows = cost.length;
  if (nRows === 0) return [];
  const nCols = cost[0].length;
  if (nCols === 0) return new Array(nRows).fill(-1);
  const n = Math.max(nRows, nCols);
  let big = 0;
  for (const row of cost) for (const v of row) if (Number.isFinite(v)) big = Math.max(big, v);
  big = big * 10 + 1;
  // Matrice carrée complétée (indices 1..n, convention de l'algorithme e-maxx).
  const a = Array.from({ length: n + 1 }, () => new Float64Array(n + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= n; j++) {
      const v = i <= nRows && j <= nCols ? cost[i - 1][j - 1] : big;
      a[i][j] = Number.isFinite(v) ? v : big;
    }
  }
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(Infinity);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = a[i0][j] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const assign = new Array(nRows).fill(-1);
  for (let j = 1; j <= n; j++) {
    const i = p[j];
    if (i >= 1 && i <= nRows && j <= nCols && Number.isFinite(cost[i - 1][j - 1])) assign[i - 1] = j - 1;
  }
  return assign;
}
