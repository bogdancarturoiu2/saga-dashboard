// Trial balance ("balanța de verificare"), computed the way Saga C does it.
// Verified column by column against Saga's own report (test/balance-saga.test.js).
//
// Columns, all in bani:
//   previous = opening balance of the year + turnover from 1 Jan to the day before `from`
//   period   = turnover between `from` and `to`
//   total    = previous + period
//   final    = total netted to one side (debit if total debit is larger, else credit)
//
// Saga keeps every year in the same journal and CONTURI's opening columns are 0,
// so the opening balance of the year is the net of everything before 1 Jan.
// It is netted per synthetic account (5121, not 5121.01): that is what makes
// Saga's "previous" column match.

import { MOVEMENTS_SQL, NOT_AN_ACCOUNT, syntheticOf } from './ledger-rows.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function getBalance(db, firm, from, to) {
  if (!DATE.test(from) || !DATE.test(to)) throw new RangeError('dates must be YYYY-MM-DD');
  if (from > to) throw new RangeError('from must not be after to');
  // A trial balance always sits inside one financial year: "previous" restarts on 1 Jan.
  if (from.slice(0, 4) !== to.slice(0, 4)) throw new RangeError('from and to must be in the same year');

  const yearStart = `${from.slice(0, 4)}-01-01`;
  const sums = db.prepare(`
    SELECT account,
           CASE WHEN date < :yearStart THEN 'opening'
                WHEN date < :from      THEN 'previous'
                ELSE 'period' END AS bucket,
           SUM(debit) AS debit, SUM(credit) AS credit
      FROM (${MOVEMENTS_SQL})
     WHERE account NOT IN ${NOT_AN_ACCOUNT}
     GROUP BY account, bucket`).all({ firm, to, from, yearStart });

  const byAccount = new Map();
  for (const { account, bucket, debit, credit } of sums) {
    const key = syntheticOf(account);
    if (!byAccount.has(key)) byAccount.set(key, { opening: 0, previous: [0, 0], period: [0, 0] });
    const acc = byAccount.get(key);
    if (bucket === 'opening') acc.opening += debit - credit;
    else { acc[bucket][0] += debit; acc[bucket][1] += credit; }
  }

  const names = new Map(
    db.prepare('SELECT account, name, type FROM accounts WHERE firm_code = ?')
      .all(firm).map((a) => [a.account, a])
  );

  const rows = [];
  for (const [account, acc] of byAccount) {
    const previousDebit = Math.max(acc.opening, 0) + acc.previous[0];
    const previousCredit = Math.max(-acc.opening, 0) + acc.previous[1];
    const totalDebit = previousDebit + acc.period[0];
    const totalCredit = previousCredit + acc.period[1];
    const net = totalDebit - totalCredit;
    const row = {
      account,
      name: names.get(account)?.name ?? null,
      type: names.get(account)?.type ?? null,
      previousDebit, previousCredit,
      periodDebit: acc.period[0], periodCredit: acc.period[1],
      totalDebit, totalCredit,
      finalDebit: Math.max(net, 0), finalCredit: Math.max(-net, 0),
    };
    // Saga hides accounts with nothing in any column; so do we.
    if (totalDebit !== 0 || totalCredit !== 0) rows.push(row);
  }
  // Saga sorts accounts as text: 4426, 444, 4481, 4551 ...
  rows.sort((a, b) => (a.account < b.account ? -1 : a.account > b.account ? 1 : 0));

  const totals = {};
  for (const key of Object.keys(rows[0] ?? {}).filter((k) => /Debit|Credit/.test(k))) {
    totals[key] = rows.reduce((sum, r) => sum + r[key], 0);
  }
  return { firm, from, to, rows, totals };
}
