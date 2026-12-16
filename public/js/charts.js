// Two small hand-made SVG charts, no chart library: a column chart for
// revenue vs expenses, and a sparkline for indicator trends.
// Chart rules followed: thin bars (<= 24px) with a 4px rounded top and a square
// base, one y axis, a legend, a hover/focus tooltip, and a table view
// (the orange series is below 3:1 contrast on white, so values must also be
// reachable as text).

import { el, formatLei, formatMonth } from './common.js';

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// Round tick step (1, 2, 5 × 10^n) so the axis reads 0 / 50 mii / 100 mii.
function niceStep(range, targetTicks = 4) {
  const raw = range / targetTicks;
  const pow = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw);
}
const compact = new Intl.NumberFormat('ro-RO', { notation: 'compact', maximumFractionDigits: 1 });

// Column with a rounded data end and a square end on the baseline.
function columnPath(x, w, yBase, yValue) {
  const r = Math.min(4, w / 2, Math.abs(yBase - yValue));
  if (yValue <= yBase) { // grows up
    return `M${x},${yBase} V${yValue + r} Q${x},${yValue} ${x + r},${yValue} H${x + w - r} Q${x + w},${yValue} ${x + w},${yValue + r} V${yBase} Z`;
  }
  return `M${x},${yBase} V${yValue - r} Q${x},${yValue} ${x + r},${yValue} H${x + w - r} Q${x + w},${yValue} ${x + w},${yValue - r} V${yBase} Z`;
}

/**
 * @param months [{ month: 'YYYY-MM', revenue, expenses, profit }] in bani
 */
export function revenueExpenseChart(months) {
  const W = 1140, H = 300, left = 56, right = 8, top = 12, bottom = 28;
  const plotW = W - left - right, plotH = H - top - bottom;

  const values = months.flatMap((m) => [m.revenue, m.expenses]);
  const step = niceStep(Math.max(...values, 0) - Math.min(...values, 0));
  const max = Math.ceil(Math.max(...values, 0) / step) * step || step;
  const min = Math.floor(Math.min(...values, 0) / step) * step;
  const y = (v) => top + ((max - v) / (max - min)) * plotH;

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': 'Venituri și cheltuieli pe ultimele 12 luni. Valorile sunt și în tabel.' });

  for (let v = min; v <= max; v += step) {
    root.append(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v),
      stroke: v === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }));
    const label = svg('text', { x: left - 8, y: y(v) + 4, 'text-anchor': 'end' });
    label.textContent = compact.format(v / 100);
    root.append(label);
  }

  const band = plotW / months.length;
  const barW = Math.min(24, (band - 10) / 2);
  const wrap = el('div', { class: 'chart' });
  const tip = el('div', { class: 'tooltip', hidden: true });

  months.forEach((m, i) => {
    const x0 = left + i * band + (band - (barW * 2 + 2)) / 2;
    // 2px surface gap between the two touching columns.
    root.append(svg('path', { d: columnPath(x0, barW, y(0), y(m.revenue)), fill: 'var(--series-1)' }));
    root.append(svg('path', { d: columnPath(x0 + barW + 2, barW, y(0), y(m.expenses)), fill: 'var(--series-2)' }));

    const label = svg('text', { x: left + i * band + band / 2, y: H - 8, 'text-anchor': 'middle' });
    label.textContent = i === 0 || m.month.endsWith('-01') ? formatMonth(m.month) : formatMonth(m.month, false);
    root.append(label);

    // The hit target is the whole month band, not the thin bars.
    const hit = svg('rect', { class: 'band', x: left + i * band, y: top, width: band, height: plotH,
      fill: 'transparent', tabindex: 0,
      'aria-label': `${formatMonth(m.month)}: venituri ${formatLei(m.revenue)} lei, cheltuieli ${formatLei(m.expenses)} lei, rezultat ${formatLei(m.profit)} lei` });
    const show = () => {
      tip.replaceChildren(
        el('div', {}, formatMonth(m.month)),
        el('div', {}, el('span', { class: 'key', style: '--swatch: var(--series-1)' }), el('strong', {}, formatLei(m.revenue)), ' venituri'),
        el('div', {}, el('span', { class: 'key', style: '--swatch: var(--series-2)' }), el('strong', {}, formatLei(m.expenses)), ' cheltuieli'),
        el('div', {}, el('strong', {}, formatLei(m.profit)), m.profit < 0 ? ' pierdere' : ' profit'),
      );
      tip.hidden = false;
      const pct = (left + i * band + band / 2) / W;
      tip.style.left = `calc(${pct * 100}% ${pct > 0.6 ? '- 190px' : '+ 12px'})`;
      tip.style.top = '8px';
    };
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', () => { tip.hidden = true; });
    hit.addEventListener('blur', () => { tip.hidden = true; });
    root.append(hit);
  });

  wrap.append(root, tip);
  return wrap;
}

export function revenueExpenseTable(months) {
  return el('div', { class: 'table-wrap' }, el('table', {},
    el('thead', {}, el('tr', {},
      el('th', {}, 'Luna'), el('th', { class: 'num' }, 'Venituri'),
      el('th', { class: 'num' }, 'Cheltuieli'), el('th', { class: 'num' }, 'Rezultat'))),
    el('tbody', {}, months.map((m) => el('tr', {},
      el('td', {}, formatMonth(m.month)), el('td', { class: 'num' }, formatLei(m.revenue)),
      el('td', { class: 'num' }, formatLei(m.expenses)), el('td', { class: 'num' }, formatLei(m.profit))))),
  ));
}

// Trend line for a stat tile: de-emphasized line, current month as an accent dot.
/**
 * Small trend line. With `labels` (one per point) each month gets an invisible
 * hover target whose tooltip reads e.g. "mar 2026: 12.345 lei".
 */
export function sparkline(points, labels = null) {
  const W = 240, H = 36, pad = 5;
  const known = points.filter((p) => p !== null && p !== undefined);
  const root = svg('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  if (known.length < 2) return root;
  const lo = Math.min(...known), hi = Math.max(...known);
  const x = (i) => pad + (i / (points.length - 1)) * (W - 2 * pad);
  const y = (v) => (hi === lo ? H / 2 : pad + ((hi - v) / (hi - lo)) * (H - 2 * pad));
  if (lo < 0 && hi > 0) {
    root.append(svg('line', { x1: pad, x2: W - pad, y1: y(0), y2: y(0), stroke: 'var(--grid)', 'stroke-width': 1 }));
  }
  const coords = points.map((v, i) => (v === null || v === undefined ? null : `${x(i)},${y(v)}`)).filter(Boolean);
  // A faint area under the line makes the trend readable at a glance; only when
  // there are no gaps, otherwise the area would bridge months with no value.
  if (coords.length === points.length) {
    const base = lo < 0 && hi > 0 ? y(0) : H - pad;
    root.append(svg('path', { d: `M${x(0)},${base} L${coords.join(' L')} L${x(points.length - 1)},${base} Z`,
      fill: 'var(--accent)', 'fill-opacity': 0.08 }));
  }
  root.append(svg('polyline', { points: coords.join(' '), fill: 'none', stroke: 'var(--text-2)',
    'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  const last = points.length - 1;
  if (points[last] !== null && points[last] !== undefined) {
    root.append(svg('circle', { cx: x(last), cy: y(points[last]), r: 4, fill: 'var(--accent)',
      stroke: 'var(--surface)', 'stroke-width': 2 }));
  }
  if (labels) {
    root.removeAttribute('aria-hidden');
    root.setAttribute('role', 'img');
    const step = (W - 2 * pad) / Math.max(points.length - 1, 1);
    points.forEach((v, i) => {
      // Hit target as wide as the month, taller than the line: easy to find.
      const hit = svg('rect', { x: x(i) - step / 2, y: 0, width: step, height: H, fill: 'transparent' });
      const title = svg('title');
      title.textContent = labels[i];
      hit.append(title);
      root.append(hit);
    });
  }
  return root;
}

/**
 * Cash forecast: the balance day by day as a step line (money moves on a day,
 * then stays put). Below zero the line turns red: that is the one thing the
 * chart must make impossible to miss. The lowest day is marked and labelled.
 * @param series [{ date, in, out, balance }] in bani, one per day
 * @param start  the balance before the first day's movements: the line starts
 *               there, so a big first-day drop (late bills paid now) shows.
 */
export function cashChart(series, lowest, start) {
  const W = 1140, H = 280, left = 64, right = 16, top = 22, bottom = 28;
  const plotW = W - left - right, plotH = H - top - bottom;
  const values = [start, ...series.map((d) => d.balance)];
  const step = niceStep(Math.max(...values, 0) - Math.min(...values, 0));
  const max = Math.ceil(Math.max(...values, 0) / step) * step || step;
  const min = Math.floor(Math.min(...values, 0) / step) * step;
  const y = (v) => top + ((max - v) / (max - min)) * plotH;
  const dx = plotW / series.length;
  const x = (i) => left + i * dx;

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `Soldul estimat zi de zi. Cel mai jos: ${formatLei(lowest.balance)} lei pe ${lowest.date.split('-').reverse().join('.')}. Mișcările sunt și în tabel.` });

  for (let v = min; v <= max; v += step) {
    root.append(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v),
      stroke: v === 0 ? 'var(--text-3)' : 'var(--grid)', 'stroke-width': v === 0 ? 1.5 : 1 }));
    const label = svg('text', { x: left - 8, y: y(v) + 4, 'text-anchor': 'end' });
    label.textContent = compact.format(v / 100);
    root.append(label);
  }

  // Step path: flat through each day, a vertical jump where the balance changes.
  let d = `M${x(0)},${y(start)}`;
  series.forEach((p, i) => { d += ` V${y(p.balance)} H${x(i + 1)}`; });
  const area = `${d} V${y(0)} H${x(0)} Z`;
  // Two clip regions split at zero: same path, blue above, red below.
  const id = `cash-${Math.random().toString(36).slice(2, 8)}`;
  const defs = svg('defs');
  const above = svg('clipPath', { id: `${id}-up` });
  above.append(svg('rect', { x: 0, y: 0, width: W, height: y(0) }));
  const below = svg('clipPath', { id: `${id}-down` });
  below.append(svg('rect', { x: 0, y: y(0), width: W, height: H }));
  defs.append(above, below);
  root.append(defs);
  for (const [clip, color, soft] of [['up', 'var(--accent)', 'var(--accent-soft)'], ['down', 'var(--bad)', 'var(--bad-soft)']]) {
    const g = svg('g', { 'clip-path': `url(#${id}-${clip})` });
    g.append(svg('path', { d: area, fill: soft, opacity: 0.8 }),
      svg('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    root.append(g);
  }

  // Date labels: about eight across, always the first day.
  const every = Math.max(1, Math.ceil(series.length / 8));
  series.forEach((p, i) => {
    if (i % every) return;
    const label = svg('text', { x: x(i) + dx / 2, y: H - 8, 'text-anchor': 'middle' });
    label.textContent = p.date.slice(8, 10) + '.' + p.date.slice(5, 7);
    root.append(label);
  });

  // The lowest day: a marker with a surface ring, and its value written out.
  const li = series.findIndex((p) => p.date === lowest.date);
  if (li >= 0) {
    const cx = x(li) + dx / 2, cy = y(lowest.balance);
    root.append(svg('circle', { cx, cy, r: 5, fill: lowest.balance < 0 ? 'var(--bad)' : 'var(--accent)', stroke: 'var(--surface)', 'stroke-width': 2 }));
    const label = svg('text', { x: cx, y: cy > top + 30 ? cy - 12 : cy + 20, 'text-anchor': li / series.length > 0.8 ? 'end' : 'middle', class: 'chart-note' });
    label.textContent = `cel mai jos: ${compact.format(lowest.balance / 100)}`;
    root.append(label);
  }

  // Crosshair + tooltip; the hit target is the whole day column.
  const wrap = el('div', { class: 'chart' });
  const tip = el('div', { class: 'tooltip', hidden: true });
  const cross = svg('line', { y1: top, y2: top + plotH, stroke: 'var(--axis)', 'stroke-width': 1, visibility: 'hidden' });
  root.append(cross);
  const ro = (iso) => iso.split('-').reverse().join('.');
  series.forEach((p, i) => {
    const hit = svg('rect', { x: x(i), y: top, width: dx, height: plotH, fill: 'transparent' });
    hit.addEventListener('pointerenter', () => {
      cross.setAttribute('x1', x(i) + dx / 2);
      cross.setAttribute('x2', x(i) + dx / 2);
      cross.setAttribute('visibility', 'visible');
      tip.replaceChildren(el('div', {}, ro(p.date)),
        el('div', {}, el('strong', {}, `${formatLei(p.balance)} lei`), ' sold estimat'),
        p.in ? el('div', {}, `+ ${formatLei(p.in)} încasări`) : null,
        p.out ? el('div', {}, `− ${formatLei(p.out)} plăți`) : null);
      tip.hidden = false;
      const pct = (x(i) + dx / 2) / W;
      tip.style.left = `calc(${pct * 100}% ${pct > 0.6 ? '- 200px' : '+ 12px'})`;
      tip.style.top = '8px';
    });
    root.append(hit);
  });
  root.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });

  wrap.append(root, tip);
  return wrap;
}

/**
 * Monthly result: one column per month (up = profit, down = loss) and a line
 * with the result added up since 1 January. Both are lei, so one axis is honest.
 * Profit and loss are one measure with two directions (a diverging pair):
 * blue above zero, orange below, and the words in the legend and tooltip,
 * so the sign never depends on colour alone.
 * @param months [{ month, revenue, expenses, profit }] in bani, only months with data
 */
export function resultChart(months) {
  const W = 1140, H = 300, left = 56, right = 8, top = 16, bottom = 28;
  const plotW = W - left - right, plotH = H - top - bottom;
  let running = 0;
  const cumulative = months.map((m) => (running += m.profit));

  const values = [...months.map((m) => m.profit), ...cumulative, 0];
  const step = niceStep(Math.max(...values) - Math.min(...values));
  const max = Math.ceil(Math.max(...values) / step) * step || step;
  const min = Math.floor(Math.min(...values) / step) * step;
  const y = (v) => top + ((max - v) / (max - min)) * plotH;

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': 'Rezultatul fiecărei luni și rezultatul cumulat de la 1 ianuarie. Valorile sunt și în tabel.' });
  for (let v = min; v <= max; v += step) {
    root.append(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v),
      stroke: v === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }));
    const label = svg('text', { x: left - 8, y: y(v) + 4, 'text-anchor': 'end' });
    label.textContent = compact.format(v / 100);
    root.append(label);
  }

  const band = plotW / months.length;
  const barW = Math.min(28, band - 12);
  const mid = (i) => left + i * band + band / 2;
  const wrap = el('div', { class: 'chart' });
  const tip = el('div', { class: 'tooltip', hidden: true });

  months.forEach((m, i) => {
    root.append(svg('path', { d: columnPath(mid(i) - barW / 2, barW, y(0), y(m.profit)),
      fill: m.profit < 0 ? 'var(--series-2)' : 'var(--series-1)' }));
    const label = svg('text', { x: mid(i), y: H - 8, 'text-anchor': 'middle' });
    label.textContent = formatMonth(m.month, i === 0);
    root.append(label);
  });

  // The running total: a 2px line with a marker per month, drawn over the columns.
  root.append(svg('polyline', { points: cumulative.map((v, i) => `${mid(i)},${y(v)}`).join(' '),
    fill: 'none', stroke: 'var(--text)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  cumulative.forEach((v, i) => root.append(svg('circle', { cx: mid(i), cy: y(v), r: 4,
    fill: 'var(--text)', stroke: 'var(--surface)', 'stroke-width': 2 })));

  months.forEach((m, i) => {
    const word = (v) => (v < 0 ? 'pierdere' : 'profit');
    const hit = svg('rect', { class: 'band', x: left + i * band, y: top, width: band, height: plotH,
      fill: 'transparent', tabindex: 0,
      'aria-label': `${formatMonth(m.month)}: ${word(m.profit)} ${formatLei(m.profit)} lei, cumulat ${formatLei(cumulative[i])} lei` });
    const show = () => {
      tip.replaceChildren(
        el('div', {}, formatMonth(m.month)),
        el('div', {}, formatLei(m.revenue), ' venituri'),
        el('div', {}, formatLei(m.expenses), ' cheltuieli'),
        el('div', {}, el('span', { class: 'key', style: `--swatch: var(${m.profit < 0 ? '--series-2' : '--series-1'})` }),
          el('strong', {}, formatLei(m.profit)), ` ${word(m.profit)} în lună`),
        el('div', {}, el('span', { class: 'key line' }), el('strong', {}, formatLei(cumulative[i])), ` ${word(cumulative[i])} de la 1 ian.`),
      );
      tip.hidden = false;
      const pct = mid(i) / W;
      tip.style.left = `calc(${pct * 100}% ${pct > 0.6 ? '- 230px' : '+ 12px'})`;
      tip.style.top = '8px';
    };
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', () => { tip.hidden = true; });
    hit.addEventListener('blur', () => { tip.hidden = true; });
    root.append(hit);
  });

  wrap.append(root, tip);
  return wrap;
}
