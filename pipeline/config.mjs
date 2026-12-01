import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** TCGplayer (via tcgcsv.com) : catégorie One Piece Card Game. */
export const TCG_CATEGORY = 68;
/** Cardmarket : identifiant de jeu One Piece dans les fichiers publics. */
export const CM_GAME = 18;

export const TCGCSV = 'https://tcgcsv.com';
export const CM_PRODUCTS_URL = `https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_${CM_GAME}.json`;
export const CM_PRICES_URL = `https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_${CM_GAME}.json`;
export const FX_URLS = [
  'https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR',
  'https://api.frankfurter.app/latest?from=USD&to=EUR',
];
export const TCG_IMG = (id, size = 'in_1000x1000') => `https://tcgplayer-cdn.tcgplayer.com/product/${id}_${size}.jpg`;

/** tcgcsv demande un User-Agent identifiable de la forme Appli/X.Y.Z. */
export const USER_AGENT = 'OPTCGScan/1.0.0 (usage personnel)';

/** Dossier de données persistantes (checkout de la branche `data`). */
export const STORE = path.resolve(ROOT, process.env.STORE_DIR || 'store');
/** Données générées pour l'appli (non versionnées sur main). */
export const WEB_DATA = path.resolve(ROOT, process.env.WEB_DATA_DIR || 'web/public/data');
export const MODEL_DIR = path.resolve(ROOT, process.env.MODEL_DIR || 'web/public/model');
/** Cache local jetable (téléchargements bruts, images). */
export const CACHE = path.resolve(ROOT, process.env.CACHE_DIR || '.cache');

/** Au-delà de cet âge (jours), on ne garde qu'un instantané par semaine. */
export const DAILY_RETENTION_DAYS = 180;
/** Nombre de fichiers d'historique côté appli. */
export const HISTORY_SHARDS = 64;

/** Version de la méthode de calibration des seuils : l'incrémenter relance l'évaluation. */
export const CALIBRATION_VERSION = 3;

/** Version du prétraitement : à incrémenter si on change la façon de préparer les images. */
export const PREPROCESS_VERSION = 2;

export function loadModelConfig() {
  const override = process.env.MODEL_CONFIG;
  const file = override ? path.resolve(ROOT, override) : path.join(ROOT, 'pipeline/model-config.json');
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  return withKey(cfg);
}

/** Ajoute une clé dérivée de tout ce qui influence les vecteurs (invalide le cache si ça change). */
export function withKey(cfg) {
  const material = JSON.stringify([
    cfg.url, cfg.inputW, cfg.inputH, cfg.inset, cfg.pooling, cfg.mean, cfg.std, PREPROCESS_VERSION,
  ]);
  const key = createHash('sha1').update(material).digest('hex').slice(0, 10);
  return { ...cfg, key };
}
