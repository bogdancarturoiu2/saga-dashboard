// Is every invoice received in SPV (e-Factura) booked in Saga? Matches each
// received invoice with the purchase journal (INTRARI) of the same firm.
//
// On real data ~95% match on supplier + invoice number. What is left is what
// the accountant must look at: invoices never entered, or entered another way
// (e.g. straight into a journal note), which we cannot tell apart.

const digits = (s) => (s ?? '').replace(/\D/g, '');
// "DCD.10953" in SPV is "DCD 10953" in Saga: compare letters and digits only.
const plainNumber = (s) => (s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const withoutLeadingZeros = (s) => digits(s).replace(/^0+/, '');
export const NEAR_DAYS = 45;

/** status per invoice id:
 *  booked   – found in the purchase journal with the same number
 *  probable – same supplier and the same digits, or the same total within 45 days
 *  missing  – older than the last Saga purchase, yet not in the journal
 *  new      – received after the last purchase entered in Saga: still to enter */
export function checkInvoices(db, firm) {
  const docs = db.prepare(`SELECT number, date, partner_cui AS cui, total FROM vat_documents
                           WHERE firm_code = ? AND journal = 'purchases'`).all(firm);
  const invoices = db.prepare(`SELECT id, number, issue_date AS date, supplier_cui AS cui, total
                               FROM invoices WHERE firm_code = ?`).all(firm);
  const lastPurchase = docs.reduce((max, d) => (d.date > max ? d.date : max), '');

  // Indexes built once, so each SPV invoice is a lookup, not a walk through
  // all of its supplier's documents (that walk, repeated for every invoice,
  // was the slow part: thousands × thousands of string clean-ups). Each index
  // keeps the FIRST document per key, in journal order, as the walk did.
  const firstBy = new Map();
  const keep = (key, d) => { if (!firstBy.has(key)) firstBy.set(key, d); };
  const byTotal = new Map(); // supplier + total -> documents, in journal order
  for (const d of docs) {
    const supplier = digits(d.cui);
    keep(`n|${supplier}|${plainNumber(d.number)}`, d);
    const bare = withoutLeadingZeros(d.number);
    if (bare) keep(`z|${supplier}|${bare}`, d);
    const key = `${supplier}|${d.total}`;
    if (!byTotal.has(key)) byTotal.set(key, []);
    byTotal.get(key).push(d);
  }

  const result = new Map();
  const counts = { booked: 0, probable: 0, missing: 0, new: 0 };
  for (const inv of invoices) {
    const supplier = digits(inv.cui);
    let status;
    let match = firstBy.get(`n|${supplier}|${plainNumber(inv.number)}`);
    if (match) status = 'booked';
    else {
      match = firstBy.get(`z|${supplier}|${withoutLeadingZeros(inv.number)}`)
        ?? (byTotal.get(`${supplier}|${inv.total}`) ?? [])
          .find((d) => Math.abs(Date.parse(d.date) - Date.parse(inv.date)) <= NEAR_DAYS * 86_400_000);
      status = match ? 'probable' : inv.date > lastPurchase ? 'new' : 'missing';
    }
    counts[status] += 1;
    result.set(inv.id, { status, match: match ? { number: match.number, date: match.date, total: match.total } : null });
  }
  return { byId: result, counts, lastPurchase: lastPurchase || null };
}
