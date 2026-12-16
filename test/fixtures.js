// A tiny made-up firm shared by the tests. No real data, so it can be committed.

import { createMemoryDatabase } from '../db/database.js';

export const FIRM = '9999';

export function makeFirm(entries) {
  const db = createMemoryDatabase();
  db.prepare(`INSERT INTO firms (code, name, cui, caen, vat_payer, imported_at, backup_file, backup_date)
              VALUES (?, 'DEMO EXEMPLU SRL', '1234567', '0000', 1, 'x', 'x', 'x')`).run(FIRM);
  const insert = db.prepare(`INSERT INTO entries (firm_code, note_id, date, debit_account, credit_account, amount, validated)
                             VALUES (?, ?, ?, ?, ?, ?, 1)`);
  for (const [note, date, debit, credit, lei] of entries) insert.run(FIRM, note, date, debit, credit, Math.round(lei * 100));
  return db;
}

// Last year: capital paid into the bank, one sale, one expense, closed into 121.
// This year: one sale in February, one expense in March, March left unclosed.
export const sample = () => makeFirm([
  [1, '2025-01-10', '5121.01', '1012', 1000],
  [2, '2025-05-10', '4111.00001', '704', 500],
  [3, '2025-05-12', '628', '5121.02', 200],
  // Compound closing note: header line with '%', detail lines with ''.
  [4, '2025-05-31', '121', '%', 200],
  [4, '2025-05-31', '', '628', 200],
  [4, '2025-05-31', '%', '121', 500],
  [4, '2025-05-31', '704', '', 500],
  [5, '2026-02-15', '4111.00002', '704', 300],
  [6, '2026-03-10', '628', '5121', 50],
  // Storno (negative amount) cancels half of the March expense.
  [7, '2026-03-20', '628', '5121', -20],
]);
