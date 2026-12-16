// Tax calendar and alerts on a made-up firm.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRM, makeFirm } from './fixtures.js';
import { getCalendar } from '../accounting/declarations.js';
import { getAlerts } from '../accounting/alerts.js';

// Salaries and VAT every month from January to April 2026.
function firmWithActivity() {
  const rows = [];
  for (const m of ['01', '02', '03', '04']) {
    rows.push([Number(m) * 10, `2026-${m}-28`, '641', '421', 1000]);
    rows.push([Number(m) * 10 + 1, `2026-${m}-15`, '4111', '4427', 190]);
  }
  const db = makeFirm(rows);
  db.exec(`UPDATE firms SET backup_date = '2026-05-02T10:00:00'`);
  const add = db.prepare('INSERT INTO declarations (firm_code, form, period, due_date, amount) VALUES (?, ?, ?, ?, ?)');
  // Prepared in Saga: D112 Jan-Mar, D300 quarterly (Dec 2025, Mar 2026), D100 Q1.
  for (const p of ['2026-01', '2026-02', '2026-03']) add.run(FIRM, 'D112', p, null, 50000);
  add.run(FIRM, 'D300', '2025-12', '2026-01-25', null);
  add.run(FIRM, 'D300', '2026-03', '2026-04-25', null);
  add.run(FIRM, 'D100', '2026-03', '2026-04-25', 1200);
  return db;
}

const find = (items, form, period) => items.find((i) => i.form === form && i.period === period);

test('calendar: prepared, missing and still-to-do declarations', () => {
  const items = getCalendar(firmWithActivity(), FIRM, '2026-06-10');
  assert.equal(find(items, 'D112', '2026-03').status, 'prepared');
  // April salaries, no D112 and its deadline (25 May) has passed.
  assert.equal(find(items, 'D112', '2026-04').status, 'missing');
  assert.equal(find(items, 'D112', '2026-04').dueDate, '2026-05-25');
  // VAT is quarterly here (Dec -> Mar), so April belongs to the Q2 return, not yet due.
  assert.equal(find(items, 'D300', '2026-04'), undefined);
  assert.equal(find(items, 'D300', '2026-06').status, 'todo');
});

test('alerts: missing declaration, old backup, stale bookkeeping', () => {
  const alerts = getAlerts(firmWithActivity(), FIRM, '2026-08-01');
  const kinds = alerts.map((a) => a.kind);
  assert.ok(kinds.includes('declaration'));
  assert.ok(kinds.includes('backup'));
  assert.ok(kinds.includes('stale'));
  assert.equal(alerts[0].level, 'bad'); // most serious first
  assert.match(alerts.find((a) => a.kind === 'stale').detail, /^Acum 95 de zile\./);
});
