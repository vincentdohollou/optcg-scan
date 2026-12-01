// Prétraitement partagé entre le pipeline (Node) et l'appli (navigateur).
// Fonctions pures, sans DOM ni dépendance : la même logique doit produire
// les mêmes tenseurs des deux côtés, sinon la reconnaissance se dégrade.

/** Format d'une carte One Piece : 63 x 88 mm (largeur / hauteur). */
export const CARD_ASPECT = 63 / 88;

/**
 * Rectangle intérieur après retrait d'une marge `inset` (fraction) sur chaque bord.
 * On retire quelques % du bord de la carte des deux côtés (galerie et caméra) :
 * coins arrondis, fond qui dépasse, bords mal cadrés pèsent alors beaucoup moins.
 */
export function insetRect(x, y, w, h, inset) {
  const dx = w * inset;
  const dy = h * inset;
  return { x: x + dx, y: y + dy, w: w - 2 * dx, h: h - 2 * dy };
}

/**
 * Pixels RGBA (ou RGB si channels = 3) de taille w x h -> Float32Array CHW normalisé.
 * mean / std sont exprimés sur l'échelle 0..1 (convention ImageNet).
 */
export function pixelsToTensor(pixels, w, h, mean, std, channels = 4) {
  const n = w * h;
  const out = new Float32Array(3 * n);
  const s0 = 1 / (255 * std[0]);
  const s1 = 1 / (255 * std[1]);
  const s2 = 1 / (255 * std[2]);
  const b0 = mean[0] / std[0];
  const b1 = mean[1] / std[1];
  const b2 = mean[2] / std[2];
  for (let i = 0, p = 0; i < n; i++, p += channels) {
    out[i] = pixels[p] * s0 - b0;
    out[n + i] = pixels[p + 1] * s1 - b1;
    out[2 * n + i] = pixels[p + 2] * s2 - b2;
  }
  return out;
}
