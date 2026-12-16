// A table whose headers sort it. Used where lists get long (partners, open
// invoices): click a header to sort, click again to reverse.
//
// columns: [{ key, title, value: (row) => sortable value, cell: (row) => <td>, numeric, optional }]
// optional columns hide on narrower screens (see .optional in style.css).

import { el } from './common.js';

export function sortableTable({ columns, rows, sort, onSort, rowAttrs = () => ({}), empty = 'Nimic de arătat.', foot = null }) {
  const column = columns.find((c) => c.key === sort.key) ?? columns[0];
  const sorted = [...rows].sort((a, b) => {
    const x = column.value(a);
    const y = column.value(b);
    // Rows without a value go last whichever way we sort.
    if (x === null || x === undefined || y === null || y === undefined) return (x == null) - (y == null);
    return (typeof x === 'string' ? x.localeCompare(y, 'ro') : x - y) * sort.dir;
  });

  const header = (c) => el('th', {
    class: [c.numeric && 'num', c.optional && 'optional'].filter(Boolean).join(' ') || null,
    'aria-sort': sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : null,
  }, c.value ? el('button', {
    type: 'button', class: 'sort',
    // Numbers start from the largest: "who owes the most" is the usual question.
    onclick: () => onSort(sort.key === c.key ? { key: c.key, dir: -sort.dir } : { key: c.key, dir: c.numeric ? -1 : 1 }),
  }, c.title, el('span', { class: 'arrow', 'aria-hidden': 'true' }, sort.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : '')) : c.title);

  return el('table', {},
    el('thead', {}, el('tr', {}, columns.map(header))),
    el('tbody', {}, sorted.length
      ? sorted.map((r) => el('tr', rowAttrs(r), columns.map((c) => {
        const td = c.cell(r);
        if (c.optional) td.classList.add('optional');
        return td;
      })))
      : el('tr', {}, el('td', { colspan: columns.length, class: 'muted' }, empty))),
    foot);
}
