// Our engine against Saga itself, on real imported data.
// Skipped on a fresh clone: needs data-private/app.sqlite (npm run import) and
// data-private/reference.json (figures copied from Saga reports, never committed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DB_PATH, openDatabase } from '../db/database.js';
import { getBalance } from '../accounting/balance.js';
import { getMonthlyPnl } from '../accounting/pnl.js';
import { getLedger } from '../accounting/ledger.js';
import { getVatJournal } from '../accounting/vat-journals.js';

const REF_PATH = new URL('../data-private/reference.json', import.meta.url);
const ready = existsSync(DB_PATH) && existsSync(REF_PATH);
const skip = ready ? false : 'run the import and add data-private/reference.json first';

const references = ready ? JSON.parse(readFileSync(REF_PATH, 'utf8')).firms : {};
const db = ready ? openDatabase() : null;
const toBani = (lei) => Math.round(lei * 100);

const COLUMNS = ['previousDebit', 'previousCredit', 'periodDebit', 'periodCredit',
  'totalDebit', 'totalCredit', 'finalDebit', 'finalCredit'];

function lastDayOf(month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

for (const [firm, months] of Object.entries(references)) {
  for (const [month, ref] of Object.entries(months)) {
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const balance = () => getBalance(db, firm, `${month}-01`, lastDayOf(month));

    test(`firm ${firm}, ${month}: VAT journal totals match Saga`, { skip: skip || !ref.vatJournals }, () => {
      for (const [journal, expected] of Object.entries(ref.vatJournals)) {
        const { totals } = getVatJournal(db, firm, journal, `${month}-01`, lastDayOf(month));
        assert.deepEqual([totals.base, totals.vat, totals.total], [expected.base, expected.vat, expected.total].map(toBani), journal);
      }
    });

    test(`firm ${firm}, ${month}: balance totals match Saga`, { skip: skip || !ref.balanceTotals }, () => {
      const { totals } = balance();
      assert.deepEqual(COLUMNS.map((c) => totals[c]), ref.balanceTotals.map(toBani));
    });

    test(`firm ${firm}, ${month}: every balance column matches Saga`, { skip: skip || !ref.balance }, () => {
      const { rows } = balance();
      for (const [account, expected] of Object.entries(ref.balance)) {
        const row = rows.find((r) => r.account === account);
        const got = row ? COLUMNS.map((c) => row[c]) : COLUMNS.map(() => 0);
        assert.deepEqual(got, expected.map(toBani), `account ${account}`);
      }
    });

    test(`firm ${firm}, ${month}: per-account turnover matches Saga`, { skip }, () => {
      const { rows } = balance();
      const period = (account, side) => rows.find((r) => r.account === account)?.[side] ?? 0;
      for (const [account, lei] of Object.entries(ref.debitTurnover ?? {})) {
        assert.equal(period(account, 'periodDebit'), toBani(lei), `debit ${account}`);
      }
      for (const [account, lei] of Object.entries(ref.creditTurnover ?? {})) {
        assert.equal(period(account, 'periodCredit'), toBani(lei), `credit ${account}`);
      }
    });
  }

  // Every month the accountant closed, Saga itself computed revenue and
  // expenses and moved them into 121. Our P&L, which ignores those closing
  // notes, must arrive at exactly the same figures: thousands of checks for free.
  // Exception: an entry booked after its month was closed lands in a later
  // closing in Saga, while we keep it in the month of its date. Such months are
  // listed, with the reason, in reference.json (knownPnlDifferences).
  test(`firm ${firm}: monthly P&L equals Saga's own closing into 121`, { skip }, () => {
    const known = months.knownPnlDifferences ?? {};
    const closings = db.prepare(`
      SELECT substr(date, 1, 7) AS month,
             SUM(CASE WHEN credit_account = '121' AND (debit_account = '%' OR debit_account LIKE '7%') THEN amount ELSE 0 END) AS revenue,
             SUM(CASE WHEN debit_account = '121' AND (credit_account = '%' OR credit_account LIKE '6%') THEN amount ELSE 0 END) AS expenses
        FROM entries
       WHERE firm_code = ? AND '121' IN (debit_account, credit_account)
       GROUP BY month
      HAVING revenue <> 0 OR expenses <> 0`).all(firm);
    assert.ok(closings.length > 0, 'no closed months found');

    const pnlByYear = new Map();
    const mismatches = [];
    for (const c of closings) {
      const year = c.month.slice(0, 4);
      if (!pnlByYear.has(year)) pnlByYear.set(year, getMonthlyPnl(db, firm, year));
      const ours = pnlByYear.get(year).find((m) => m.month === c.month);
      if (!(c.month in known) && (ours.revenue !== c.revenue || ours.expenses !== c.expenses)) {
        mismatches.push(`${c.month}: revenue ${ours.revenue} vs ${c.revenue}, expenses ${ours.expenses} vs ${c.expenses}`);
      }
    }
    assert.deepEqual(mismatches, [], `${mismatches.length} of ${closings.length} months differ`);
  });
}

// The account statement must agree with the (Saga-verified) trial balance for
// every account: same balance before the period, same turnover, same closing.
for (const [firm, months] of Object.entries(references)) {
  for (const month of Object.keys(months).filter((m) => /^\d{4}-\d{2}$/.test(m))) {
    test(`firm ${firm}, ${month}: every account statement agrees with the balance`, { skip }, () => {
      const from = `${month}-01`;
      const to = lastDayOf(month);
      for (const row of getBalance(db, firm, from, to).rows) {
        const ledger = getLedger(db, firm, row.account, from, to);
        assert.deepEqual(
          [ledger.opening, ledger.totalDebit, ledger.totalCredit, ledger.closing],
          [row.previousDebit - row.previousCredit,
            row.periodDebit, row.periodCredit, row.finalDebit - row.finalCredit],
          `account ${row.account}`
        );
      }
    });
  }
}
