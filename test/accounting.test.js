// Accounting rules on a tiny made-up firm. No real data: these run everywhere,
// including on a fresh clone, and document the Saga quirks we rely on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRM, makeFirm, sample } from './fixtures.js';
import { getBalance } from '../accounting/balance.js';
import { getMonthlyPnl, getPnlDetail } from '../accounting/pnl.js';
import { computeIndicators } from '../accounting/indicators.js';

const rowOf = (balance, account) => balance.rows.find((r) => r.account === account);

test('compound notes are counted once on each side', () => {
  const b = getBalance(sample(), FIRM, '2025-05-01', '2025-05-31');
  assert.equal(b.totals.periodDebit, b.totals.periodCredit);
  assert.deepEqual([rowOf(b, '121').periodDebit, rowOf(b, '121').periodCredit], [20000, 50000]);
  assert.equal(rowOf(b, '%'), undefined);
  assert.equal(rowOf(b, ''), undefined);
});

test('analytic accounts roll up into their synthetic account', () => {
  const b = getBalance(sample(), FIRM, '2025-01-01', '2025-12-31');
  assert.equal(rowOf(b, '5121.01'), undefined);
  assert.equal(rowOf(b, '5121').finalDebit, 80000);
  assert.equal(rowOf(b, '4111').finalDebit, 50000);
});

test('previous column = opening balance of the year + turnover before the period', () => {
  const b = getBalance(sample(), FIRM, '2026-03-01', '2026-03-31');
  const bank = rowOf(b, '5121');
  // Opening: 1000 - 200 = 800 debit, netted, not 1000/200.
  assert.deepEqual([bank.previousDebit, bank.previousCredit], [80000, 0]);
  // Storno: 50 - 20 = 30 credit turnover.
  assert.deepEqual([bank.periodDebit, bank.periodCredit], [0, 3000]);
  assert.deepEqual([bank.finalDebit, bank.finalCredit], [77000, 0]);
  // Clients: 500 from last year (opening) + 300 in February (previous).
  assert.equal(rowOf(b, '4111').previousDebit, 80000);
  // Closed revenue accounts do not carry anything into the new year.
  assert.equal(rowOf(b, '704').previousCredit, 30000);
  assert.equal(b.totals.finalDebit, b.totals.finalCredit);
});

test('a balance cannot span two years', () => {
  assert.throws(() => getBalance(sample(), FIRM, '2025-12-01', '2026-01-31'), RangeError);
});

test('P&L ignores the monthly closing into 121', () => {
  const may = getMonthlyPnl(sample(), FIRM, 2025)[4];
  assert.deepEqual(may, { month: '2025-05', revenue: 50000, expenses: 20000, turnover: 50000, profit: 30000 });
});

test('P&L also ignores a closing on an analytic of 121 (121.1)', () => {
  const db = makeFirm([
    [1, '2026-03-10', '4111', '707', 900],
    [2, '2026-03-12', '607', '371', 600],
    // Compound closing on 121.1, the way some firms do it in Saga.
    [3, '2026-03-31', '121.1', '%', 600],
    [3, '2026-03-31', '', '607', 600],
    [3, '2026-03-31', '%', '121.1', 900],
    [3, '2026-03-31', '707', '', 900],
  ]);
  const march = getMonthlyPnl(db, FIRM, 2026)[2];
  assert.deepEqual([march.revenue, march.expenses, march.profit], [90000, 60000, 30000]);
});

test('indicators follow the catalog formulas and rules', () => {
  const byId = Object.fromEntries(computeIndicators(sample(), FIRM, '2026-03').map((i) => [i.id, i]));
  assert.equal(byId.turnover.value, 30000);
  assert.equal(byId.profit.value, 27000);
  assert.equal(byId.net_margin.value, 90);
  assert.equal(byId.bank.value, 77000);
  // Equity: capital 1000 + last year's result 300 + this year's unclosed 270.
  assert.equal(byId.equity.value, 157000);
  assert.equal(byId.equity.level, 'good');
  assert.equal(byId.share_capital.value, 100000);
});

// A trading firm for the balance-sheet indicators. Round numbers on purpose,
// so every expected value below can be checked by hand.
const trader = () => makeFirm([
  [1, '2025-02-10', '4111', '704', 500], // older than 12 months at 2026-03
  [2, '2025-06-10', '4111', '704', 1000], // inside the last 12 months
  [3, '2026-03-01', '5121', '1012', 10000],
  [4, '2026-03-02', '371', '401', 4000],
  [5, '2026-03-05', '4111', '707', 5000],
  [6, '2026-03-05', '607', '371', 3000],
  [7, '2026-03-10', '401', '5121', 2000],
  [8, '2026-03-25', '641', '421', 800],
  [9, '2026-03-28', '5121', '1621', 2000],
]);

test('balance-sheet indicators: liquidity, debt, margins, days', () => {
  const byId = Object.fromEntries(computeIndicators(trader(), FIRM, '2026-03').map((i) => [i.id, i]));
  // Current assets: stock 1000 + clients 6500 + bank 10000 = 17500.
  // Current debts: supplier 2000 + salaries 800 = 2800. Long debt: loan 2000.
  assert.equal(byId.current_assets.value, 1750000);
  assert.equal(byId.current_liabilities.value, 280000);
  assert.equal(byId.current_liquidity.value, 6.25); // scale 1: a plain number, not %
  assert.equal(byId.quick_liquidity.value, 5.89); // (17500 - 1000) / 2800
  assert.equal(byId.debt_ratio.value, 27.43); // (2800 + 2000) / 17500
  assert.equal(byId.gross_margin.value, 40); // (5000 - 3000) / 5000
  assert.equal(byId.salary_share.value, 16); // 800 / 5000
  // 2000 owed, 4000 bought in 90 days (1 Jan - 31 Mar): 45 days to pay.
  assert.equal(byId.payment_days.value, 45);
  // Last 12 months: June 2025 + March 2026; February 2025 is out.
  assert.equal(byId.turnover_12m.value, 600000);
  assert.equal(byId.stocks.hidden, true);
  assert.equal(byId.turnover.hidden, undefined);
});

test('an indicator that cannot be computed says why instead of showing 0', () => {
  // No goods sold (no 707): there is no gross margin to speak of.
  const margin = computeIndicators(sample(), FIRM, '2026-03').find((i) => i.id === 'gross_margin');
  assert.equal(margin.value, null);
  assert.equal(margin.level, 'unknown');
  assert.match(margin.advice, /\S/);
});

test('detailed P&L: groups and accounts add up to the monthly result', () => {
  const db = trader();
  const d = getPnlDetail(db, FIRM, 2026);
  const march = 2;
  assert.deepEqual(d.revenue.groups.map((g) => g.group), ['70']);
  assert.deepEqual(d.expenses.groups.map((g) => [g.group, g.name]), [['60', 'Cheltuieli privind stocurile'], ['64', 'Cheltuieli cu personalul']]);
  assert.deepEqual(d.expenses.groups[1].accounts.map((a) => a.account), ['641']);
  assert.equal(d.revenue.amounts[march], 500000);
  assert.equal(d.expenses.amounts[march], 380000);
  // Same numbers as the monthly P&L that is checked against Saga, every month.
  const monthly = getMonthlyPnl(db, FIRM, 2026);
  assert.deepEqual(d.profit, monthly.map((m) => m.profit));
  assert.deepEqual(d.revenue.amounts, monthly.map((m) => m.revenue));
});

test('detailed P&L leaves out closings on 121, analytics on their synthetic account', () => {
  const d = getPnlDetail(sample(), FIRM, 2025);
  // May 2025: 704 sale 500, 628 expense 200; the closing note into 121 is ignored.
  assert.equal(d.revenue.groups[0].accounts[0].amounts[4], 50000);
  assert.equal(d.expenses.groups[0].accounts[0].account, '628');
  assert.equal(d.profit[4], 30000);
});

test('equity below half the share capital raises a warning', () => {
  const db = makeFirm([
    [1, '2026-01-05', '5121', '1012', 1000],
    [2, '2026-01-20', '628', '5121', 700],
  ]);
  const equity = computeIndicators(db, FIRM, '2026-01').find((i) => i.id === 'equity');
  assert.equal(equity.value, 30000);
  assert.equal(equity.level, 'warning');
});

test('a compound note is validated as a whole, even though Saga marks only its header line', async () => {
  const { getLedger } = await import('../accounting/ledger.js');
  const db = makeFirm([[1, '2026-01-31', '121', '%', 100], [1, '2026-01-31', '', '628', 100]]);
  db.exec(`UPDATE entries SET validated = 0 WHERE debit_account = ''`);
  const [line] = getLedger(db, FIRM, '628', '2026-01-01', '2026-01-31').movements;
  assert.equal(line.validated, true);
});
