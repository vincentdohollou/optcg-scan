// État persistant dans le navigateur : réglages et lots.

const K = { settings: 'opscan.settings.v1', lot: 'opscan.lot.v1', archive: 'opscan.archive.v1' };

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key, v) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // stockage plein ou désactivé : on continue en mémoire
  }
}

// ------------------------------------------------------------ Réglages
const DEFAULTS = {
  basis: 'trend',
  vibrate: true,
  sound: true,
  debug: false,
  showOffset: 0, // ajustement des seuils (+ = plus strict)
};
export const settings = { ...DEFAULTS, ...load(K.settings, {}) };
const settingsListeners = new Set();
export function setSetting(k, v) {
  settings[k] = v;
  save(K.settings, settings);
  for (const fn of settingsListeners) fn(k, v);
}
export const onSettings = (fn) => settingsListeners.add(fn);

// ------------------------------------------------------------ Lot
const uid = () => Math.random().toString(36).slice(2, 10);
const newLot = () => ({ id: uid(), createdAt: new Date().toISOString(), items: [] });

export const lot = load(K.lot, null) || newLot();
const lotListeners = new Set();
const changed = () => {
  save(K.lot, lot);
  for (const fn of lotListeners) fn(lot);
};
export const onLot = (fn) => lotListeners.add(fn);

/**
 * Ajoute un exemplaire d'une carte au lot. Si la carte y est déjà, sa quantité augmente
 * (une ligne par carte). Retourne la clé de la ligne, pour pouvoir annuler.
 */
export function addToLot(cardId, src = 'manual') {
  const existing = lot.items.find((x) => x.id === cardId);
  if (existing) {
    existing.qty += 1;
    existing.at = Date.now();
    changed();
    return existing.key;
  }
  const key = uid();
  lot.items.push({ key, id: cardId, qty: 1, src, at: Date.now() });
  changed();
  return key;
}
/** Annule un ajout : retire un exemplaire (et la ligne s'il n'en reste plus). */
export function undoAdd(key) {
  const it = lot.items.find((x) => x.key === key);
  if (it) setQty(key, it.qty - 1);
}
export function removeFromLot(key) {
  const i = lot.items.findIndex((x) => x.key === key);
  if (i >= 0) lot.items.splice(i, 1);
  changed();
}
export function setQty(key, qty) {
  const it = lot.items.find((x) => x.key === key);
  if (!it) return;
  if (qty <= 0) return removeFromLot(key);
  it.qty = qty;
  changed();
}
export function replaceInLot(key, cardId) {
  const it = lot.items.find((x) => x.key === key);
  if (!it) return false;
  it.id = cardId;
  changed();
  return true;
}
export function lotCount() {
  return lot.items.reduce((s, x) => s + x.qty, 0);
}

export const archive = load(K.archive, []);
/** Archive le lot en cours (avec ses totaux du moment) et en démarre un nouveau. */
export function archiveLot(totals) {
  if (lot.items.length) {
    archive.unshift({ ...JSON.parse(JSON.stringify(lot)), closedAt: new Date().toISOString(), totals });
    archive.splice(30);
    save(K.archive, archive);
  }
  Object.assign(lot, newLot());
  changed();
}
export function restoreLot(id) {
  const i = archive.findIndex((a) => a.id === id);
  if (i < 0) return;
  const [a] = archive.splice(i, 1);
  if (lot.items.length) archive.unshift({ ...JSON.parse(JSON.stringify(lot)), closedAt: new Date().toISOString() });
  Object.assign(lot, { id: a.id, createdAt: a.createdAt, items: a.items });
  save(K.archive, archive);
  changed();
}
export function deleteArchived(id) {
  const i = archive.findIndex((a) => a.id === id);
  if (i >= 0) archive.splice(i, 1);
  save(K.archive, archive);
}
