// The statement of one account (fișa contului) in a panel on the right.
// Any page can open it: the balance (click an account), the partners page
// (click a partner's balance). The panel builds itself on first use.

import { api, el, icon, help, sidedAmount, formatDate, formatLei, csvMoney, downloadCsv } from './common.js';

// Signed balance as Saga shows it: amount plus D (debit) or C (credit).

let dialog = null;
let parts = null;
let current = null; // { firm, account, name, from, to, data }

function build() {
  parts = {
    title: el('h2', { id: 'ledger-title', tabindex: '-1' }),
    sub: el('p', { class: 'muted' }),
    from: el('input', { type: 'date', required: true }),
    to: el('input', { type: 'date', required: true }),
    summary: el('div', { class: 'drawer-summary' }),
    table: el('div', { class: 'table-wrap' }),
  };
  const form = el('form', {
    class: 'filters drawer-period',
    onsubmit: (e) => { e.preventDefault(); load(parts.from.value, parts.to.value); },
  }, el('label', {}, 'De la', parts.from), el('label', {}, 'Până la', parts.to),
  el('button', { type: 'submit', class: 'primary' }, 'Arată'),
  el('button', { type: 'button', onclick: exportCsv }, 'Excel'));

  dialog = el('dialog', { class: 'drawer', 'aria-labelledby': 'ledger-title' },
    el('div', { class: 'drawer-head' },
      el('div', {}, parts.title, parts.sub),
      el('button', { type: 'button', class: 'icon-button', 'aria-label': 'Închide fișa', onclick: () => dialog.close() }, icon('close'))),
    form, parts.summary, parts.table);
  // Click on the dimmed backdrop closes the panel too.
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  document.body.append(dialog);
}

async function load(from, to) {
  const { firm, account, name } = current;
  Object.assign(current, { from, to, data: null });
  parts.from.value = from;
  parts.to.value = to;
  parts.sub.textContent = name && name !== account ? name : '';
  parts.summary.replaceChildren();
  parts.table.replaceChildren(el('p', { class: 'muted pad' }, 'Se încarcă…'));
  try {
    const l = await api(`/api/firms/${firm}/ledger/${encodeURIComponent(account)}?from=${from}&to=${to}`);
    current.data = l;
    const box = (label, value) => el('div', {}, el('span', {}, label), el('strong', {}, value));
    parts.summary.replaceChildren(
      box(`Sold la ${formatDate(from)}`, sidedAmount(l.opening)), box('Total debit', formatLei(l.totalDebit)),
      box('Total credit', formatLei(l.totalCredit)), box(`Sold la ${formatDate(to)}`, sidedAmount(l.closing)));
    parts.table.replaceChildren(el('table', {},
      el('thead', {}, el('tr', {},
        el('th', {}, 'Data'), el('th', {}, 'Nota'), el('th', {}, 'Explicație'), el('th', {}, 'Cont coresp.'),
        el('th', { class: 'num' }, 'Debit'), el('th', { class: 'num' }, 'Credit'), el('th', { class: 'num' }, 'Sold', help('side')))),
      el('tbody', {},
        l.movements.length === 0 && el('tr', {}, el('td', { colspan: 7, class: 'muted' }, 'Nicio mișcare în perioada aleasă.')),
        l.movements.map((m) => el('tr', { class: m.validated ? null : 'unvalidated', title: m.validated ? null : 'Notă nevalidată în Saga' },
          el('td', { class: 'nowrap' }, formatDate(m.date)), el('td', {}, m.noteId),
          el('td', { class: 'explanation' }, m.explanation ?? ''), el('td', {}, m.counterAccount ?? ''),
          el('td', { class: 'num' }, m.debit ? formatLei(m.debit) : ''),
          el('td', { class: 'num' }, m.credit ? formatLei(m.credit) : ''),
          el('td', { class: 'num' }, sidedAmount(m.balance))))),
    ));
  } catch (err) {
    parts.table.replaceChildren(el('p', { class: 'status error pad' }, `Eroare: ${err.message}`));
  }
}

function exportCsv() {
  const l = current?.data;
  if (!l) return;
  downloadCsv(`fisa-${l.account}-${l.from}-${l.to}.csv`, [
    ['Data', 'Nota', 'Cont', 'Explicatie', 'Cont corespondent', 'Debit', 'Credit', 'Sold'],
    ['', '', '', 'Sold initial', '', '', '', csvMoney(l.opening)],
    ...l.movements.map((m) => [m.date, m.noteId, m.account, m.explanation ?? '', m.counterAccount ?? '',
      csvMoney(m.debit), csvMoney(m.credit), csvMoney(m.balance)]),
    ['', '', '', 'Total', '', csvMoney(l.totalDebit), csvMoney(l.totalCredit), csvMoney(l.closing)],
  ]);
}

/** Opens the statement of `account` for the period; the period can be changed in the panel. */
export function openLedger({ firm, account, name, from, to }) {
  if (!dialog) build();
  current = { firm, account, name };
  parts.title.textContent = `Fișa contului ${account}`;
  dialog.showModal();
  // Focus the title, not the first button: screen readers announce what opened,
  // and no button looks "pressed" (the old panel highlighted Excel).
  parts.title.focus();
  load(from, to);
}
