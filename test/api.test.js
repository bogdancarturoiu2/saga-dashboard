// The REST API on the made-up firm: status codes, validation and the shape of
// each response. The server listens on port 0 = any free port, so tests never
// clash with a dev server already running on 3000.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { FIRM, sample } from './fixtures.js';

let server;
let base;
before(async () => {
  const db = sample();
  server = createApp(() => db).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

async function get(path) {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
}

test('GET /api/firms lists imported firms', async () => {
  const { status, body } = await get('/api/firms');
  assert.equal(status, 200);
  assert.deepEqual(body.map((f) => [f.code, f.name, f.vatPayer, f.lastEntryDate]), [[FIRM, 'DEMO EXEMPLU SRL', true, '2026-03-20']]);
});

test('GET balance returns rows and totals', async () => {
  const { status, body } = await get(`/api/firms/${FIRM}/balance?from=2026-03-01&to=2026-03-31`);
  assert.equal(status, 200);
  assert.equal(body.rows.find((r) => r.account === '5121').finalDebit, 77000);
  assert.equal(body.totals.finalDebit, body.totals.finalCredit);
});

test('GET pnl returns 12 months', async () => {
  const { body } = await get(`/api/firms/${FIRM}/pnl?year=2026`);
  assert.equal(body.months.length, 12);
  assert.equal(body.months[2].profit, -3000);
});

test('GET indicators returns the catalog with values and advice', async () => {
  const { body } = await get(`/api/firms/${FIRM}/indicators?month=2026-03`);
  const profit = body.indicators.find((i) => i.id === 'profit');
  assert.equal(profit.value, 27000);
  assert.ok(profit.definition && profit.advice);
});

test('GET ledger: opening balance, running balance, compound counter accounts', async () => {
  const { body: bank } = await get(`/api/firms/${FIRM}/ledger/5121?from=2026-03-01&to=2026-03-31`);
  assert.equal(bank.opening, 80000);
  assert.deepEqual(bank.movements.map((m) => [m.counterAccount, m.credit, m.balance]), [['628', 5000, 75000], ['628', -2000, 77000]]);
  assert.equal(bank.closing, 77000);

  const { body: expense } = await get(`/api/firms/${FIRM}/ledger/628?from=2025-05-31&to=2025-05-31`);
  // The detail line "'' = 628" shows 121, the account on the note's header line.
  assert.deepEqual(expense.movements.map((m) => [m.counterAccount, m.credit]), [['121', 20000]]);
});

test('unknown firm is 404, bad or missing parameters are 400', async () => {
  assert.equal((await get('/api/firms/0042/pnl?year=2026')).status, 404);
  assert.equal((await get(`/api/firms/${FIRM}/pnl`)).status, 400);
  assert.equal((await get(`/api/firms/${FIRM}/balance?from=2026-03-31&to=2026-03-01`)).status, 400);
  assert.equal((await get(`/api/firms/${FIRM}/balance?from=2025-12-01&to=2026-01-31`)).status, 400);
  assert.equal((await get(`/api/firms/${FIRM}/ledger/abc?from=2026-03-01&to=2026-03-31`)).status, 400);
  assert.equal((await get('/api/nope')).status, 404);
});

test('without a database the API answers 503 instead of crashing', async () => {
  const empty = createApp(() => null).listen(0);
  await new Promise((resolve) => empty.once('listening', resolve));
  const res = await fetch(`http://localhost:${empty.address().port}/api/firms`);
  empty.close();
  assert.equal(res.status, 503);
});

test('GET pnl/detail returns groups with 12 months each', async () => {
  const { status, body } = await get(`/api/firms/${FIRM}/pnl/detail?year=2026`);
  assert.equal(status, 200);
  assert.equal(body.months.length, 12);
  assert.equal(body.revenue.groups[0].group, '70');
  assert.equal((await get(`/api/firms/${FIRM}/pnl/detail?year=26`)).status, 400);
});

test('GET indicators also sends last year\'s value for the same month', async () => {
  const { body } = await get(`/api/firms/${FIRM}/indicators?month=2026-03`);
  assert.equal(body.previousMonth, '2025-03');
  // March 2025 had no sales; the capital was already paid in.
  assert.equal(body.indicators.find((i) => i.id === 'turnover').previous, 0);
  assert.equal(body.indicators.find((i) => i.id === 'share_capital').previous, 100000);
});

test('GET tasks lists one firm\'s to-dos', async () => {
  const { status, body } = await get(`/api/firms/${FIRM}/tasks`);
  assert.equal(status, 200);
  assert.ok(Array.isArray(body.tasks));
});

test('GET indicators/history returns 12 months, oldest first, across the year boundary', async () => {
  const { status, body } = await get(`/api/firms/${FIRM}/indicators/history?month=2026-03`);
  assert.equal(status, 200);
  assert.deepEqual([body.history[0].month, body.history[11].month], ['2025-04', '2026-03']);
  assert.equal(body.history[11].values.bank, 77000);
  // May 2025: the sale and the expense, closed into 121 that same month.
  assert.equal(body.history[1].values.profit, 30000);
});

test('GET /api/firms/overview gives key figures per firm at its latest month', async () => {
  const { status, body } = await get('/api/firms/overview');
  assert.equal(status, 200);
  assert.equal(body[0].month, '2026-03');
  assert.equal(body[0].indicators.profit.value, 27000);
  assert.equal(typeof body[0].problems, 'number');
  // Same months last year (Jan–Mar 2025): nothing sold yet.
  assert.deepEqual(body[0].lastYear, { turnover: 0, profit: 0 });
  // 12 months ending with March 2026, May 2025 had the 500 lei sale.
  assert.equal(body[0].trend.length, 12);
  assert.deepEqual([body[0].trend[0].month, body[0].trend.at(-1).month], ['2025-04', '2026-03']);
  assert.equal(body[0].trend.find((m) => m.month === '2025-05').turnover, 50000);
});

test('import endpoint runs the importer once at a time and reports its summary', async () => {
  let release;
  const runImport = () => new Promise((resolve) => { release = () => resolve({ ok: true, output: 'x\nDone: 1 of 1 firms imported\n' }); });
  const app = createApp(() => sample(), { runImport }).listen(0);
  await new Promise((resolve) => app.once('listening', resolve));
  const url = `http://localhost:${app.address().port}/api/imports`;

  const first = fetch(url, { method: 'POST' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const second = await fetch(url, { method: 'POST' });
  assert.equal(second.status, 409);

  release();
  const done = await (await first).json();
  assert.deepEqual(done, { ok: true, summary: 'Done: 1 of 1 firms imported' });
  assert.equal((await fetch(url)).status, 200);
  app.close();
});

test('GET alerts, calendar and agenda answer for the firm', async () => {
  const alerts = await get(`/api/firms/${FIRM}/alerts`);
  assert.equal(alerts.status, 200);
  assert.ok(Array.isArray(alerts.body.alerts));
  const calendar = await get(`/api/firms/${FIRM}/calendar`);
  assert.ok(calendar.body.items.some((i) => i.form === 'D100'));
  const agenda = await get('/api/firms/agenda');
  assert.equal(agenda.status, 200);
  assert.ok(Array.isArray(agenda.body.items));
});

test('GET /api/guide sends the indicator catalog and the thresholds the checks use', async () => {
  const { status, body } = await get('/api/guide');
  assert.equal(status, 200);
  const margin = body.indicators.find((i) => i.id === 'net_margin');
  assert.equal(margin.formula.type, 'ratio');
  assert.ok(margin.rules.length > 0);
  assert.equal(body.settings.staleAfterDays, 60);
  assert.equal(body.settings.vatTolerance, 500);
  // No screenshot folder in tests: the page says how to make them.
  assert.deepEqual(body.shots, []);
});

test('GET /api/news sends every entry, newest first, each complete', async () => {
  const { status, body } = await get('/api/news');
  assert.equal(status, 200);
  assert.ok(body.news.length > 0);
  const dates = body.news.map((n) => n.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
  assert.equal(new Set(body.news.map((n) => n.id)).size, body.news.length, 'ids are unique');
  for (const n of body.news) assert.ok(n.title && n.summary && Array.isArray(n.todo), n.id);
});
