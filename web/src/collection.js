// Vue « Ma collection », présentée comme un portefeuille d'actions : valeur totale, gain ou
// perte en € et en % sur la période choisie, courbe de la valeur, plus fortes hausses et baisses,
// variation de chaque carte. Plus la sauvegarde dans un fichier et la restauration.
import { BASES, imgUrl, loadHistory, rawPrices, refPrice, state } from './data.js';
import { drawChart } from './chart.js';
import { fmtDate, fmtEur, fmtPct, fmtUsd, h, plural, todayEpochDay } from './format.js';
import { computePortfolio, movers } from './portfolio.js';
import {
  applyBackup, clearCollection, collection, collectionCount, exportData, isPersisted, markBackedUp,
  onCollection, parseBackup, setCollectionQty, setSetting, settings,
} from './store.js';
import { markDirty, openDetail, openView, toast, topView } from './ui.js';

const $ = (id) => document.getElementById(id);
const fill = (el, ...children) => el.replaceChildren(...children.flat().filter((c) => c != null && c !== false));

let sortMode = 'value';
let filter = '';
let pending = null; // sauvegarde lue, en attente de confirmation
let perf = null; // dernier calcul du portefeuille (variations par carte)
const SORTS = { value: 'Valeur', change: 'Variation', recent: 'Ajout récent', num: 'Numéro', name: 'Nom' };
const PERIODS = [['1 j', 1], ['7 j', 7], ['1 m', 30], ['3 m', 91], ['1 an', 365], ['Tout', null]];
const periodLabel = (d) => ({ 1: 'sur 1 jour', 7: 'sur 7 jours', 30: 'sur 1 mois', 91: 'sur 3 mois', 365: 'sur 1 an' })[d] || 'depuis le début';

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

/** Pastille de variation : flèche + % (+ montant en € si fourni). Jamais la couleur seule. */
function changePill(ratio, abs) {
  if (ratio == null) return h('span', { class: 'delta flat pill' }, '–');
  const dir = ratio > 0.0005 ? 'up' : ratio < -0.0005 ? 'down' : 'flat';
  const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '=';
  const text = abs == null
    ? `${arrow} ${fmtPct(ratio)}`
    : `${arrow} ${abs >= 0 ? '+' : '−'}${fmtEur(Math.abs(abs))} (${fmtPct(ratio)})`;
  return h('span', { class: `delta ${dir} pill` }, text);
}

function sortedItems() {
  const key = filter
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  const rows = collection.items
    .map((it) => ({ it, c: state.byId.get(it.id), r: refPrice(it.id, settings.basis), p: perf?.perCard.get(it.id) }))
    .filter((x) => x.c && (!key || x.c.key.includes(key) || x.c.num.toLowerCase().includes(key)));
  const by = {
    value: (a, b) => (b.r.eur ?? -1) * b.it.qty - (a.r.eur ?? -1) * a.it.qty,
    change: (a, b) => (b.p?.ratio ?? -Infinity) - (a.p?.ratio ?? -Infinity),
    recent: (a, b) => (b.it.at || 0) - (a.it.at || 0),
    num: (a, b) => a.c.num.localeCompare(b.c.num) || a.c.id - b.c.id,
    name: (a, b) => a.c.name.localeCompare(b.c.name, 'fr') || a.c.num.localeCompare(b.c.num),
  }[sortMode];
  return rows.sort(by);
}

function cardLine(c, { qty, right }) {
  return h('li', { class: 'lot-item' },
    h('img', { src: imgUrl(c.id, '200w'), alt: '', loading: 'lazy', onclick: () => openDetail(c) }),
    h('div', { class: 'li-main', onclick: () => openDetail(c) },
      h('div', { class: 'li-name' }, c.name),
      h('div', { class: 'li-meta' }, [c.num, c.variant, qty > 1 ? `×${qty}` : null].filter(Boolean).join(' · ')),
    ),
    right,
  );
}

function renderCollection() {
  const body = $('collection-body');
  const t = collectionTotals();
  const days = settings.portfolioDays === undefined ? 30 : settings.portfolioDays;
  const unknown = collection.items.filter((it) => !state.byId.has(it.id)).length;

  // ---------------------------------------------------------- Portefeuille
  const changeBox = h('div', { class: 'pf-change' }, h('span', { class: 'muted' }, 'Calcul de l\'évolution…'));
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Période' },
    PERIODS.map(([label, d]) => h('button', { 'aria-pressed': String(days === d), onclick: () => { setSetting('portfolioDays', d); renderCollection(); } }, label)));
  const chartWrap = h('div', { class: 'chart-wrap' });
  const pfNote = h('p', { class: 'note' });
  const moversBox = h('div', {});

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
    fill(list, rows.map(({ it, c, r, p }) =>
      cardLine(c, {
        qty: 1,
        right: [
          h('div', { class: 'li-price' },
            r.eur == null ? '-' : `${r.approx ? '≈ ' : ''}${fmtEur(r.eur * it.qty)}`,
            perf ? changePill(p?.ratio ?? null) : null,
          ),
          h('div', { class: 'qty' },
            h('button', { 'aria-label': 'Retirer un exemplaire', onclick: () => setCollectionQty(it.id, it.qty - 1) }, '−'),
            h('span', {}, it.qty),
            h('button', { 'aria-label': 'Ajouter un exemplaire', onclick: () => setCollectionQty(it.id, it.qty + 1) }, '+'),
          ),
        ],
      })));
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
  const has = collection.items.length > 0;

  fill(body,
    pending ? confirmPanel() : null,
    has
      ? h('div', { class: 'pf-head' },
          h('div', { class: 'muted' }, 'Valeur du portefeuille'),
          h('div', { class: 'lot-total-big' }, fmtEur(t.eur)),
          changeBox,
          h('div', { class: 'chart-card' }, h('div', { class: 'chart-controls' }, seg), chartWrap),
          pfNote,
          h('div', { class: 'muted pf-sub' }, `${plural(t.count, 'carte', 'cartes')} · ${plural(t.lines, 'référence', 'références')} · TCGplayer ${fmtUsd(t.usd)}`),
        )
      : null,
    t.approx ? h('p', { class: 'note' }, `${plural(t.approx, 'carte a', 'cartes ont')} un prix approximatif (≈).`) : null,
    t.missing ? h('p', { class: 'note' }, `${plural(t.missing, 'carte', 'cartes')} sans prix connu, non comptée(s).`) : null,
    unknown ? h('p', { class: 'note' }, `${plural(unknown, 'carte', 'cartes')} du fichier absente(s) du catalogue actuel, conservée(s) mais non affichée(s).`) : null,
    has ? moversBox : null,
    has
      ? [
          h('div', { class: 'section' }, 'Mes cartes'),
          h('div', { class: 'field' }, h('label', {}, 'Prix utilisé'), basisSel),
          h('div', { class: 'coll-tools' }, search, sortSel),
          list,
        ]
      : h('div', { class: 'empty-state' }, "Ta collection est vide. Sur l'écran de scan, passe en mode « Collection » en bas, vise une carte puis tape deux fois sur l'image. Tu peux aussi ranger un lot entier depuis le lot, ajouter une carte depuis sa fiche, ou ouvrir une sauvegarde."),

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
    has
      ? h('div', { class: 'btn-row' }, h('button', { class: 'btn danger', onclick: () => {
          if (window.confirm('Vider toute la collection de cet appareil ? (Pense à enregistrer un fichier avant.)')) clearCollection();
        } }, 'Vider la collection'))
      : null,
  );
  if (!has) return;
  renderList();

  // Calcul asynchrone (chargement des historiques), puis courbe, hausses / baisses et % par carte
  const items = collection.items.filter((it) => state.byId.has(it.id));
  Promise.all(items.map((it) => loadHistory(it.id).then((hh) => [it.id, hh]))).then((pairs) => {
    if (topView() !== 'view-collection') return;
    const hist = new Map(pairs);
    perf = computePortfolio(items, {
      price: (id) => refPrice(id, settings.basis).eur,
      history: (id) => hist.get(id),
      hasCm: (id) => Boolean(state.byId.get(id)?.cm),
      basis: settings.basis,
      days,
      today: todayEpochDay(),
    });
    fill(changeBox,
      perf.change ? changePill(perf.change.ratio, perf.change.abs) : h('span', { class: 'muted' }, 'Pas encore d\'historique'),
      h('span', { class: 'muted' }, ` ${periodLabel(days)}`));
    drawChart(chartWrap, [{ key: 'v', label: 'Valeur', color: 'var(--series-1)', points: perf.series }], null);
    const notes = [];
    if (perf.estimated) {
      notes.push(`Évolution estimée d'après les courbes TCGplayer pour ${plural(perf.estimated, 'carte', 'cartes')} : l'historique Cardmarket se construit chaque jour depuis la mise en service.`);
    }
    if (perf.flat) notes.push(`${plural(perf.flat, 'carte', 'cartes')} sans historique, comptée(s) à prix constant.`);
    notes.push('Valeur passée de tes cartes actuelles, à quantités constantes.');
    pfNote.textContent = notes.join(' ');
    const m = movers(perf.perCard);
    const moverList = (rows) => h('ul', { class: 'lot-items' }, rows.map(([id, v]) => cardLine(state.byId.get(id), {
      qty: collection.items.find((x) => x.id === id)?.qty || 1,
      right: h('div', { class: 'li-price' }, changePill(v.ratio), h('small', {}, `${v.abs >= 0 ? '+' : '−'}${fmtEur(Math.abs(v.abs))}`)),
    })));
    fill(moversBox,
      m.up.length ? [h('div', { class: 'section' }, `Plus fortes hausses ${periodLabel(days)}`), moverList(m.up)] : null,
      m.down.length ? [h('div', { class: 'section' }, `Plus fortes baisses ${periodLabel(days)}`), moverList(m.down)] : null,
    );
    renderList();
  });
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
  else markDirty('view-collection');
});
