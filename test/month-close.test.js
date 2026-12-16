// Month-close checklist on small made-up firms: one case per check, plus the
// traps found in real data (stock bought on 371.00 and sold from 371, quarterly
// VAT, a few lei of rounding left on clearing accounts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRM, makeFirm } from './fixtures.js';
import { getMonthClose } from '../accounting/month-close.js';

const check = (db, month, id) => getMonthClose(db, FIRM, month).checks.find((c) => c.id === id);
function withTypes(db, types) {
  const add = db.prepare('INSERT INTO accounts (firm_code, account, name, type) VALUES (?, ?, ?, ?)');
  for (const [account, name, type] of types) add.run(FIRM, account, name, type);
  return db;
}

test('closing: a month with revenue or expenses must have its note into 121 (or 121.1)', () => {
  const db = makeFirm([
    [1, '2026-01-10', '4111', '704', 100],
    [2, '2026-01-31', '704', '121.1', 100],
    [3, '2026-02-10', '4111', '704', 100],
  ]);
  assert.equal(check(db, '2026-01', 'closing').level, 'good');
  assert.equal(check(db, '2026-02', 'closing').level, 'warning');
  assert.equal(check(db, '2026-03', 'closing').level, 'na');
});

test('VAT: 4426 / 4427 left open is flagged, but only at the end of the VAT period', () => {
  const db = makeFirm([
    [1, '2026-01-10', '4111', '4427', 19],
    [2, '2026-02-10', '4111', '4427', 19],
  ]);
  assert.equal(check(db, '2026-01', 'vat').level, 'warning');
  assert.deepEqual(check(db, '2026-01', 'vat').items.map((i) => i.account), ['4427']);
  // Quarterly payer (last two D300 three months apart): January is mid-quarter.
  const add = db.prepare("INSERT INTO declarations (firm_code, form, period) VALUES (?, 'D300', ?)");
  add.run(FIRM, '2025-09');
  add.run(FIRM, '2025-12');
  assert.equal(check(db, '2026-01', 'vat').level, 'na');
  assert.equal(check(db, '2026-03', 'vat').level, 'warning');
});

test('VAT: a firm without VAT entries has nothing to settle', () => {
  assert.equal(check(makeFirm([[1, '2026-01-10', '5311', '704', 100]]), '2026-01', 'vat').level, 'na');
});

test('goods sold without their cost: the "descărcare de gestiune" is missing', () => {
  const db = makeFirm([
    [1, '2026-01-10', '4111', '707', 500],
    [2, '2026-01-31', '607', '371', 300],
    [3, '2026-02-10', '4111', '707', 400],
  ]);
  assert.equal(check(db, '2026-01', 'goods').level, 'good');
  assert.equal(check(db, '2026-02', 'goods').level, 'warning');
  assert.equal(check(db, '2026-02', 'goods').amount, 40000);
});

test('salaries: missing this month after last month, or booked without contributions', () => {
  const db = makeFirm([
    [1, '2026-01-31', '641', '421', 4000],
    [2, '2026-01-31', '421', '4315', 1000],
    [3, '2026-03-31', '641', '421', 4000],
  ]);
  assert.equal(check(db, '2026-01', 'salaries').level, 'good');
  assert.equal(check(db, '2026-02', 'salaries').level, 'warning'); // January had salaries, February none
  assert.equal(check(db, '2026-03', 'salaries').level, 'bad'); // salaries without 431 / 436 / 444
  // Two months without payroll is still a warning, naming the last payroll month.
  const may = check(db, '2026-05', 'salaries');
  assert.deepEqual([may.level, may.lastMonth], ['warning', '2026-03']);
  assert.equal(check(db, '2026-07', 'salaries').level, 'na'); // nothing for 3 months: no employees
});

test('cash: negative on any day is bad, even if the month ends positive', () => {
  const db = makeFirm([
    [1, '2026-01-05', '5311', '1012', 100],
    [2, '2026-02-03', '401', '5311', 150], // paid before the money came in
    [3, '2026-02-20', '5311', '4111', 200],
  ]);
  assert.equal(check(db, '2026-01', 'cash').level, 'good');
  const feb = check(db, '2026-02', 'cash');
  assert.deepEqual([feb.level, feb.date, feb.amount], ['bad', '2026-02-03', -5000]);
});

test('stock: judged per synthetic account, so buying on 371.00 and selling from 371 is fine', () => {
  const types = [['371', 'MARFURI', 'A'], ['371.00', 'MARFURI', 'A'], ['378', 'ADAOS', 'B']];
  const mixed = withTypes(makeFirm([
    [1, '2026-01-05', '371.00', '401', 1000],
    [2, '2026-01-20', '607', '371', 600],
    [3, '2026-01-20', '371', '378', -50], // 378 has a credit balance: normal, not an asset
  ]), types);
  assert.equal(check(mixed, '2026-01', 'stock').level, 'good');
  const short = withTypes(makeFirm([
    [1, '2026-01-05', '371.00', '401', 100],
    [2, '2026-01-20', '607', '371', 600],
  ]), types);
  const stock = check(short, '2026-01', 'stock');
  assert.deepEqual([stock.level, stock.items[0].account, stock.items[0].amount], ['bad', '371', -50000]);
});

test('bank below zero, 473 left open; a few lei of rounding are ignored', () => {
  const db = makeFirm([
    [1, '2026-01-05', '401', '5121.01', 300],
    [2, '2026-01-06', '473', '5121.02', 5], // 5 lei: rounding, under the 10 lei tolerance
    [3, '2026-01-07', '5121.02', '4111', 500],
  ]);
  const bank = check(db, '2026-01', 'bank');
  assert.deepEqual([bank.level, bank.items.map((i) => i.account)], ['warning', ['5121.01']]);
  assert.equal(check(db, '2026-01', 'pending').level, 'good');
  const db2 = makeFirm([[1, '2026-01-06', '473', '5121', 500], [2, '2026-01-07', '5121', '1012', 1000]]);
  assert.equal(check(db2, '2026-01', 'pending').level, 'warning');
});

test('suppliers paid too much and clients who overpaid are information, not problems', () => {
  const db = makeFirm([
    [1, '2026-01-05', '401.00001', '5121', 300],
    [2, '2026-01-06', '5121', '4111.00001', 200],
    [3, '2026-01-07', '5121', '1012', 1000],
  ]);
  const r = getMonthClose(db, FIRM, '2026-01');
  assert.equal(r.checks.find((c) => c.id === 'suppliers').level, 'info');
  assert.equal(r.checks.find((c) => c.id === 'clients').level, 'info');
  assert.equal(r.counts.warning + r.counts.bad, 0); // info never counts as a problem
});

test('unvalidated notes are counted per note: Saga marks only the header line', () => {
  const db = makeFirm([
    [1, '2026-01-31', '121', '%', 100],
    [1, '2026-01-31', '', '628', 100],
    [2, '2026-01-31', '628', '5311', 50],
  ]);
  db.exec(`UPDATE entries SET validated = 0 WHERE debit_account = '' OR note_id = 2`);
  assert.equal(check(db, '2026-01', 'validation').count, 1); // note 2 only; note 1 has its header validated
});
