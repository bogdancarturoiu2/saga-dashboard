// Tasks ("Azi" on the home page and the menu badges) on a made-up firm.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRM, makeFirm } from './fixtures.js';
import { getFirmTasks, badgesOf } from '../accounting/tasks.js';
import { createApp } from '../app.js';

// Salaries in April and May 2026; D112 for April prepared, May not yet
// (due 25 June). One client invoice of 500 lei due 1 Feb, never paid.
function setup() {
  const db = makeFirm([
    [1, '2026-01-20', '4111.00001', '704', 500],
    [2, '2026-04-28', '641', '421', 1000],
    [3, '2026-05-28', '641', '421', 1000],
  ]);
  db.exec(`UPDATE firms SET backup_date = '2026-06-18T10:00:00'`);
  db.prepare('INSERT INTO declarations (firm_code, form, period, due_date, amount) VALUES (?, ?, ?, ?, ?)')
    .run(FIRM, 'D112', '2026-04', '2026-05-25', 1000);
  db.prepare("INSERT INTO partners (firm_code, kind, code, name, cui, account) VALUES (?, 'client', 'C1', 'CLIENT SRL', '111', '4111.00001')").run(FIRM);
  db.prepare(`INSERT INTO vat_documents (firm_code, journal, saga_id, number, date, due_date, cash_vat,
              partner_code, partner_name, account, base, vat, total, unpaid)
              VALUES (?, 'sales', 1, 'V1', '2026-01-20', '2026-02-01', 0, 'C1', 'CLIENT SRL', '4111.00001', 0, 0, 50000, 50000)`).run(FIRM);
  return db;
}

test('a declaration due within a week, and a client more than 90 days late', () => {
  const tasks = getFirmTasks(setup(), FIRM, '2026-06-20');
  // (Q1 D100 is missing too: January had entries and nothing was prepared.)
  assert.equal(tasks.find((t) => t.title.startsWith('D100')).level, 'bad');
  const d112 = tasks.find((t) => t.title.startsWith('D112'));
  assert.equal(d112.level, 'warning');
  assert.match(d112.title, /^D112 pentru mai 2026: termen în 5 zile$/);
  const late = tasks.find((t) => t.kind === 'receivables');
  assert.equal(late.amount, 50000);
  // The link opens Scadențe on exactly the invoices due more than 90 days ago.
  assert.equal(late.href, '/open-items.html?firm=9999&side=receivables&to=2026-03-21');
});

test('a missed deadline is urgent; nothing late yet means no receivables task', () => {
  const tasks = getFirmTasks(setup(), FIRM, '2026-06-26');
  assert.equal(tasks.find((t) => t.title.startsWith('D112')).level, 'bad');
  assert.equal(getFirmTasks(setup(), FIRM, '2026-04-01').some((t) => t.kind === 'receivables'), false);
});

test('late clients are not a task when invoices disagree with the ledger', () => {
  const db = setup();
  db.prepare("UPDATE vat_documents SET unpaid = 900000").run();
  assert.equal(getFirmTasks(db, FIRM, '2026-06-20').some((t) => t.kind === 'receivables'), false);
});

test('badges count what waits per page, worst level wins, "keep an eye on" left out', () => {
  assert.deepEqual(badgesOf([
    { page: 'invoices', level: 'warning', count: 4 },
    { page: 'invoices', level: 'info', count: 40 },
    { page: 'declarations', level: 'warning', count: 1 },
    { page: 'declarations', level: 'bad', count: 1 },
    { page: 'overview', level: 'info', count: 1 },
  ]), { invoices: { count: 4, level: 'warning' }, declarations: { count: 2, level: 'bad' } });
});

test('API: today lists every firm\'s tasks; badges per firm', async () => {
  const db = setup();
  const server = createApp(() => db, { today: () => '2026-06-20' }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}/api/firms`;
  try {
    const today = await (await fetch(`${base}/today`)).json();
    assert.equal(today.today, '2026-06-20');
    assert.ok(today.tasks.every((t) => t.firmCode === FIRM && t.firmName === 'DEMO EXEMPLU SRL' && t.href));
    const badges = await (await fetch(`${base}/${FIRM}/badges`)).json();
    assert.deepEqual(badges['open-items'], { count: 1, level: 'warning' });
    assert.equal((await fetch(`${base}/0000/badges`)).status, 404);
  } finally {
    server.close();
  }
});

test('month to close: the last month with entries, never the month still running', async () => {
  const { monthToClose } = await import('../accounting/tasks.js');
  assert.equal(monthToClose('2026-10-31', '2026-12-16'), '2026-10');
  assert.equal(monthToClose('2026-12-10', '2026-12-16'), '2026-11'); // December is not over
});

test('month-close problems become one task linking to the checklist', () => {
  const db = makeFirm([
    [1, '2026-10-10', '4111', '707', 500], // goods sold, no cost, month not closed
  ]);
  const t = getFirmTasks(db, FIRM, '2026-12-16').find((x) => x.kind === 'closing');
  assert.equal(t.level, 'warning');
  assert.equal(t.count, 2);
  assert.match(t.title, /octombrie 2026: 2 verificări/);
  assert.equal(t.href, '/close.html?firm=9999&month=2026-10');
});
