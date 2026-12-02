// Interface : bandeau de la carte reconnue, vues (détail, lot, recherche, réglages), toast.
import {
  BASES, cardmarketUrl, changeOver, ebayGradedUrl, imgUrl, isStale, loadHistory, priceLabel, pricePair, rawPrices,
  refPrice, state, tcgplayerUrl, variantsOf,
} from './data.js';
import { drawChart } from './chart.js';
import { openCollection } from './collection.js';
import { escapeHtml, fmtDate, fmtEur, fmtPct, fmtShortDate, fmtUsd, h, plural } from './format.js';
import {
  addToLot, archive, archiveLot, collectFromScan, deleteArchived, getMode, lot, lotCount, MAX_ARCHIVE, moveLotToCollection,
  onCollection, onLot, ownedQty, resetSession, restoreLot, session, uncollect, undoAdd,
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
// Vues à redessiner au retour, parce que leurs données ont changé pendant qu'une autre vue
// était par-dessus (ex. carte ajoutée au lot depuis une fiche ouverte depuis le lot).
const renderers = new Map();
const dirty = new Set();
export const markDirty = (id) => dirty.add(id);

export function openView(id, render) {
  const el = $(id);
  if (render) renderers.set(id, render);
  if (stack.at(-1) === id) {
    render?.();
    return;
  }
  render?.();
  dirty.delete(id);
  // La dernière vue ouverte passe au-dessus des autres (ex. une fiche ouverte depuis le lot)
  el.style.zIndex = String(20 + stack.length);
  el.hidden = false;
  stack.push(id);
  history.pushState({ view: id }, '');
  viewListeners.forEach((fn) => fn(stack.length));
}
function closeTop() {
  const id = stack.pop();
  if (id) $(id).hidden = true;
  const top = stack.at(-1);
  if (top && dirty.has(top)) {
    dirty.delete(top);
    renderers.get(top)?.();
  }
  viewListeners.forEach((fn) => fn(stack.length));
}
window.addEventListener('popstate', () => {
  if (stack.length) closeTop();
});
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => history.back()));

// ------------------------------------------------------------ Toast
let toastTimer = null;
export function toast(msg, action, ms) {
  const t = $('toast');
  t.innerHTML = '';
  t.append(h('span', { class: 't-msg' }, msg));
  if (action) t.append(h('button', { onclick: () => { action.fn(); t.hidden = true; document.body.classList.remove('has-toast'); } }, action.label));
  t.hidden = false;
  document.body.classList.add('has-toast');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.hidden = true;
    document.body.classList.remove('has-toast');
  }, ms ?? (action ? 5000 : 2500));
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
/** Bandeau du haut : nom de la carte et ses deux prix côte à côte. */
export function showResult(card) {
  const box = $('result');
  if (!card) {
    box.classList.add('is-empty');
    shownId = null;
    return;
  }
  box.classList.remove('is-empty');
  if (shownId === card.id) return;
  shownId = card.id;
  $('result-name').textContent = card.name;
  $('result-meta').replaceChildren(...metaChips(card));
  renderPrices();
  for (const id of ['p-cm-delta', 'p-tcg-delta']) deltaEl($(id), null);
  loadHistory(card.id).then((hist) => {
    if (shownId !== card.id) return;
    deltaEl($('p-cm-delta'), changeOver(card.id, hist, 30, 'e'));
    deltaEl($('p-tcg-delta'), changeOver(card.id, hist, 30, 'u'));
  });
}
export const currentShown = () => shownId;
onCollection(() => {
  const card = shownId && state.byId.get(shownId);
  if (card) $('result-meta').replaceChildren(...metaChips(card));
});

/** Taille du prix selon sa longueur, pour qu'il tienne dans sa colonne sans être coupé. */
const sizeClass = (text) => (text.length >= 11 ? 'l11' : text.length >= 9 ? 'l9' : text.length >= 7 ? 'l7' : '');
function setPrice(el, text, approx) {
  el.className = `pval ${sizeClass(text)}`;
  el.replaceChildren(...(approx ? [h('span', { class: 'approx', title: 'Version incertaine sur Cardmarket' }, '≈')] : []), text);
}

/** Les deux prix de la carte affichée. Celui qui compte dans les totaux est en couleur. */
function renderPrices() {
  if (!shownId) return;
  const pp = pricePair(shownId, settings.basis);
  const cmEl = $('p-cm');
  if (pp.cm) {
    setPrice(cmEl, fmtEur(pp.cm.eur), pp.cm.approx);
    $('p-cm-sub').textContent = pp.cm.approx ? `${pp.cm.label}, version incertaine` : pp.cm.label;
  } else {
    cmEl.className = 'pval none';
    cmEl.textContent = 'Pas de prix';
    $('p-cm-sub').textContent = 'carte introuvable';
  }
  const tcgEl = $('p-tcg');
  if (pp.tcg) {
    setPrice(tcgEl, fmtUsd(pp.tcg.usd), false);
    $('p-tcg-sub').textContent = `≈ ${fmtEur(pp.tcg.eur)}`;
  } else {
    tcgEl.className = 'pval none';
    tcgEl.textContent = 'Pas de prix';
    $('p-tcg-sub').textContent = '';
  }
  document.querySelector('.pcol[data-src="cm"]').classList.toggle('ref', pp.refSource === 'cm');
  document.querySelector('.pcol[data-src="tcg"]').classList.toggle('ref', pp.refSource === 'tcg');
  for (const [src, label] of [['cm', 'Cardmarket'], ['tcg', 'TCGplayer']]) {
    const el = document.querySelector(`.pcol[data-src="${src}"] .plabel`);
    const old = isStale(src);
    el.textContent = old ? `${label} · ${fmtShortDate(state.asOf[src])}` : label;
    el.classList.toggle('old', old);
    el.title = old ? 'Prix pas mis à jour depuis plus de 2 jours' : '';
  }
}

export function refreshResultPrice() {
  renderPrices();
}

// ------------------------------------------------------------ Bande du bas : consignes ou versions
let versionsKey = '';
/** Consigne affichée quand il n'y a pas de version à choisir. */
export function setBandHint(main, sub = '') {
  const el = $('vhint');
  if (el.dataset.k === `${main}|${sub}`) return;
  el.dataset.k = `${main}|${sub}`;
  fill(el, main, sub ? h('small', {}, sub) : null);
}
/**
 * Versions possibles de la carte reconnue, en vignettes avec leurs prix. Ordre fixe (même
 * numéro d'abord, par date de sortie) : la liste ne bouge pas sous le doigt pendant le scan.
 */
export function renderVersions(card, alts, ambiguous, onPick) {
  const band = $('versions');
  const ids = [...new Set([card?.id, ...(alts || [])])].filter((id) => id != null && state.byId.has(id));
  const show = card && ids.length > 1;
  const key = show ? `${card.id}|${ambiguous}|${ids.slice().sort().join(',')}|${settings.basis}` : '';
  band.classList.toggle('ambiguous', Boolean(show && ambiguous));
  $('vpick').hidden = !show;
  $('vhint').hidden = Boolean(show);
  if (key === versionsKey) return;
  versionsKey = key;
  if (!show) return;
  const cards = ids.map((id) => state.byId.get(id)).sort((a, b) =>
    (a.num === card.num ? 0 : 1) - (b.num === card.num ? 0 : 1) || (a.released || '').localeCompare(b.released || '') || a.id - b.id);
  // Une version propre à Cardmarket n'a pas d'image : on ne peut pas promettre « même illustration »
  const label = cards.some((c) => c.cmOnly) ? 'Plusieurs versions : touche la tienne' : 'Même illustration : touche la bonne version';
  $('versions-label').textContent = ambiguous ? label : 'Pas la bonne ? Touche la bonne carte';
  $('versions-list').replaceChildren(...cards.slice(0, 6).map((c) => {
    const usd = rawPrices(c.id).tcgMarket;
    return h('button', { class: `vchip${c.id === card.id ? ' current' : ''}`, 'aria-pressed': String(c.id === card.id), onclick: () => onPick(c) },
      h('img', { src: imgUrl(c.id, '200w'), alt: '', loading: 'lazy' }),
      h('span', { class: 'vtxt' },
        // Version propre à Cardmarket : « V.2 » puis « Cardmarket » à la place du prix en $ (il n'y en a pas)
        h('b', {}, c.cmOnly ? `V.${c.cmV || 1}` : c.num === card.num ? c.variant || 'Normale' : `${c.name} ${c.num}`),
        h('span', { class: 'vp' }, priceLabel(c.id, settings.basis)),
        h('span', { class: 'vu' }, c.cmOnly ? 'Cardmarket' : usd != null ? fmtUsd(usd) : ''),
      ));
  }));
}
export function shakeVersions() {
  const band = $('versions');
  band.classList.remove('shake');
  void band.offsetWidth;
  band.classList.add('shake');
}

// ------------------------------------------------------------ Barre du bas : mode et destination
export function renderBar() {
  const m = getMode();
  document.body.dataset.mode = m;
  document.querySelectorAll('.mode-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  if (m === 'coll') {
    const s = sessionTotals();
    // La couleur bleue dit déjà « collection » : pas de libellé, pour que tout tienne sur une ligne
    $('dest-name').textContent = '';
    $('dest-count').textContent = s.count ? `+${plural(s.count, 'carte', 'cartes')}` : '0 carte';
    $('dest-total').textContent = `+${fmtEur(s.eur)}`;
  } else {
    const t = lotTotals();
    $('dest-name').textContent = 'Lot';
    $('dest-count').textContent = plural(t.count, 'carte', 'cartes');
    $('dest-total').textContent = fmtEur(t.eur);
  }
}
/** Ancien nom, gardé pour les autres modules. */
export const renderLotBar = renderBar;
export const openDest = () => (getMode() === 'coll' ? openSession() : openLot());

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/**
 * Animation d'ajout : l'image de la carte vole jusqu'au total en bas, qui grossit un instant,
 * et le montant ajouté monte puis s'efface. Sans animation si le téléphone le demande.
 */
export function flyToDest(fromEl, src, amount) {
  const to = $('dest-open');
  const bump = () => {
    to.classList.remove('bump');
    void to.offsetWidth;
    to.classList.add('bump');
    if (!amount) return;
    // Le montant ajouté apparaît en pastille au-dessus du total, puis s'efface
    const tr = $('dest-total').getBoundingClientRect();
    const tag = h('span', { class: 'float-amt' }, amount);
    document.body.append(tag);
    tag.style.left = `${Math.max(8, tr.right - tag.offsetWidth)}px`;
    tag.style.top = `${tr.top - tag.offsetHeight - 6}px`;
    setTimeout(() => tag.remove(), 950);
  };
  const fr = fromEl?.getBoundingClientRect();
  if (reducedMotion() || !fr?.width || !src) {
    bump();
    return;
  }
  const tr = $('dest-total').getBoundingClientRect();
  const clone = h('img', { class: 'fly', src, alt: '' });
  Object.assign(clone.style, { left: `${fr.left}px`, top: `${fr.top}px`, width: `${fr.width}px`, height: `${fr.height}px` });
  document.body.append(clone);
  const dx = tr.left + tr.width / 2 - (fr.left + fr.width / 2);
  const dy = tr.top + tr.height / 2 - (fr.top + fr.height / 2);
  const anim = clone.animate([
    { transform: 'translate(0, 0) scale(1) rotate(0deg)', opacity: 1 },
    { transform: `translate(${dx * 0.8}px, ${dy * 0.8}px) scale(0.24) rotate(-6deg)`, opacity: 1, offset: 0.8 },
    { transform: `translate(${dx}px, ${dy}px) scale(0.1) rotate(-8deg)`, opacity: 0.2 },
  ], { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' });
  const done = () => {
    clone.remove();
    bump();
  };
  anim.onfinish = done;
  anim.oncancel = done;
}

// ------------------------------------------------------------ Détail
const RANGES = [['1 m', 30], ['3 m', 91], ['6 m', 182], ['1 an', 365], ['Tout', null]];
let detailRange = 182;
const hiddenSeries = new Set();

export function openDetail(card, { onAdd } = {}) {
  // Une courbe masquée d'un tap sur la légende le reste pour les autres versions de cette carte,
  // mais pas pour la carte suivante (sinon Cardmarket disparaît sans qu'on comprenne pourquoi).
  hiddenSeries.clear();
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
  if (!card.cmOnly) {
    rows.push(h('tr', {}, h('td', { class: 'src', colspan: 2 }, 'TCGplayer (États-Unis)')));
    rows.push(h('tr', {}, h('th', {}, 'Prix du marché'), h('td', {}, p.tcgMarket != null ? `${fmtUsd(p.tcgMarket)} (≈ ${fmtEur(p.tcgMarket * state.fx)})` : '-')));
    rows.push(h('tr', {}, h('th', {}, 'Prix le plus bas'), h('td', {}, fmtUsd(p.tcgLow))));
  }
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
        h('div', { class: 'muted' }, ref.source === 'tcg' ? 'Prix TCGplayer converti en €' : BASES[ref.cmBasis || settings.basis].label),
        delta,
        detailButtons(card, onAdd),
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
    card.cmOnly
      ? h('p', { class: 'note', id: 'cm-only-note' }, `Version vendue sur Cardmarket (V.${card.cmV || 1}) mais absente de TCGplayer : c'est en général une impression européenne, comme la Treasure Rare française de chaque extension. Pas d'image officielle ni de reconnaissance par la caméra : scanne la version normale puis choisis celle-ci, et vérifie la mention de rareté imprimée sur ta carte.`)
      : null,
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
      card.cmOnly ? null : h('a', { class: 'btn', href: tcgplayerUrl(card), target: '_blank', rel: 'noopener' }, 'TCGplayer ↗'),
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
      const shown = series.filter((s) => !hiddenSeries.has(s.key));
      if (series.length && !shown.length) {
        chartWrap.replaceChildren(h('div', { class: 'chart-empty' }, 'Courbes masquées : touche une source dans la légende pour la réafficher.'));
        return;
      }
      drawChart(chartWrap, shown, detailRange);
    };
    redraw();
    if (!series.length) chartWrap.replaceChildren(h('div', { class: 'chart-empty' }, "Pas encore d'historique pour cette carte. Il se construit chaque jour."));
  });
}

function addFromDetail(card) {
  const key = addToLot(card.id, 'manual');
  toast(`Dans le lot : ${card.name} (${priceLabel(card.id, settings.basis)})`, { label: 'Annuler', fn: () => undoAdd(key) });
}

/** Boutons d'ajout de la fiche : la destination du mode en cours en premier. */
function detailButtons(card, onAdd) {
  const toLot = (primary) => h('button', { class: `btn${primary ? ' primary' : ''}`, onclick: () => (onAdd ? onAdd(card) : addFromDetail(card)) }, '+ Ajouter au lot');
  const toColl = (primary) => h('button', { class: `btn${primary ? ' primary coll' : ''}`, onclick: () => {
    collectFromScan(card.id);
    toast(`Dans ta collection : ${card.name} (×${ownedQty(card.id)})`, { label: 'Annuler', fn: () => uncollect(card.id) });
    renderDetail(card, onAdd);
  } }, '+ Ma collection');
  return h('div', { class: 'btn-row' }, getMode() === 'coll' ? [toColl(true), toLot(false)] : [toLot(true), toColl(false)]);
}

// ------------------------------------------------------------ Lot
export function lotTotals(basis = settings.basis) {
  let eur = 0;
  let usd = 0;
  let usdMissing = 0;
  let missing = 0;
  let approx = 0;
  for (const it of lot.items) {
    const r = refPrice(it.id, basis);
    if (r.eur == null) missing += it.qty;
    else eur += r.eur * it.qty;
    if (r.approx) approx += it.qty;
    const p = rawPrices(it.id);
    if (p.tcgMarket != null) usd += p.tcgMarket * it.qty;
    else usdMissing += it.qty;
  }
  return { eur, usd, usdMissing, missing, approx, count: lotCount() };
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
        h('div', { class: 'muted' }, `${plural(t.count, 'carte', 'cartes')} · TCGplayer ${fmtUsd(t.usd)}${t.usdMissing ? ` (${plural(t.usdMissing, 'carte', 'cartes')} sans prix TCGplayer)` : ''}`),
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
    archive.length >= MAX_ARCHIVE - 10 ? h('p', { class: 'note' }, `Les ${MAX_ARCHIVE} derniers lots sont gardés : au-delà, le plus ancien est supprimé.`) : null,
    archive.length
      ? h('ul', { class: 'lot-items' }, archive.map((a) =>
          h('li', { class: 'lot-item' },
            h('div', { class: 'li-main' },
              h('div', { class: 'li-name' }, `Lot du ${fmtDate(a.createdAt)}`),
              h('div', { class: 'li-meta' }, `${plural(a.items.reduce((s, x) => s + x.qty, 0), 'carte', 'cartes')} · ${a.totals ? `${fmtEur(a.totals.eur)} à l'archivage` : ''}`),
            ),
            h('button', { class: 'btn', onclick: () => { restoreLot(a.id, lotTotals()); renderLot(); } }, 'Rouvrir'),
            h('button', { class: 'btn danger', 'aria-label': 'Supprimer', onclick: () => { if (confirmDelete()) { deleteArchived(a.id); renderLot(); } } }, '✕'),
          )))
      : null,
  );
}

const confirmDelete = () => window.confirm('Supprimer ce lot archivé ?');

/** Nombre au format français pour le CSV (« 5,00 ») : Excel en français le lit comme un nombre. */
const dec = (v) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(2).replace('.', ','));

function lotRows() {
  const rows = [['numero', 'nom', 'version', 'rarete', 'extension', 'quantite', 'prix_unitaire_eur', 'total_eur', 'source_prix', 'tcgplayer_usd', 'id_tcgplayer', 'id_cardmarket']];
  for (const it of lot.items) {
    const c = state.byId.get(it.id);
    if (!c) continue;
    const r = refPrice(it.id, settings.basis);
    const p = rawPrices(it.id);
    rows.push([c.num, c.name, c.variant, c.rarity, c.setName, it.qty, dec(r.eur), dec(r.eur != null ? r.eur * it.qty : null), r.source === 'tcg' ? 'TCGplayer' : `Cardmarket ${BASES[r.cmBasis || settings.basis].short}${r.approx ? ' (approx.)' : ''}`, dec(p.tcgMarket), c.id, c.cm ?? '']);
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
  renderBar();
  if (stack.at(-1) === 'view-lot') renderLot();
  else if (stack.includes('view-lot')) markDirty('view-lot');
});
onCollection(() => {
  renderBar();
  if (stack.at(-1) === 'view-session') renderSession();
  else if (stack.includes('view-session')) markDirty('view-session');
});

// ------------------------------------------------------------ Session (cartes ajoutées à la collection)
export function sessionTotals(basis = settings.basis) {
  let eur = 0;
  for (const a of session.adds) eur += refPrice(a.id, basis).eur ?? 0;
  return { eur, count: session.adds.length };
}

export function openSession() {
  openView('view-session', renderSession);
}

function renderSession() {
  const body = $('session-body');
  const t = sessionTotals();
  // Une ligne par carte, la plus récemment ajoutée en premier
  const byId = new Map();
  for (const a of session.adds) {
    const e = byId.get(a.id) || { id: a.id, qty: 0, at: 0 };
    e.qty += 1;
    e.at = Math.max(e.at, a.at);
    byId.set(a.id, e);
  }
  const items = [...byId.values()].sort((a, b) => b.at - a.at);
  fill(body,
    h('div', { class: 'lot-head' },
      h('div', {},
        h('div', { class: 'lot-total-big' }, `+${fmtEur(t.eur)}`),
        h('div', { class: 'muted' }, `${plural(t.count, 'carte ajoutée', 'cartes ajoutées')} depuis l'ouverture de l'appli`),
      ),
    ),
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
              h('small', {}, `×${it.qty} ajoutée${it.qty > 1 ? 's' : ''}`),
            ),
            h('button', { class: 'btn', 'aria-label': 'Retirer un exemplaire de ma collection', onclick: () => {
              uncollect(it.id);
              toast(`Retirée de ta collection : ${c.name}`);
            } }, '−'),
          );
        }))
      : h('div', { class: 'empty-state' }, "Aucune carte ajoutée pour l'instant. En mode Collection, vise une carte, vérifie la version, puis tape deux fois sur l'image."),
    h('p', { class: 'note' }, 'Le bouton − retire un exemplaire de ta collection (en cas d\'erreur de version, par exemple).'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary coll', onclick: () => { history.back(); setTimeout(openCollection, 50); } }, 'Voir ma collection'),
      items.length ? h('button', { class: 'btn', onclick: () => { resetSession(); toast('Nouvelle session : compteur remis à zéro'); } }, 'Remettre le compteur à zéro') : null,
    ),
  );
}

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
    h('div', { class: 'field' }, h('label', {}, 'Prix de référence', h('small', {}, 'Le prix en couleur sur l\'écran de scan, celui des totaux (lot, collection) et de l\'export')), basisSel),
    check('vibrate', 'Vibration à la reconnaissance'),
    check('sound', 'Son à l\'ajout', 'Une note pour le lot, deux pour la collection'),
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
