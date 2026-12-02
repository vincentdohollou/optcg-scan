// État persistant dans le navigateur : réglages, lots et collection.
// Tout reste sur l'appareil (stockage du navigateur). La sauvegarde dans un fichier sert à
// le retrouver après un effacement du navigateur ou à le transférer sur un autre appareil.

const K = {
  settings: 'opscan.settings.v1',
  lot: 'opscan.lot.v1',
  archive: 'opscan.archive.v1',
  collection: 'opscan.collection.v1',
};

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
// Échec d'enregistrement (stockage plein, navigation privée, stockage désactivé) : l'appli
// continue en mémoire, mais prévient une fois, sinon tout serait perdu en silence.
const storageErrorListeners = new Set();
let storageFailed = false;
export const onStorageError = (fn) => storageErrorListeners.add(fn);
function storageError(e) {
  if (storageFailed) return;
  storageFailed = true;
  for (const fn of storageErrorListeners) fn(e);
}
function save(key, v) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch (e) {
    storageError(e);
  }
}
/** Le stockage de l'appareil fonctionne-t-il ? (vérifié au lancement) */
export function checkStorage() {
  try {
    localStorage.setItem('opscan.test', '1');
    localStorage.removeItem('opscan.test');
    return true;
  } catch (e) {
    storageError(e);
    return false;
  }
}

/** Nombre de lots archivés gardés (les plus anciens sont supprimés au-delà). */
export const MAX_ARCHIVE = 100;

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
    archive.splice(MAX_ARCHIVE);
    save(K.archive, archive);
  }
  Object.assign(lot, newLot());
  changed();
}
/** Rouvre un lot archivé ; le lot en cours est archivé avec ses totaux (`totals`). */
export function restoreLot(id, totals) {
  const i = archive.findIndex((a) => a.id === id);
  if (i < 0) return;
  const [a] = archive.splice(i, 1);
  if (lot.items.length) archive.unshift({ ...JSON.parse(JSON.stringify(lot)), closedAt: new Date().toISOString(), totals });
  Object.assign(lot, { id: a.id, createdAt: a.createdAt, items: a.items });
  save(K.archive, archive);
  changed();
}
export function deleteArchived(id) {
  const i = archive.findIndex((a) => a.id === id);
  if (i >= 0) archive.splice(i, 1);
  save(K.archive, archive);
}

// ------------------------------------------------------------ Collection
// Les cartes possédées : une ligne par carte (identifiant TCGplayer) avec sa quantité.
export const collection = { items: [], updatedAt: null, lastBackupAt: null, ...load(K.collection, {}) };
const collectionListeners = new Set();
export const onCollection = (fn) => collectionListeners.add(fn);
function collectionChanged() {
  collection.updatedAt = new Date().toISOString();
  save(K.collection, collection);
  for (const fn of collectionListeners) fn(collection);
  requestPersistence();
}

export const ownedQty = (cardId) => collection.items.find((x) => x.id === cardId)?.qty || 0;
export const collectionCount = () => collection.items.reduce((s, x) => s + x.qty, 0);

export function addToCollection(cardId, qty = 1) {
  const it = collection.items.find((x) => x.id === cardId);
  if (it) {
    it.qty += qty;
    it.at = Date.now();
  } else collection.items.push({ id: cardId, qty, at: Date.now() });
  collectionChanged();
}
export function setCollectionQty(cardId, qty) {
  const i = collection.items.findIndex((x) => x.id === cardId);
  if (i < 0) return;
  if (qty <= 0) collection.items.splice(i, 1);
  else collection.items[i].qty = qty;
  collectionChanged();
}
/** Range tout le lot en cours dans la collection, puis l'archive. Retourne le nombre de cartes rangées. */
export function moveLotToCollection(totals) {
  const n = lot.items.reduce((s, x) => s + x.qty, 0);
  for (const it of lot.items) {
    const c = collection.items.find((x) => x.id === it.id);
    if (c) {
      c.qty += it.qty;
      c.at = Date.now();
    } else collection.items.push({ id: it.id, qty: it.qty, at: Date.now() });
  }
  collectionChanged();
  archiveLot(totals);
  return n;
}
export function clearCollection() {
  collection.items = [];
  collectionChanged();
}

// ------------------------------------------------------------ Mode de scan et session
// Deux modes : « lot » (estimer des cartes, le total s'additionne) et « coll » (ranger dans
// ma collection). Le mode tient le temps de la session du navigateur : à chaque nouveau
// lancement l'appli repart en mode Prix, le moins risqué (un ajout au lot ne touche pas la collection).
const SK = { mode: 'opscan.mode', session: 'opscan.session' };
function sload(key, fallback) {
  try {
    return JSON.parse(sessionStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function ssave(key, v) {
  try {
    sessionStorage.setItem(key, JSON.stringify(v));
  } catch {
    // stockage indisponible : on continue en mémoire
  }
}

export const MODES = ['lot', 'coll'];
let mode = MODES.includes(sload(SK.mode, 'lot')) ? sload(SK.mode, 'lot') : 'lot';
const modeListeners = new Set();
export const getMode = () => mode;
export const onMode = (fn) => modeListeners.add(fn);
export function setMode(m) {
  if (!MODES.includes(m) || m === mode) return;
  const prev = mode;
  mode = m;
  ssave(SK.mode, m);
  for (const fn of modeListeners) fn(m, prev);
}

/**
 * Session de scan : les cartes ajoutées à la collection depuis l'ouverture de l'appli,
 * pour voir ce qu'on vient de ranger et corriger une erreur.
 */
export const session = sload(SK.session, null) || { startedAt: new Date().toISOString(), adds: [] };
const saveSession = () => ssave(SK.session, session);

/** Ajoute un exemplaire à la collection et le note dans la session. */
export function collectFromScan(cardId) {
  session.adds.push({ id: cardId, at: Date.now() });
  saveSession();
  addToCollection(cardId, 1);
}
/** Retire un exemplaire ajouté pendant la session (annulation ou correction). */
export function uncollect(cardId) {
  const i = session.adds.findLastIndex((a) => a.id === cardId);
  if (i >= 0) session.adds.splice(i, 1);
  saveSession();
  setCollectionQty(cardId, ownedQty(cardId) - 1);
}
export function resetSession() {
  session.startedAt = new Date().toISOString();
  session.adds = [];
  saveSession();
  for (const fn of collectionListeners) fn(collection);
}

/**
 * Renomme des identifiants de cartes dans tout ce qui est enregistré (lot, lots archivés,
 * collection, session). Sert quand une version vue d'abord seulement sur Cardmarket arrive ensuite
 * sur TCGplayer : elle change d'identifiant dans le catalogue, les exemplaires suivent.
 * `fn(id)` rend le nouvel identifiant (ou le même). Retourne le nombre de lignes modifiées.
 */
export function remapIds(fn) {
  let n = 0;
  // Une ligne par carte dans le lot et la collection : fusion si la carte y était déjà
  const remapList = (list, merge) => {
    for (const it of [...list]) {
      const to = fn(it.id);
      if (to == null || to === it.id) continue;
      n++;
      const there = merge && list.find((x) => x.id === to);
      if (there) {
        there.qty += it.qty;
        there.at = Math.max(there.at || 0, it.at || 0);
        list.splice(list.indexOf(it), 1);
      } else it.id = to;
    }
  };
  remapList(lot.items, true);
  for (const a of archive) remapList(a.items || [], true);
  remapList(session.adds, false);
  remapList(collection.items, true);
  if (n) {
    save(K.archive, archive);
    saveSession();
    collectionChanged();
    changed();
  }
  return n;
}

/**
 * Demande au navigateur de ne pas effacer les données de l'appli pour faire de la place
 * (sans effet si déjà accordé ou non pris en charge).
 */
let persistAsked = false;
export async function requestPersistence() {
  if (persistAsked || !navigator.storage?.persist) return;
  persistAsked = true;
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // facultatif
  }
}
export async function isPersisted() {
  try {
    return Boolean(await navigator.storage?.persisted?.());
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ Sauvegarde dans un fichier
export const BACKUP_APP = 'op-scan';
export const BACKUP_VERSION = 1;

/** Contenu du fichier de sauvegarde (collection + lots). */
export function exportData() {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    collection: collection.items.map(({ id, qty, at }) => ({ id, qty, at })),
    lot: lot.items.map(({ id, qty, at }) => ({ id, qty, at })),
    archive: archive.map((a) => ({ createdAt: a.createdAt, closedAt: a.closedAt, totals: a.totals, items: a.items.map(({ id, qty, at }) => ({ id, qty, at })) })),
  };
}
export function markBackedUp() {
  collection.lastBackupAt = new Date().toISOString();
  save(K.collection, collection);
}

const MAX_QTY = 9999;
function cleanItems(list) {
  if (!Array.isArray(list)) return [];
  const byId = new Map();
  for (const x of list) {
    const id = Number(x?.id);
    const qty = Math.floor(Number(x?.qty));
    if (!Number.isInteger(id) || id <= 0 || !(qty > 0)) continue;
    const at = Number.isFinite(Number(x?.at)) ? Number(x.at) : Date.now();
    const cur = byId.get(id);
    byId.set(id, { id, qty: Math.min(MAX_QTY, (cur?.qty || 0) + qty), at: Math.max(cur?.at || 0, at) });
  }
  return [...byId.values()];
}

/**
 * Lit et vérifie un fichier de sauvegarde. Lève une erreur lisible si le fichier n'est pas
 * une sauvegarde OP Scan. Ne modifie rien.
 */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("ce fichier n'est pas une sauvegarde OP Scan (format illisible)");
  }
  if (!data || data.app !== BACKUP_APP) throw new Error("ce fichier n'est pas une sauvegarde OP Scan");
  if (!(data.version <= BACKUP_VERSION)) throw new Error("sauvegarde créée par une version plus récente de l'appli : mets l'appli à jour");
  const archived = Array.isArray(data.archive)
    ? data.archive.slice(0, MAX_ARCHIVE).map((a) => ({
        id: uid(),
        createdAt: typeof a?.createdAt === 'string' ? a.createdAt : new Date().toISOString(),
        closedAt: typeof a?.closedAt === 'string' ? a.closedAt : null,
        totals: a?.totals && Number.isFinite(Number(a.totals.eur)) ? { eur: Number(a.totals.eur) } : null,
        items: cleanItems(a?.items).map((x) => ({ ...x, key: uid() })),
      }))
    : [];
  return {
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : null,
    collection: cleanItems(data.collection),
    lot: cleanItems(data.lot),
    archive: archived.filter((a) => a.items.length),
  };
}

/**
 * Applique une sauvegarde lue par parseBackup.
 *  - "replace" : la collection et les lots de l'appareil sont remplacés par ceux du fichier
 *  - "merge"   : les quantités du fichier s'ajoutent à la collection actuelle (lots inchangés,
 *                lots archivés du fichier ajoutés)
 */
export function applyBackup(b, mode) {
  if (mode === 'replace') {
    collection.items = b.collection.map((x) => ({ ...x }));
    Object.assign(lot, newLot(), { items: b.lot.map((x) => ({ ...x, key: uid(), src: 'fichier' })) });
    archive.splice(0, archive.length, ...b.archive);
  } else {
    for (const x of b.collection) {
      const c = collection.items.find((y) => y.id === x.id);
      if (c) c.qty = Math.min(MAX_QTY, c.qty + x.qty);
      else collection.items.push({ ...x });
    }
    archive.unshift(...b.archive);
    archive.splice(MAX_ARCHIVE);
  }
  save(K.archive, archive);
  changed();
  collectionChanged();
}
