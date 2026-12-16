// Account statement ("fișa contului"): every movement of one account in a
// period, with the balance before the period and a running balance.
// Asking for a synthetic account (5121) includes its analytics (5121.01 ...),
// the same way the trial balance rolls them up.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function getLedger(db, firm, account, from, to) {
  if (!DATE.test(from) || !DATE.test(to)) throw new RangeError('dates must be YYYY-MM-DD');
  if (from > to) throw new RangeError('from must not be after to');

  // `account` alone or `account.<anything>`; never 51210 when asking for 5121.
  const params = { firm, account, analytic: `${account}.%`, from, to };
  const matches = (column) => `(${column} = :account OR ${column} LIKE :analytic)`;

  const { opening } = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN ${matches('debit_account')} THEN amount ELSE 0 END), 0)
         - COALESCE(SUM(CASE WHEN ${matches('credit_account')} THEN amount ELSE 0 END), 0) AS opening
      FROM entries
     WHERE firm_code = :firm AND date < :from`).get({ firm, account, analytic: params.analytic, from });

  // A detail line of a compound note has '' on the other side; the real
  // counter account is on the note's header line ("121 = %").
  const lines = db.prepare(`
    SELECT e.date, e.note_id AS noteId, e.explanation,
           -- Saga marks only the header line of a note as validated; detail
           -- lines of a compound note stay blank. A note counts as validated
           -- when any of its lines carries the mark.
           EXISTS (SELECT 1 FROM entries v WHERE v.firm_code = e.firm_code
                     AND v.note_id = e.note_id AND v.validated = 1) AS validated,
           e.debit_account, e.credit_account, e.amount,
           CASE WHEN e.debit_account = '' THEN
             (SELECT h.debit_account FROM entries h
               WHERE h.firm_code = e.firm_code AND h.note_id = e.note_id AND h.credit_account = '%' LIMIT 1)
           END AS headerDebit,
           CASE WHEN e.credit_account = '' THEN
             (SELECT h.credit_account FROM entries h
               WHERE h.firm_code = e.firm_code AND h.note_id = e.note_id AND h.debit_account = '%' LIMIT 1)
           END AS headerCredit
      FROM entries e
     WHERE e.firm_code = :firm AND e.date BETWEEN :from AND :to
       AND (${matches('e.debit_account')} OR ${matches('e.credit_account')})
     ORDER BY e.date, e.note_id, e.id`).all(params);

  const isOurs = (a) => a === account || a.startsWith(`${account}.`);
  let balance = opening;
  const movements = [];
  for (const l of lines) {
    // One line can hit our account on both sides (5121.01 -> 5121.02 transfer);
    // that is two movements, as in Saga's statement.
    for (const side of ['debit', 'credit']) {
      const mine = side === 'debit' ? l.debit_account : l.credit_account;
      if (!isOurs(mine)) continue;
      const counter = side === 'debit'
        ? (l.credit_account || l.headerCredit)
        : (l.debit_account || l.headerDebit);
      const debit = side === 'debit' ? l.amount : 0;
      const credit = side === 'credit' ? l.amount : 0;
      balance += debit - credit;
      movements.push({
        date: l.date, noteId: l.noteId, account: mine, counterAccount: counter ?? null,
        explanation: l.explanation, validated: l.validated === 1,
        debit, credit, balance,
      });
    }
  }

  const totalDebit = movements.reduce((s, m) => s + m.debit, 0);
  const totalCredit = movements.reduce((s, m) => s + m.credit, 0);
  return { firm, account, from, to, opening, movements, totalDebit, totalCredit, closing: balance };
}
