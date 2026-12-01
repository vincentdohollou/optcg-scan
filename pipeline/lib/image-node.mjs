// Préparation des images côté Node (sharp). Doit rester cohérent avec web/src/camera.js.
import sharp from 'sharp';
import { CARD_ASPECT, insetRect, pixelsToTensor } from '../../shared/preprocess.js';

sharp.cache(false);

/** Décode une image (jpeg/png/webp...) en RGB brut. */
export async function decode(buf) {
  const { data, info } = await sharp(buf, { failOn: 'none' })
    .rotate()
    .flatten({ background: '#ffffff' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

export function fromRaw(raw) {
  return sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: raw.channels } });
}

/**
 * Image de référence d'une carte (scan TCGplayer) -> pixels d'entrée du modèle.
 * Retire d'éventuelles marges blanches, puis applique la même découpe intérieure que la caméra.
 */
export async function cardImageToPixels(buf, cfg) {
  let raw = await decode(buf);
  try {
    const t = await fromRaw(raw).trim({ threshold: 28 }).raw().toBuffer({ resolveWithObject: true });
    const ar = t.info.width / t.info.height;
    if (Math.abs(ar - CARD_ASPECT) < 0.06 && t.info.width >= raw.width * 0.6) {
      raw = { data: t.data, width: t.info.width, height: t.info.height, channels: t.info.channels };
    }
  } catch {
    // trim impossible (image uniforme...) : on garde l'image entière
  }
  return regionToPixels(raw, { x: 0, y: 0, w: raw.width, h: raw.height }, cfg);
}

export async function cardImageToTensor(buf, cfg) {
  const px = await cardImageToPixels(buf, cfg);
  return pixelsToTensor(px.data, px.width, px.height, cfg.mean, cfg.std, px.channels);
}

/**
 * Découpe d'une région (rectangle du cadre de visée) dans une image brute,
 * avec la marge intérieure de la config, redimensionnée à la taille d'entrée du modèle.
 */
export async function regionToPixels(raw, rect, cfg) {
  const r = insetRect(rect.x, rect.y, rect.w, rect.h, cfg.inset);
  const left = Math.max(0, Math.round(r.x));
  const top = Math.max(0, Math.round(r.y));
  const width = Math.max(1, Math.min(raw.width - left, Math.round(r.w)));
  const height = Math.max(1, Math.min(raw.height - top, Math.round(r.h)));
  const { data, info } = await fromRaw(raw)
    .extract({ left, top, width, height })
    .resize(cfg.inputW, cfg.inputH, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}
