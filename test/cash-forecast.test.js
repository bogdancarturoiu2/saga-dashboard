// Cash forecast on a made-up firm: bank and cash desk, client and supplier
// invoices by due date, taxes from prepared declarations.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRM, makeFirm } from './fixtures.js';
import { getCashForecast } from '../accounting/cash-forecast.js';
import { createApp } from '../app.js';

// Bank 1000 lei + cash desk 200 lei. Clients: 300 due 10 March, 100 already
// late (due 1 Feb). Suppliers: 800 due 5 March, 50 already late. D112 of
// 400 lei due 25 March; one due 25 May (outside 30 days).
function setup() {
  const db = makeFirm([
    [1, '2026-01-05', '5121', '1012', 1000],
    [2, '2026-01-06', '5311', '5121', 200],
    [2, '2026-01-06', '5121', '1012', 200],
    [3, '2026-01-20', '4111.00001', '704', 400],
    [4, '2026-01-25', '628', '401.00001', 850],
  ]);
  const doc = db.prepare(`INSERT INTO vat_documents (firm_code, journal, saga_id, number, date, due_date, cash_vat,
                          partner_code, partner_name, account, base, vat, total, unpaid)
                          VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, 0, ?, ?)`);
  doc.run(FIRM, 'sales', 1, 'V1', '2026-01-20', '2026-03-10', 'C1', 'CLIENT SRL', '4111.00001', 30000, 30000);
  doc.run(FIRM, 'sales', 2, 'V2', '2026-01-20', '2026-02-01', 'C1', 'CLIENT SRL', '4111.00001', 10000, 10000);
  doc.run(FIRM, 'purchases', 1, 'F1', '2026-01-25', '2026-03-05', 'F1', 'FURNIZOR SRL', '401.00001', 80000, 80000);
  doc.run(FIRM, 'purchases', 2, 'F2', '2026-01-25', '2026-02-10', 'F1', 'FURNIZOR SRL', '401.00001', 5000, 5000);
  const decl = db.prepare('INSERT INTO declarations (firm_code, form, period, due_date, amount) VALUES (?, ?, ?, ?, ?)');
  decl.run(FIRM, 'D112', '2026-02', '2026-03-25', 40000);
  decl.run(FIRM, 'D112', '2026-04', '2026-05-25', 40000);
  return db;
}

test('starts from bank + cash desk; late supplier invoices are due today, late clients left out', () => {
  const f = getCashForecast(setup(), FIRM, '2026-03-01', { days: 30 });
  assert.equal(f.cash.total, 120000);
  assert.deepEqual(f.cash.accounts.map((a) => [a.account, a.balance]), [['5121', 100000], ['5311', 20000]]);
  assert.deepEqual(f.movements.map((m) => [m.date, m.type, m.source, m.amount]), [
    ['2026-03-01', 'out', 'supplier', 5000],
    ['2026-03-05', 'out', 'supplier', 80000],
    ['2026-03-10', 'in', 'client', 30000],
    ['2026-03-25', 'out', 'tax', 40000],
  ]);
  assert.deepEqual(f.lateClientsLeftOut, { amount: 10000, documents: 1 });
  assert.deepEqual(f.totals, { in: 30000, out: 125000, end: 25000 });
  // 1200 - 50 - 800 = 350 on 5 March, +300 = 650, - 400 taxes = 250 on 25 March: the lowest.
  assert.deepEqual(f.lowest, { date: '2026-03-25', balance: 25000 });
  assert.equal(f.series.length, 31);
  assert.equal(f.series.at(-1).balance, 25000);
});

test('late clients can be counted as paid today', () => {
  const f = getCashForecast(setup(), FIRM, '2026-03-01', { days: 30, lateClients: 'today' });
  assert.equal(f.movements[0].type, 'in'); // money in before money out on the same day
  assert.equal(f.totals.in, 40000);
  assert.equal(f.lateClientsLeftOut.amount, 0);
});

test('rejects bad options', () => {
  assert.throws(() => getCashForecast(setup(), FIRM, '2026-03-01', { days: 0 }), RangeError);
  assert.throws(() => getCashForecast(setup(), FIRM, '2026-03-01', { lateClients: 'maybe' }), RangeError);
});

test('API: forecast for 30 days, 400 without days', async () => {
  const db = setup();
  const server = createApp(() => db, { today: () => '2026-03-01' }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}/api/firms/${FIRM}/cash-forecast`;
  try {
    assert.equal((await (await fetch(`${base}?days=30`)).json()).totals.end, 25000);
    assert.equal((await fetch(base)).status, 400);
    assert.equal((await fetch(`${base}?days=30&lateClients=x`)).status, 400);
  } finally {
    server.close();
  }
});
