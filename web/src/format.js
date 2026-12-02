const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
// « 6,69 $ » plutôt que « 6,69 $US » : plus court, et le contexte (TCGplayer) lève l'ambiguïté.
const usd = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' });
const pctFmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const monthYearFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export const fmtEur = (v) => (v == null || !Number.isFinite(v) ? '-' : eur.format(v));
export const fmtUsd = (v) => (v == null || !Number.isFinite(v) ? '-' : usd.format(v));
export const fmtPct = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${pctFmt.format(Math.abs(v * 100))} %`;
export const fmtDay = (epochDay) => dateFmt.format(new Date(epochDay * 86_400_000));
export const fmtMonth = (epochDay, withYear) => (withYear ? monthYearFmt : monthFmt).format(new Date(epochDay * 86_400_000));
/** Date ISO, y compris avec un fuseau sans deux-points (« +0100 ») ; null si illisible. */
export const parseIso = (iso) => {
  if (!iso) return null;
  const d = new Date(String(iso).replace(/(\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? null : d;
};
export const fmtDate = (iso) => {
  if (!iso) return '-';
  const d = parseIso(iso);
  return d ? dateFmt.format(d) : String(iso).slice(0, 10);
};
const shortFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const fmtShortDate = (iso) => {
  const d = parseIso(iso);
  return d ? shortFmt.format(d) : '';
};
export const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
export const todayEpochDay = () => Math.floor(Date.now() / 86_400_000);

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Petit utilitaire de création d'éléments. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
