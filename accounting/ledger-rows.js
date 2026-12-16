// Shared rules for reading Saga's journal (REGISTRU, imported as `entries`).

// A compound note ("articol contabil compus") is stored as one header line with
// '%' on one side and the total, plus detail lines whose other side is ''.
//   121 = %        1 000.00   <- header: real debit account, total
//    '' = 6022       700.00   <- details: real credit accounts
//    '' = 626        300.00
// Each side is counted only where it names a real account, so the total is
// counted once on each side and the balance stays balanced.
export const NOT_AN_ACCOUNT = `('', '%')`;

// Saga analytics hang under a synthetic account after a dot: 5121.01 -> 5121,
// 401.00012 -> 401. Some entries are posted straight on the synthetic account,
// so both forms must end up in the same bucket.
export function syntheticOf(account) {
  const dot = account.indexOf('.');
  return dot === -1 ? account : account.slice(0, dot);
}

// Every entry as two one-sided movements (debit side, credit side), which turns
// "turnover per account" into a plain GROUP BY. Expects :firm and :to params.
export const MOVEMENTS_SQL = `
  SELECT debit_account AS account, amount AS debit, 0 AS credit, date, note_id
    FROM entries WHERE firm_code = :firm AND date <= :to
  UNION ALL
  SELECT credit_account, 0, amount, date, note_id
    FROM entries WHERE firm_code = :firm AND date <= :to`;
