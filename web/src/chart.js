// Courbe de prix en SVG, sans dépendance : un seul axe (€), lignes fines, grille discrète,
// réticule + infobulle au survol / au toucher.
import { fmtDay, fmtEur, fmtMonth } from './format.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

function niceTicks(min, max, count = 4) {
  if (min === max) {
    const d = Math.abs(min) * 0.1 || 1;
    min -= d;
    max += d;
  }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}

function valueAt(points, day) {
  let v = null;
  for (const [d, x] of points) {
    if (d > day) break;
    v = x;
  }
  return v;
}

/**
 * @param {HTMLElement} wrap  conteneur (position: relative)
 * @param {{key:string,label:string,color:string,points:[number,number][]}[]} series  valeurs en €
 * @param {number|null} days  fenêtre affichée (null = tout)
 */
export function drawChart(wrap, series, days) {
  wrap.innerHTML = '';
  const visible = series.filter((s) => s.points.length);
  if (!visible.length) {
    wrap.append(Object.assign(document.createElement('div'), { className: 'chart-empty', textContent: "Pas encore d'historique pour cette carte sur cette période." }));
    return;
  }
  const W = Math.max(260, wrap.clientWidth || 320);
  const H = 210;
  const pad = { l: 52, r: 12, t: 10, b: 24 };
  const allDays = visible.flatMap((s) => s.points.map((p) => p[0]));
  const end = Math.max(...allDays);
  // La fenêtre ne remonte pas avant le premier point : une carte sortie il y a deux semaines
  // occupe toute la largeur au lieu d'être tassée à droite d'un axe de six mois vide.
  const first = Math.min(...allDays);
  const start = days ? Math.max(end - days, first) : first;
  // Points dans la fenêtre, avec la valeur au bord gauche pour la continuité
  const clipped = visible.map((s) => {
    const inside = s.points.filter((p) => p[0] >= start);
    const before = valueAt(s.points, start);
    const pts = before != null && (!inside.length || inside[0][0] > start) ? [[start, before], ...inside] : inside;
    return { ...s, pts };
  }).filter((s) => s.pts.length);
  if (!clipped.length) {
    drawChart(wrap, [], days);
    return;
  }
  const vals = clipped.flatMap((s) => s.pts.map((p) => p[1]));
  const { lo, hi, ticks } = niceTicks(Math.min(...vals), Math.max(...vals), 4);
  const x = (d) => pad.l + ((d - start) / Math.max(1, end - start)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Évolution du prix' });
  const grid = el('g', { class: 'grid' });
  const axis = el('g', { class: 'axis' });
  for (const t of ticks) {
    grid.append(el('line', { x1: pad.l, x2: W - pad.r, y1: y(t), y2: y(t) }));
    const tx = el('text', { x: pad.l - 6, y: y(t) + 4, 'text-anchor': 'end' });
    tx.textContent = fmtEur(t).replace(/,00\s/, ' ');
    axis.append(tx);
  }
  // Graduations de temps : au plus ~5 étiquettes
  const span = end - start;
  const stepMonths = span <= 40 ? 0 : span <= 200 ? 1 : span <= 400 ? 2 : span <= 800 ? 4 : 6;
  if (stepMonths === 0) {
    // Au plus 4 intervalles, jamais deux étiquettes pour le même jour (historique de 1 ou 2 jours)
    const n = Math.min(4, Math.round(span));
    for (let i = 0; i <= n; i++) {
      const d = n ? Math.round(start + (span * i) / n) : start;
      const tx = el('text', { x: x(d), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === n ? 'end' : 'middle' });
      tx.textContent = fmtDay(d).replace(/\s\d{4}$/, '');
      axis.append(tx);
    }
  } else {
    const d0 = new Date(start * 86_400_000);
    let m = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1));
    while (m.getTime() / 86_400_000 <= end) {
      const d = Math.round(m.getTime() / 86_400_000);
      if (m.getUTCMonth() % stepMonths === 0 && x(d) > pad.l + 14 && x(d) < W - pad.r - 14) {
        const tx = el('text', { x: x(d), y: H - 6, 'text-anchor': 'middle' });
        tx.textContent = fmtMonth(d, m.getUTCMonth() === 0 || stepMonths >= 4);
        axis.append(tx);
      }
      m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
    }
  }
  svg.append(grid, axis);

  const lines = el('g', { class: 'series' });
  for (const s of clipped) {
    const d = s.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
    lines.append(el('path', { d, stroke: s.color }));
    const last = s.pts[s.pts.length - 1];
    lines.append(el('circle', { class: 'dot', cx: x(last[0]), cy: y(last[1]), r: 4, fill: s.color }));
  }
  svg.append(lines);

  // Réticule + infobulle
  const cross = el('line', { class: 'cross', y1: pad.t, y2: H - pad.b, visibility: 'hidden' });
  const hoverDots = clipped.map((s) => el('circle', { class: 'dot', r: 4, fill: s.color, visibility: 'hidden' }));
  const hit = el('rect', { x: pad.l, y: 0, width: W - pad.l - pad.r, height: H, fill: 'transparent' });
  svg.append(cross, ...hoverDots, hit);
  wrap.append(svg);
  const tip = Object.assign(document.createElement('div'), { className: 'tip', hidden: true });
  wrap.append(tip);

  const show = (clientX) => {
    const box = svg.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * W;
    const day = Math.round(start + ((px - pad.l) / (W - pad.l - pad.r)) * (end - start));
    const dd = Math.max(start, Math.min(end, day));
    cross.setAttribute('x1', x(dd));
    cross.setAttribute('x2', x(dd));
    cross.setAttribute('visibility', 'visible');
    const rows = [];
    clipped.forEach((s, i) => {
      const v = valueAt(s.pts, dd);
      const dot = hoverDots[i];
      if (v == null) {
        dot.setAttribute('visibility', 'hidden');
        return;
      }
      dot.setAttribute('cx', x(dd));
      dot.setAttribute('cy', y(v));
      dot.setAttribute('visibility', 'visible');
      rows.push(`<div class="row"><span class="sw" style="background:${s.color}"></span>${s.label} <strong>${fmtEur(v)}</strong></div>`);
    });
    tip.innerHTML = `<div class="muted">${fmtDay(dd)}</div>${rows.join('')}`;
    tip.hidden = false;
    // Infobulle dans la zone du graphique, à côté du réticule (à droite, ou à gauche si ça déborde)
    const tx = (x(dd) / W) * box.width;
    const tw = tip.offsetWidth;
    const right = tx + 12;
    tip.style.left = `${right + tw <= box.width ? right : Math.max(0, tx - 12 - tw)}px`;
    tip.style.top = `${(pad.t / H) * box.height}px`;
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    hoverDots.forEach((d) => d.setAttribute('visibility', 'hidden'));
    tip.hidden = true;
  };
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('pointerdown', (e) => show(e.clientX));
  hit.addEventListener('pointerleave', hide);
  hit.addEventListener('pointercancel', hide);
}

/** Mini-courbe (sans axes) pour le bandeau du haut. */
export function drawSpark(svg, points) {
  svg.innerHTML = '';
  if (!points || points.length < 2) return;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const X = (d) => ((d - x0) / Math.max(1, x1 - x0)) * 118 + 1;
  const Y = (v) => 26 - ((v - y0) / (y1 - y0 || 1)) * 24;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
  svg.append(el('path', { d }));
}
