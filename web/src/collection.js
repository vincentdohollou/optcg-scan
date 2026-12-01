// Vue « Ma collection » : cartes possédées, valeur totale et son évolution, sauvegarde dans un
// fichier et restauration (sur le même appareil ou sur un autre).
import { BASES, imgUrl, loadHistory, rawPrices, refPrice, state, valueAt } from './data.js';
import { fmtDate, fmtEur, fmtPct, fmtUsd, h, plural, todayEpochDay } from './format.js';
import {
  applyBackup, clearCollection, collection, collectionCount, exportData, isPersisted, markBackedUp,
  onCollection, parseBackup, setCollectionQty, setSetting, settings,
} from './store.js';
import { openDetail, openView, toast, topView } from './ui.js';

const $ = (id) => document.getElementById(id);
const fill = (el, ...children) => el.replaceChildren(...children.flat().filter((c) => c != null && c !== false));

let sortMode = 'value';
let filter = '';
let pending = null; // sauvegarde lue, en attente de confirmation
const SORTS = { value: 'Valeur', recent: 'Ajout récent', num: 'Numéro', name: 'Nom' };

export function openCollection() {
  openView('view-collection', renderCollection);
}

export function collectionTotals(basis = settings.basis) {
  let eur = 0;
  let usd = 0;
  let missing = 0;
  let approx = 0;
  for (const it of collection.items) {
    const r = refPrice(it.id, basis);
    if (r.eur == null) missing += it.qty;
    else eur += r.eur * it.qty;
    if (r.approx) approx += it.qty;
    const p = rawPrices(it.id);
    if (p.tcgMarket != null) usd += p.tcgMarket * it.qty;
  }
  return { eur, usd, missing, approx, count: collectionCount(), lines: collection.items.length };
}

/** Variation de la valeur totale sur `days` jours, à partir de l'historique de chaque carte. */
async function totalChange(days = 30) {
  const today = todayEpochDay();
  let now = 0;
  let then = 0;
  let covered = 0;
  const hists = await Promise.all(collection.items.map((it) => loadHistory(it.id).then((hh) => [it, hh])));
  for (const [it, hist] of hists) {
    const card = state.byId.get(it.id);
    const useCm = settings.basis !== 'tcg' && card?.cm && hist.e?.length;
    const s = useCm ? hist.e : (hist.u || []).map(([d, v]) => [d, v * state.fx]);
    if (!s?.length || s[0][0] > today - days + 3) continue;
    const a = valueAt(s, today - days);
    const b = s[s.length - 1][1];
    if (a == null || b == null) continue;
    now += b * it.qty;
    then += a * it.qty;
    covered += it.qty;
  }
  return then > 0 ? { ratio: now / then - 1, covered } : null;
}

function sortedItems() {
  const key = filter
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  const rows = collection.items
    .map((it) => ({ it, c: state.byId.get(it.id), r: refPrice(it.id, settings.basis) }))
    .filter((x) => x.c && (!key || x.c.key.includes(key) || x.c.num.toLowerCase().includes(key)));
  const by = {
    value: (a, b) => (b.r.eur ?? -1) * b.it.qty - (a.r.eur ?? -1) * a.it.qty,
    recent: (a, b) => (b.it.at || 0) - (a.it.at || 0),
    num: (a, b) => a.c.num.localeCompare(b.c.num) || a.c.id - b.c.id,
    name: (a, b) => a.c.name.localeCompare(b.c.name, 'fr') || a.c.num.localeCompare(b.c.num),
  }[sortMode];
  return rows.sort(by);
}

function renderCollection() {
  const body = $('collection-body');
  const t = collectionTotals();
  const delta = h('span', { class: 'delta' });
  const unknown = collection.items.filter((it) => !state.byId.has(it.id)).length;

  const basisSel = h('select', { class: 'basis', 'aria-label': 'Prix utilisé' },
    Object.entries(BASES).map(([k, b]) => h('option', { value: k, selected: settings.basis === k }, b.label)));
  basisSel.addEventListener('change', () => {
    setSetting('basis', basisSel.value);
    renderCollection();
  });
  const sortSel = h('select', { class: 'basis', 'aria-label': 'Trier par' },
    Object.entries(SORTS).map(([k, label]) => h('option', { value: k, selected: sortMode === k }, label)));
  sortSel.addEventListener('change', () => {
    sortMode = sortSel.value;
    renderList();
  });
  const search = h('input', { type: 'search', class: 'coll-search', placeholder: 'Filtrer (nom, numéro)', value: filter });
  search.addEventListener('input', () => {
    filter = search.value;
    renderList();
  });
  const list = h('ul', { class: 'lot-items' });
  const renderList = () => {
    const rows = sortedItems();
    fill(list, rows.map(({ it, c, r }) =>
      h('li', { class: 'lot-item' },
        h('img', { src: imgUrl(c.id, '200w'), alt: '', loading: 'lazy', onclick: () => openDetail(c) }),
        h('div', { class: 'li-main', onclick: () => openDetail(c) },
          h('div', { class: 'li-name' }, c.name),
          h('div', { class: 'li-meta' }, [c.num, c.variant, c.rarity].filter(Boolean).join(' · ')),
        ),
        h('div', { class: 'li-price' },
          r.eur == null ? '-' : `${r.approx ? '≈ ' : ''}${fmtEur(r.eur * it.qty)}`,
          it.qty > 1 && r.eur != null ? h('small', {}, `${fmtEur(r.eur)} pièce`) : null,
        ),
        h('div', { class: 'qty' },
          h('button', { 'aria-label': 'Retirer un exemplaire', onclick: () => setCollectionQty(it.id, it.qty - 1) }, '−'),
          h('span', {}, it.qty),
          h('button', { 'aria-label': 'Ajouter un exemplaire', onclick: () => setCollectionQty(it.id, it.qty + 1) }, '+'),
        ),
      )));
    if (!rows.length && collection.items.length) list.append(h('li', { class: 'empty-state' }, 'Aucune carte ne correspond au filtre.'));
  };

  const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    if (f.size > 5_000_000) {
      toast('Fichier trop volumineux pour être une sauvegarde OP Scan');
      return;
    }
    try {
      pending = parseBackup(await f.text());
      renderCollection();
      $('collection-body').scrollTo(0, 0);
    } catch (e) {
      toast(`Impossible d'ouvrir ce fichier : ${e.message}`);
    }
  });

  const backupAge = collection.lastBackupAt ? Math.floor((Date.now() - Date.parse(collection.lastBackupAt)) / 86_400_000) : null;
  const backupStale = collection.items.length && (backupAge == null || backupAge > 30);
  const persisted = h('span', {}, '…');
  isPersisted().then((ok) => (persisted.textContent = ok ? 'active' : 'non accordée par le navigateur'));

  fill(body,
    pending ? confirmPanel() : null,
    h('div', { class: 'lot-head' },
      h('div', {},
        h('div', { class: 'lot-total-big' }, fmtEur(t.eur)),
        h('div', { class: 'muted' }, `${plural(t.count, 'carte', 'cartes')} · ${plural(t.lines, 'référence', 'références')} · TCGplayer ${fmtUsd(t.usd)}`),
        h('div', { class: 'result-price' }, delta),
      ),
    ),
    t.approx ? h('p', { class: 'note' }, `${plural(t.approx, 'carte a', 'cartes ont')} un prix approximatif (≈).`) : null,
    t.missing ? h('p', { class: 'note' }, `${plural(t.missing, 'carte', 'cartes')} sans prix connu, non comptée(s).`) : null,
    unknown ? h('p', { class: 'note' }, `${plural(unknown, 'carte', 'cartes')} du fichier absente(s) du catalogue actuel, conservée(s) mais non affichée(s).`) : null,
    collection.items.length
      ? [
          h('div', { class: 'field' }, h('label', {}, 'Prix utilisé'), basisSel),
          h('div', { class: 'coll-tools' }, search, sortSel),
          list,
        ]
      : h('div', { class: 'empty-state' }, "Ta collection est vide. Scanne tes cartes dans un lot, puis « Ranger dans ma collection » depuis le lot. Tu peux aussi ajouter une carte depuis sa fiche, ou ouvrir une sauvegarde."),

    h('div', { class: 'section' }, 'Sauvegarde'),
    h('p', { class: `note${backupStale ? ' warn' : ''}` },
      collection.lastBackupAt ? `Dernière sauvegarde dans un fichier : ${fmtDate(collection.lastBackupAt)}.` : 'Jamais sauvegardée dans un fichier.',
      backupStale ? (collection.lastBackupAt ? ' Pense à en refaire une.' : ' Pense à en faire une.') : null),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', onclick: saveFile }, 'Enregistrer dans un fichier'),
      h('button', { class: 'btn', onclick: () => fileInput.click() }, 'Ouvrir une sauvegarde'),
      fileInput,
    ),
    h('p', { class: 'note' },
      "La collection et les lots sont gardés automatiquement dans l'appli, sur cet appareil. Le fichier (format .json) sert à les retrouver si les données du navigateur sont effacées, ou à les copier sur un autre appareil : enregistre-le, puis « Ouvrir une sauvegarde » sur l'autre appareil."),
    h('p', { class: 'note' }, "Sur iPhone, l'appli installée sur l'écran d'accueil et Safari ont chacune leur propre mémoire : utilise toujours la même."),
    h('p', { class: 'note' }, 'Protection contre l\'effacement automatique : ', persisted, '.'),
    collection.items.length
      ? h('div', { class: 'btn-row' }, h('button', { class: 'btn danger', onclick: () => {
          if (window.confirm('Vider toute la collection de cet appareil ? (Pense à enregistrer un fichier avant.)')) clearCollection();
        } }, 'Vider la collection'))
      : null,
  );
  if (collection.items.length) renderList();
  if (collection.items.length) {
    totalChange(30).then((ch) => {
      if (!ch || topView() !== 'view-collection') return;
      const dir = ch.ratio > 0.005 ? 'up' : ch.ratio < -0.005 ? 'down' : 'flat';
      delta.className = `delta ${dir}`;
      delta.textContent = `${dir === 'up' ? '▲' : dir === 'down' ? '▼' : '='} ${fmtPct(ch.ratio)} sur 30 j`;
    });
  }
}

function confirmPanel() {
  const b = pending;
  const n = b.collection.reduce((s, x) => s + x.qty, 0);
  const lotN = b.lot.reduce((s, x) => s + x.qty, 0);
  const done = (mode) => {
    applyBackup(b, mode);
    pending = null;
    toast(mode === 'replace' ? 'Sauvegarde restaurée' : 'Cartes du fichier ajoutées à ta collection');
    renderCollection();
  };
  return h('div', { class: 'confirm-panel' },
    h('strong', {}, `Sauvegarde du ${b.exportedAt ? fmtDate(b.exportedAt) : '?'}`),
    h('p', {}, `${plural(n, 'carte', 'cartes')} dans la collection, ${plural(lotN, 'carte', 'cartes')} dans le lot en cours, ${plural(b.archive.length, 'lot archivé', 'lots archivés')}.`),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', onclick: () => done('replace') }, 'Remplacer ce qui est sur l\'appareil'),
      h('button', { class: 'btn', onclick: () => done('merge') }, 'Ajouter à ma collection'),
      h('button', { class: 'btn', onclick: () => { pending = null; renderCollection(); } }, 'Annuler'),
    ),
  );
}

async function saveFile() {
  const name = `op-scan-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(exportData(), null, 1)], name, { type: 'application/json' });
  // Sur téléphone, la feuille de partage permet de choisir où enregistrer (Fichiers, Drive...).
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Sauvegarde OP Scan' });
      markBackedUp();
      toast('Sauvegarde prête');
      renderCollection();
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
      // partage impossible : on télécharge le fichier à la place
    }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
  markBackedUp();
  toast('Sauvegarde enregistrée dans tes téléchargements');
  renderCollection();
}

onCollection(() => {
  if (topView() === 'view-collection') renderCollection();
});
