// Interface : bandeau de la carte reconnue, vues (détail, lot, recherche, réglages), toast.
import {
  BASES, cardmarketUrl, changeOver, ebayGradedUrl, imgUrl, loadHistory, priceLabel, rawPrices, refPrice,
  secondaryLine, state, tcgplayerUrl, variantsOf,
} from './data.js';
import { drawChart, drawSpark } from './chart.js';
import { openCollection } from './collection.js';
import { escapeHtml, fmtDate, fmtEur, fmtPct, fmtUsd, h, plural, todayEpochDay } from './format.js';
import {
  addToCollection, addToLot, archive, archiveLot, deleteArchived, lot, lotCount, moveLotToCollection, onCollection,
  onLot, ownedQty, restoreLot, setCollectionQty, undoAdd,
  setQty, setSetting, settings,
} from './store.js';

const $ = (id) => document.getElementById(id);
/** Remplace le contenu d'un élément en ignorant les enfants null / false. */
const fill = (el, ...children) => el.replaceChildren(...children.flat().filter((c) => c != null && c !== false));

// ------------------------------------------------------------ Navigation entre vues
const stack = [];
const viewListeners = new Set();
export const onViews = (fn) => viewListeners.add(fn);
export const viewsOpen = () => stack.length > 0;
export const topView = () => stack.at(-1);

export function openView(id, render) {
  const el = $(id);
  if (stack.at(-1) === id) {
    render?.();
    return;
  }
  render?.();
  el.hidden = false;
  stack.push(id);
  history.pushState({ view: id }, '');
  viewListeners.forEach((fn) => fn(stack.length));
}
function closeTop() {
  const id = stack.pop();
  if (id) $(id).hidden = true;
  viewListeners.forEach((fn) => fn(stack.length));
}
window.addEventListener('popstate', () => {
  if (stack.length) closeTop();
});
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => history.back()));

// ------------------------------------------------------------ Toast
let toastTimer = null;
export function toast(msg, action) {
  const t = $('toast');
  t.innerHTML = '';
  t.append(h('span', { class: 't-msg' }, msg));
  if (action) t.append(h('button', { onclick: () => { action.fn(); t.hidden = true; } }, action.label));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), action ? 5000 : 2500);
}

// ------------------------------------------------------------ Bandeau du haut
const metaChips = (card) => {
  const parts = [];
  const owned = ownedQty(card.id);
  if (owned) parts.push(h('span', { class: 'chip owned', title: 'Dans ta collection' }, `✓ ×${owned}`));
  if (card.variant) parts.push(h('span', { class: 'chip variant' }, card.variant));
  parts.push(h('span', {}, card.num));
  if (card.rarity) parts.push(h('span', { class: 'chip' }, card.rarity));
  if (card.set) parts.push(h('span', {}, card.set));
  return parts;
};

function deltaEl(target, ch) {
  target.className = 'delta';
  if (!ch) {
    target.textContent = '';
    return;
  }
  const dir = ch.ratio > 0.005 ? 'up' : ch.ratio < -0.005 ? 'down' : 'flat';
  target.classList.add(dir);
  const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '=';
  target.textContent = `${arrow} ${fmtPct(ch.ratio)} ${ch.label}`;
}

let shownId = null;
export function showResult(card, { tentative = false, alts = [], onPickAlt, ambiguous = false } = {}) {
  const box = $('result');
  if (!card) {
    box.classList.add('is-empty');
    shownId = null;
    renderShownPrice();
    return;
  }
  box.classList.remove('is-empty');
  box.classList.toggle('tentative', tentative);
  if (shownId !== card.id) {
    shownId = card.id;
    const img = $('result-img');
    img.src = imgUrl(card.id, '200w');
    img.alt = `${card.name} ${card.num}`;
    $('result-name').textContent = card.name;
    $('result-meta').replaceChildren(...metaChips(card));
    renderShownPrice();
    $('result-sub').textContent = secondaryLine(card.id);
    $('result-delta').textContent = '';
    $('result-spark').innerHTML = '';
    loadHistory(card.id).then((hist) => {
      if (shownId !== card.id) return;
      deltaEl($('result-delta'), changeOver(card.id, hist, 30));
      const today = todayEpochDay();
      const series = hist.e?.length >= 2 ? hist.e : (hist.u || []).map(([d, v]) => [d, v * state.fx]);
      drawSpark($('result-spark'), series.filter(([d]) => d >= today - 90));
    });
  }
  const altBox = $('result-alts');
  const list = $('alts-list');
  $('alts-label').textContent = ambiguous ? 'Même illustration, vérifie la version :' : 'Pas la bonne version ?';
  altBox.classList.toggle('ambiguous', ambiguous);
  const altCards = alts.map((id) => state.byId.get(id)).filter(Boolean);
  altBox.hidden = !altCards.length;
  list.replaceChildren(
    ...altCards.map((c) =>
      h('button', { class: 'alt', title: `${c.name} ${c.variant || ''} ${c.num}`, 'aria-label': `Choisir ${c.name} ${c.variant || ''} ${c.num}`, onclick: () => onPickAlt?.(c) },
        h('img', { src: imgUrl(c.id, '200w'), alt: '', loading: 'lazy' })),
    ),
  );
}
export const currentShown = () => shownId;
onCollection(() => {
  const card = shownId && state.byId.get(shownId);
  if (card) $('result-meta').replaceChildren(...metaChips(card));
});
/** Source du prix affiché, en clair. */
export function priceSource(id) {
  const r = refPrice(id, settings.basis);
  if (r.eur == null) return '';
  if (r.source === 'tcg') return settings.basis === 'tcg' ? 'TCGplayer, converti en €' : 'TCGplayer converti (pas de prix Cardmarket)';
  return `Cardmarket, ${BASES[settings.basis].short}${r.approx ? ', version incertaine' : ''}`;
}

/** Prix de la carte affichée : bandeau du haut et bouton d'ajout. */
function renderShownPrice() {
  const btn = $('btn-add');
  if (!shownId) {
    btn.disabled = true;
    $('add-label').textContent = 'Vise une carte';
    $('add-price').textContent = '';
    return;
  }
  const card = state.byId.get(shownId);
  const label = priceLabel(shownId, settings.basis);
  $('result-price').textContent = label;
  $('result-src').textContent = priceSource(shownId);
  btn.disabled = false;
  $('add-label').textContent = `Ajouter ${card.name}`;
  $('add-price').textContent = refPrice(shownId, settings.basis).eur == null ? '' : label;
}

export function refreshResultPrice() {
  renderShownPrice();
}

// ------------------------------------------------------------ Détail
const RANGES = [['1 m', 30], ['3 m', 91], ['6 m', 182], ['1 an', 365], ['Tout', null]];
let detailRange = 182;
const hiddenSeries = new Set();

export function openDetail(card, { onAdd } = {}) {
  openView('view-detail', () => renderDetail(card, onAdd));
}

function priceTable(card) {
  const p = rawPrices(card.id);
  const rows = [];
  const approx = card.cmQ <= 1 ? '≈ ' : '';
  if (card.cm) {
    rows.push(h('tr', {}, h('td', { class: 'src', colspan: 2 }, `Cardmarket${card.cmV ? ` (V.${card.cmV})` : ''}, cartes occidentales (EN / FR)`)));
    rows.push(h('tr', {}, h('th', {}, 'Tendance'), h('td', {}, approx + fmtEur(p.cmTrend))));
    rows.push(h('tr', {}, h('th', {}, 'Moyenne 1 jour'), h('td', {}, fmtEur(p.cmAvg1))));
    rows.push(h('tr', {}, h('th', {}, 'Moyenne 7 jours'), h('td', {}, fmtEur(p.cmAvg7))));
    rows.push(h('tr', {}, h('th', {}, 'Moyenne 30 jours'), h('td', {}, fmtEur(p.cmAvg30))));
    rows.push(h('tr', {}, h('th', {}, 'Prix le plus bas'), h('td', {}, fmtEur(p.cmLow))));
  }
  if (card.jp) {
    rows.push(h('tr', {}, h('td', { class: 'src', colspan: 2 }, 'Cardmarket, version japonaise')));
    rows.push(h('tr', {}, h('th', {}, 'Tendance'), h('td', {}, (card.jpQ <= 1 ? '≈ ' : '') + fmtEur(p.jpTrend))));
  }
  rows.push(h('tr', {}, h('td', { class: 'src', colspan: 2 }, 'TCGplayer (États-Unis)')));
  rows.push(h('tr', {}, h('th', {}, 'Prix du marché'), h('td', {}, p.tcgMarket != null ? `${fmtUsd(p.tcgMarket)} (≈ ${fmtEur(p.tcgMarket * state.fx)})` : '-')));
  rows.push(h('tr', {}, h('th', {}, 'Prix le plus bas'), h('td', {}, fmtUsd(p.tcgLow))));
  return h('table', { class: 'kv' }, rows);
}

function renderDetail(card, onAdd) {
  $('detail-title').textContent = `${card.name} ${card.num}`;
  const body = $('detail-body');
  const ref = refPrice(card.id, settings.basis);
  const delta = h('span', { class: 'delta' });
  const chartWrap = h('div', { class: 'chart-wrap' });
  const legend = h('div', { class: 'legend' });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Période' });
  const others = variantsOf(card).slice(0, 40);

  fill(body,
    h('div', { class: 'detail-top' },
      h('div', { class: 'detail-img' }, h('img', { src: imgUrl(card.id, 'in_1000x1000'), alt: `${card.name} ${card.num}` })),
      h('div', { class: 'detail-main' },
        h('div', { class: 'result-meta' }, ...metaChips(card)),
        h('div', { class: 'muted' }, `${card.setName || ''}${card.released ? `, ${fmtDate(card.released)}` : ''}`),
        h('div', { class: 'big' }, ref.eur == null ? '-' : `${ref.approx ? '≈ ' : ''}${fmtEur(ref.eur)}`),
        h('div', { class: 'muted' }, ref.source === 'tcg' ? 'Prix TCGplayer converti en €' : BASES[settings.basis].label),
        delta,
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn primary', onclick: () => onAdd ? onAdd(card) : addFromDetail(card) }, '+ Ajouter au lot'),
          h('button', { class: 'btn', onclick: () => {
            addToCollection(card.id, 1);
            toast(`Ajouté à ta collection : ${card.name} (×${ownedQty(card.id)})`, { label: 'Annuler', fn: () => setCollectionQty(card.id, ownedQty(card.id) - 1) });
            renderDetail(card, onAdd);
          } }, '+ Ma collection'),
        ),
        ownedQty(card.id) ? h('div', { class: 'muted' }, `Dans ta collection : ×${ownedQty(card.id)}`) : null,
      ),
    ),
    h('div', { class: 'section' }, 'Évolution du prix'),
    h('div', { class: 'chart-card' }, h('div', { class: 'chart-controls' }, seg), legend, chartWrap),
    h('div', { class: 'section' }, 'Prix'),
    priceTable(card),
    card.cm && card.cmQ <= 1
      ? h('p', { class: 'note' }, "≈ : le rapprochement de cette version avec Cardmarket est incertain (plusieurs versions portent le même numéro). Vérifie sur Cardmarket avant d'acheter ou vendre.")
      : null,
    !card.cm ? h('p', { class: 'note' }, 'Pas de produit Cardmarket identifié pour cette version : le prix affiché vient de TCGplayer.') : null,
    others.length > 1 ? h('div', { class: 'section' }, `Toutes les versions de ${card.num} (${others.length})`) : null,
    others.length > 1
      ? h('div', { class: 'versions' },
          others.map((c) =>
            h('button', { class: `version${c.id === card.id ? ' current' : ''}`, onclick: () => c.id !== card.id && renderDetail(c, onAdd) },
              h('img', { src: imgUrl(c.id, '200w'), alt: '', loading: 'lazy' }),
              h('div', {}, c.variant || 'Normale'),
              h('div', {}, priceLabel(c.id, settings.basis)),
            )))
      : null,
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn', href: cardmarketUrl(card), target: '_blank', rel: 'noopener' }, 'Cardmarket ↗'),
      h('a', { class: 'btn', href: tcgplayerUrl(card), target: '_blank', rel: 'noopener' }, 'TCGplayer ↗'),
      h('a', { class: 'btn', id: 'link-graded', href: ebayGradedUrl(card), target: '_blank', rel: 'noopener' }, 'Ventes PSA 10 (eBay) ↗'),
    ),
    h('p', { class: 'note' }, `Prix Cardmarket du ${fmtDate(state.asOf.cm)}, TCGplayer du ${fmtDate(state.asOf.tcg)}. 1 $ = ${state.fx.toFixed(3).replace('.', ',')} €.`),
  );

  loadHistory(card.id).then((hist) => {
    deltaEl(delta, changeOver(card.id, hist, 30));
    const series = [
      { key: 'e', label: 'Cardmarket', color: 'var(--series-1)', points: hist.e || [] },
      { key: 'u', label: 'TCGplayer (en €)', color: 'var(--series-2)', points: (hist.u || []).map(([d, v]) => [d, +(v * state.fx).toFixed(2)]) },
      { key: 'j', label: 'Cardmarket JP', color: 'var(--series-3)', points: hist.j || [] },
    ].filter((s) => s.points.length);
    const redraw = () => {
      seg.replaceChildren(...RANGES.map(([label, days]) =>
        h('button', { 'aria-pressed': String(detailRange === days), onclick: () => { detailRange = days; redraw(); } }, label)));
      legend.replaceChildren(...series.map((s) => {
        const last = s.points.at(-1)?.[1];
        return h('button', {
          'aria-pressed': String(!hiddenSeries.has(s.key)),
          onclick: () => { hiddenSeries.has(s.key) ? hiddenSeries.delete(s.key) : hiddenSeries.add(s.key); redraw(); },
        }, h('span', { class: 'sw', style: `background:${s.color}` }), `${s.label} ${last != null ? fmtEur(last) : ''}`);
      }));
      drawChart(chartWrap, series.filter((s) => !hiddenSeries.has(s.key)), detailRange);
    };
    redraw();
    if (!series.length) chartWrap.replaceChildren(h('div', { class: 'chart-empty' }, "Pas encore d'historique pour cette carte. Il se construit chaque jour."));
  });
}

function addFromDetail(card) {
  const key = addToLot(card.id, 'manual');
  toast(`Ajouté : ${card.name} (${priceLabel(card.id, settings.basis)})`, { label: 'Annuler', fn: () => undoAdd(key) });
}

// ------------------------------------------------------------ Lot
export function lotTotals(basis = settings.basis) {
  let eur = 0;
  let usd = 0;
  let missing = 0;
  let approx = 0;
  for (const it of lot.items) {
    const r = refPrice(it.id, basis);
    if (r.eur == null) missing += it.qty;
    else eur += r.eur * it.qty;
    if (r.approx) approx += it.qty;
    const p = rawPrices(it.id);
    if (p.tcgMarket != null) usd += p.tcgMarket * it.qty;
  }
  return { eur, usd, missing, approx, count: lotCount() };
}

export function renderLotBar() {
  const t = lotTotals();
  $('lot-count').textContent = plural(t.count, 'carte', 'cartes');
  $('lot-total').textContent = fmtEur(t.eur);
}

export function openLot() {
  openView('view-lot', renderLot);
}

function renderLot() {
  const body = $('lot-body');
  const t = lotTotals();
  const basisSel = h('select', { class: 'basis', 'aria-label': 'Prix utilisé' },
    Object.entries(BASES).map(([k, b]) => h('option', { value: k, selected: settings.basis === k }, b.label)));
  basisSel.addEventListener('change', () => {
    setSetting('basis', basisSel.value);
    renderLot();
  });
  const items = [...lot.items].sort((a, b) => (b.at || 0) - (a.at || 0));
  fill(body,
    h('div', { class: 'lot-head' },
      h('div', {},
        h('div', { class: 'lot-total-big' }, fmtEur(t.eur)),
        h('div', { class: 'muted' }, `${plural(t.count, 'carte', 'cartes')} · TCGplayer ${fmtUsd(t.usd)}`),
      ),
    ),
    h('div', { class: 'field' }, h('label', {}, 'Prix utilisé'), basisSel),
    t.approx ? h('p', { class: 'note' }, `${plural(t.approx, 'carte a', 'cartes ont')} un prix approximatif (≈).`) : null,
    t.missing ? h('p', { class: 'note' }, `${plural(t.missing, 'carte', 'cartes')} sans prix connu, non comptée(s).`) : null,
    items.length
      ? h('ul', { class: 'lot-items' }, items.map((it) => {
          const c = state.byId.get(it.id);
          if (!c) return null;
          const r = refPrice(it.id, settings.basis);
          return h('li', { class: 'lot-item' },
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
              h('button', { 'aria-label': 'Retirer un exemplaire', onclick: () => { setQty(it.key, it.qty - 1); renderLot(); } }, '−'),
              h('span', {}, it.qty),
              h('button', { 'aria-label': 'Ajouter un exemplaire', onclick: () => { setQty(it.key, it.qty + 1); renderLot(); } }, '+'),
            ),
          );
        }))
      : h('div', { class: 'empty-state' }, 'Lot vide. Vise une carte, vérifie la version en haut, puis touche « Ajouter » (ou tape deux fois sur l\'image).'),
    h('div', { class: 'btn-row' },
      items.length ? h('button', { class: 'btn primary', onclick: () => {
        const n = moveLotToCollection(lotTotals());
        toast(`${plural(n, 'carte rangée', 'cartes rangées')} dans ta collection`, { label: 'Voir', fn: () => { history.back(); setTimeout(openCollection, 50); } });
        renderLot();
      } }, 'Ranger dans ma collection') : null,
      items.length ? h('button', { class: 'btn', onclick: exportCsv }, 'Exporter (CSV)') : null,
      items.length && navigator.share ? h('button', { class: 'btn', onclick: shareLot }, 'Partager') : null,
      items.length ? h('button', { class: 'btn', onclick: () => { archiveLot(lotTotals()); toast('Lot archivé, nouveau lot démarré'); renderLot(); } }, 'Nouveau lot') : null,
    ),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: openCollection }, 'Voir ma collection ›')),
    archive.length ? h('div', { class: 'section' }, 'Lots précédents') : null,
    archive.length
      ? h('ul', { class: 'lot-items' }, archive.map((a) =>
          h('li', { class: 'lot-item' },
            h('div', { class: 'li-main' },
              h('div', { class: 'li-name' }, `Lot du ${fmtDate(a.createdAt)}`),
              h('div', { class: 'li-meta' }, `${plural(a.items.reduce((s, x) => s + x.qty, 0), 'carte', 'cartes')} · ${a.totals ? `${fmtEur(a.totals.eur)} à l'archivage` : ''}`),
            ),
            h('button', { class: 'btn', onclick: () => { restoreLot(a.id); renderLot(); } }, 'Rouvrir'),
            h('button', { class: 'btn danger', 'aria-label': 'Supprimer', onclick: () => { if (confirmDelete()) { deleteArchived(a.id); renderLot(); } } }, '✕'),
          )))
      : null,
  );
}

const confirmDelete = () => window.confirm('Supprimer ce lot archivé ?');

function lotRows() {
  const rows = [['numero', 'nom', 'version', 'rarete', 'extension', 'quantite', 'prix_unitaire_eur', 'total_eur', 'source_prix', 'tcgplayer_usd', 'id_tcgplayer', 'id_cardmarket']];
  for (const it of lot.items) {
    const c = state.byId.get(it.id);
    if (!c) continue;
    const r = refPrice(it.id, settings.basis);
    const p = rawPrices(it.id);
    rows.push([c.num, c.name, c.variant, c.rarity, c.setName, it.qty, r.eur?.toFixed(2) ?? '', r.eur != null ? (r.eur * it.qty).toFixed(2) : '', r.source === 'tcg' ? 'TCGplayer' : `Cardmarket ${BASES[settings.basis].short}${r.approx ? ' (approx.)' : ''}`, p.tcgMarket ?? '', c.id, c.cm ?? '']);
  }
  return rows;
}

function exportCsv() {
  const csv = lotRows().map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `lot-op-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

function shareLot() {
  const t = lotTotals();
  const lines = lot.items.map((it) => {
    const c = state.byId.get(it.id);
    const r = refPrice(it.id, settings.basis);
    return c ? `${it.qty} x ${c.name} ${c.num}${c.variant ? ` (${c.variant})` : ''} : ${r.eur != null ? fmtEur(r.eur * it.qty) : '-'}` : '';
  });
  navigator.share({ title: 'Lot One Piece', text: `${lines.join('\n')}\nTotal : ${fmtEur(t.eur)} (${BASES[settings.basis].short})` }).catch(() => {});
}

onLot(() => {
  renderLotBar();
  if (stack.at(-1) === 'view-lot') renderLot();
});

// ------------------------------------------------------------ Recherche
export function openSearch(onPick) {
  openView('view-search', () => {
    const input = $('search-input');
    input.value = '';
    renderSearch('', onPick);
    input.oninput = () => renderSearch(input.value, onPick);
    setTimeout(() => input.focus(), 50);
  });
}

function renderSearch(q, onPick) {
  const body = $('search-body');
  const key = q.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (key.length < 2) {
    fill(body,h('p', { class: 'muted' }, 'Tape au moins 2 caractères : un nom (« shanks »), un numéro (« op01-120 », « 120 ») ou une extension (« op05 »).'));
    return;
  }
  const tokens = key.split(' ');
  const compact = key.replace(/\s/g, '');
  const res = [];
  for (const c of state.cards) {
    const k = c.key;
    const numKey = c.num.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (numKey.includes(compact) || tokens.every((t) => k.includes(t))) {
      res.push(c);
      if (res.length >= 80) break;
    }
  }
  fill(body,
    res.length
      ? h('ul', { class: 'results' }, res.map((c) =>
          h('li', {}, h('button', { onclick: () => onPick(c) },
            h('img', { src: imgUrl(c.id, '200w'), alt: '', loading: 'lazy' }),
            h('div', { class: 'r-main' },
              h('div', { class: 'r-name' }, c.name),
              h('div', { class: 'r-meta' }, [c.num, c.variant, c.rarity, c.set].filter(Boolean).join(' · ')),
            ),
            h('div', { class: 'r-price' }, priceLabel(c.id, settings.basis)),
          ))))
      : h('p', { class: 'muted' }, 'Aucune carte trouvée.'),
  );
}

// ------------------------------------------------------------ Réglages
export function openSettings({ onChange, info }) {
  openView('view-settings', () => renderSettings(onChange, info));
}

function renderSettings(onChange, info) {
  const body = $('settings-body');
  const check = (k, label, sub) => {
    const input = h('input', { type: 'checkbox', id: `set-${k}`, checked: settings[k] });
    input.addEventListener('change', () => {
      setSetting(k, input.checked);
      onChange?.(k);
    });
    return h('div', { class: 'field' }, h('label', { for: `set-${k}` }, label, sub ? h('small', {}, sub) : null), input);
  };
  const basisSel = h('select', { class: 'basis' }, Object.entries(BASES).map(([k, b]) => h('option', { value: k, selected: settings.basis === k }, b.label)));
  basisSel.addEventListener('change', () => {
    setSetting('basis', basisSel.value);
    onChange?.('basis');
  });
  const offset = h('input', { type: 'range', min: -0.1, max: 0.1, step: 0.01, value: settings.showOffset });
  const offsetVal = h('span', { class: 'num' }, (+settings.showOffset).toFixed(2));
  offset.addEventListener('input', () => {
    setSetting('showOffset', +offset.value);
    offsetVal.textContent = (+offset.value).toFixed(2);
    onChange?.('showOffset');
  });
  const m = state.manifest;
  fill(body,
    h('div', { class: 'field' }, h('label', {}, 'Prix de référence', h('small', {}, 'Utilisé en haut, dans le lot et à l\'export')), basisSel),
    check('vibrate', 'Vibration à la reconnaissance'),
    check('sound', 'Son à l\'ajout au lot'),
    check('debug', 'Afficher les scores (diagnostic)'),
    h('div', { class: 'field stack' }, h('label', {}, 'Exigence de reconnaissance', h('small', {}, 'Vers la droite : moins d\'erreurs, mais il faut mieux cadrer')), h('div', { class: 'range-row' }, offset, offsetVal)),
    h('div', { class: 'section' }, 'Données'),
    h('table', { class: 'kv' },
      h('tr', {}, h('th', {}, 'Cartes au catalogue'), h('td', {}, m.counts.cards)),
      h('tr', {}, h('th', {}, 'Cartes reconnaissables'), h('td', {}, m.counts.indexed)),
      h('tr', {}, h('th', {}, 'Prix Cardmarket'), h('td', {}, fmtDate(state.asOf.cm))),
      h('tr', {}, h('th', {}, 'Prix TCGplayer'), h('td', {}, fmtDate(state.asOf.tcg))),
      h('tr', {}, h('th', {}, 'Historique depuis'), h('td', {}, m.counts.firstSnapshot ? fmtDate(m.counts.firstSnapshot) : '-')),
      h('tr', {}, h('th', {}, 'Modèle'), h('td', {}, `${m.model.name}${m.calibrated ? ' (calibré)' : ''}`)),
      info?.() ? h('tr', {}, h('th', {}, 'Moteur'), h('td', {}, info())) : null,
      h('tr', {}, h('th', {}, 'Données générées'), h('td', {}, fmtDate(m.builtAt))),
    ),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => location.reload() }, 'Recharger'),
      h('button', { class: 'btn danger', onclick: clearCaches }, 'Vider le cache'),
    ),
    h('p', { class: 'note', html: `Sources : <a class="link" href="https://www.cardmarket.com" target="_blank" rel="noopener">Cardmarket</a> (guide des prix public), <a class="link" href="https://tcgcsv.com" target="_blank" rel="noopener">tcgcsv.com</a> (données TCGplayer), images TCGplayer. Usage personnel.` }),
  );
}

async function clearCaches() {
  if (!window.confirm('Vider le cache (modèle et données) ? Ils seront retéléchargés.')) return;
  const keys = await caches.keys();
  await Promise.all(keys.map((k) => caches.delete(k)));
  const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
  await Promise.all(regs.map((r) => r.unregister()));
  location.reload();
}

export { escapeHtml };
