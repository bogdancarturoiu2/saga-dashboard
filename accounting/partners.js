// Clients and suppliers: what each one bought or sold, what is still unpaid
// and when it fell due. Per-invoice "unpaid" is Saga's own NEACHITAT; the
// partner's balance in the ledger (its analytic 4111.x / 401.x account) is
// the accounting truth the two are checked against.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

// side -> which journal it comes from, the partner account and its sign
// (clients owe us: debit balance; we owe suppliers: credit balance).
const SIDES = {
  receivables: { journal: 'sales', kind: 'client', prefix: '4111', sign: 1 },
  payables: { journal: 'purchases', kind: 'supplier', prefix: '401', sign: -1 },
};
export const SIDE_NAMES = Object.keys(SIDES);
const KIND_TO_SIDE = { clients: 'receivables', suppliers: 'payables' };
export const KIND_NAMES = Object.keys(KIND_TO_SIDE);

// Aging buckets as accountants read them: not yet due, then 30-day steps.
export const BUCKETS = [
  ['current', 'Nescadent', -Infinity, 0],
  ['d1_30', '1–30 zile', 1, 30],
  ['d31_60', '31–60 zile', 31, 60],
  ['d61_90', '61–90 zile', 61, 90],
  ['d90plus', 'Peste 90 de zile', 91, Infinity],
];
/** Checks an optional period. Either end may be missing (open-ended);
 *  returns bounds that SQL string comparison can use as they are. */
export function period({ from = null, to = null } = {}) {
  for (const [name, value] of [['from', from], ['to', to]]) {
    // The pattern alone would let 2026-13-01 or 2026-02-30 through: a real date
    // reads back unchanged from Date, an impossible one does not.
    const parsed = value === null ? null : new Date(`${value}T00:00:00Z`);
    if (value !== null && !(DATE.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value))) {
      throw new RangeError(`${name} must be a real date, YYYY-MM-DD`);
    }
  }
  if (from && to && from > to) throw new RangeError('from must not be after to');
  // ISO dates sort as text, so these bounds include every real date.
  return { from, to, lo: from ?? '0000-01-01', hi: to ?? '9999-12-31' };
}

const bucketOf = (days) => BUCKETS.find(([, , min, max]) => days >= min && days <= max)[0];
const daysLate = (due, today) => Math.round((Date.parse(today) - Date.parse(due)) / DAY);

// A difference this small between invoices and ledger is rounding or a fee;
// above it, payments were probably booked without being matched to invoices.
const TOLERANCE = (ledger) => Math.max(10_000, Math.abs(ledger) * 0.01); // 100 lei or 1%

/** Ledger balance of every analytic account under the prefix, signed so that
 *  "owed" is positive on both sides. Map: account -> bani. */
function ledgerBalances(db, firm, { prefix, sign }) {
  const rows = db.prepare(`
    SELECT account, SUM(amount) AS balance FROM (
      SELECT debit_account AS account, amount FROM entries
       WHERE firm_code = :firm AND (debit_account = :prefix OR debit_account LIKE :analytic)
      UNION ALL
      SELECT credit_account, -amount FROM entries
       WHERE firm_code = :firm AND (credit_account = :prefix OR credit_account LIKE :analytic)
    ) GROUP BY account`).all({ firm, prefix, analytic: `${prefix}.%` });
  // "|| 0" turns -0 (a zero balance times -1) into 0, so it never shows as "-0".
  return new Map(rows.map((r) => [r.account, r.balance * sign || 0]));
}

/** Open (unpaid) invoices of one side with their age, totals and aging.
 *  An optional period keeps only invoices due (by: 'due') or issued
 *  (by: 'date') in it; the check against the ledger always uses every open
 *  invoice, because the ledger balance cannot be split by due date. */
export function getOpenItems(db, firm, side, today, { from, to, by = 'due' } = {}) {
  const s = SIDES[side];
  if (!s) throw new RangeError(`side must be one of: ${SIDE_NAMES.join(', ')}`);
  if (!DATE.test(today)) throw new RangeError('today must be YYYY-MM-DD');
  if (by !== 'due' && by !== 'date') throw new RangeError('by must be due or date');
  const range = period({ from, to });

  const all = db.prepare(`
    SELECT saga_id AS id, number, date, due_date AS dueDate, partner_code AS partnerCode,
           partner_name AS partnerName, partner_cui AS partnerCui, account, total, unpaid
      FROM vat_documents
     WHERE firm_code = ? AND journal = ? AND unpaid <> 0
     ORDER BY COALESCE(due_date, date), saga_id`).all(firm, s.journal)
    .map((i) => {
      const days = daysLate(i.dueDate ?? i.date, today);
      return { ...i, daysLate: days, bucket: bucketOf(days) };
    });
  // An invoice without a due date is due the day it was issued.
  const inRange = (d) => d >= range.lo && d <= range.hi;
  const items = all.filter((i) => inRange(by === 'due' ? i.dueDate ?? i.date : i.date));
  const allUnpaid = all.reduce((sum, i) => sum + i.unpaid, 0);

  const buckets = Object.fromEntries(BUCKETS.map(([key]) => [key, 0]));
  for (const i of items) buckets[i.bucket] += i.unpaid;
  const unpaid = items.reduce((sum, i) => sum + i.unpaid, 0);
  const overdue = items.filter((i) => i.daysLate > 0).reduce((sum, i) => sum + i.unpaid, 0);

  const balances = ledgerBalances(db, firm, s);
  const ledger = [...balances.values()].reduce((sum, b) => sum + b, 0);

  // One row per partner: where the money is, and whether Saga's invoice
  // matching agrees with the partner's account.
  const byPartner = new Map();
  for (const i of items) {
    const key = i.partnerCode ?? i.partnerName;
    const p = byPartner.get(key) ?? {
      code: i.partnerCode, name: i.partnerName, cui: i.partnerCui, account: i.account,
      documents: 0, unpaid: 0, overdue: 0, maxDaysLate: -Infinity,
    };
    p.documents += 1;
    p.unpaid += i.unpaid;
    if (i.daysLate > 0) p.overdue += i.unpaid;
    p.maxDaysLate = Math.max(p.maxDaysLate, i.daysLate);
    byPartner.set(key, p);
  }
  const partners = [...byPartner.values()]
    .map((p) => ({ ...p, ledgerBalance: balances.get(p.account) ?? null }))
    .sort((a, b) => b.overdue - a.overdue || b.unpaid - a.unpaid);

  return {
    firm, side, today, from: range.from, to: range.to, by, items, partners, buckets,
    totals: { unpaid, overdue, documents: items.length },
    reconciliation: { invoices: allUnpaid, ledger, matches: Math.abs(allUnpaid - ledger) <= TOLERANCE(ledger) },
  };
}

/** Every client or supplier with activity: documents and amounts in the
 *  period (no period = all time), all-time figures, what is unpaid / overdue
 *  today, and the ledger balance. */
export function getPartners(db, firm, kind, { from, to } = {}, today) {
  const side = KIND_TO_SIDE[kind];
  if (!side) throw new RangeError(`kind must be one of: ${KIND_NAMES.join(', ')}`);
  const range = period({ from, to });
  if (!DATE.test(today)) throw new RangeError('today must be YYYY-MM-DD');
  const s = SIDES[side];

  const rows = db.prepare(`
    SELECT p.code, p.name, p.cui, p.account,
           COUNT(d.saga_id) AS documentsAll, COALESCE(SUM(d.total), 0) AS totalAll,
           SUM(CASE WHEN d.date BETWEEN :lo AND :hi THEN 1 ELSE 0 END) AS documents,
           COALESCE(SUM(CASE WHEN d.date BETWEEN :lo AND :hi THEN d.total END), 0) AS total,
           COALESCE(SUM(CASE WHEN d.date BETWEEN :lo AND :hi THEN d.base END), 0) AS base,
           MIN(d.date) AS firstDate, MAX(d.date) AS lastDate,
           COALESCE(SUM(d.unpaid), 0) AS unpaid,
           COALESCE(SUM(CASE WHEN d.unpaid <> 0 AND COALESCE(d.due_date, d.date) < :today THEN d.unpaid END), 0) AS overdue
      FROM partners p
      LEFT JOIN vat_documents d
        ON d.firm_code = p.firm_code AND d.journal = :journal AND d.partner_code = p.code
     WHERE p.firm_code = :firm AND p.kind = :kind
     GROUP BY p.code`).all({ firm, journal: s.journal, kind: s.kind, lo: range.lo, hi: range.hi, today });

  const balances = ledgerBalances(db, firm, s);
  const periodTotal = rows.reduce((sum, r) => sum + r.total, 0);
  const partners = rows
    .map((r) => ({ ...r, ledgerBalance: r.account ? balances.get(r.account) ?? 0 : null,
      share: periodTotal ? r.total / periodTotal : 0 }))
    // Saga keeps partners that were never used; show only those with a trace.
    .filter((r) => r.documentsAll > 0 || (r.ledgerBalance ?? 0) !== 0)
    .sort((a, b) => b.total - a.total || b.totalAll - a.totalAll);

  return { firm, kind, from: range.from, to: range.to, partners, totals: { total: periodTotal, partners: partners.length } };
}

/** Suppliers that issued at least one document, with the date of the last one
 *  and the VAT on their invoices: what the ANAF check needs to judge risk. */
export function supplierActivity(db, firm) {
  return db.prepare(`
    SELECT p.code, p.name, p.cui, MAX(d.date) AS lastDate, COALESCE(SUM(d.vat), 0) AS vat, COUNT(*) AS documents
      FROM partners p
      JOIN vat_documents d ON d.firm_code = p.firm_code AND d.journal = 'purchases' AND d.partner_code = p.code
     WHERE p.firm_code = ? AND p.kind = 'supplier'
     GROUP BY p.code
     ORDER BY lastDate DESC`).all(firm);
}
