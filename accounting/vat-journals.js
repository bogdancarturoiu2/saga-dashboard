// Saga's VAT journals (Jurnal de cumpărări / Jurnal de vânzări): every
// purchase or sales document of a period with its base and VAT per rate.

export const JOURNALS = ['purchases', 'sales'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function getVatJournal(db, firm, journal, from, to) {
  if (!JOURNALS.includes(journal)) throw new RangeError(`journal must be one of: ${JOURNALS.join(', ')}`);
  if (!DATE.test(from) || !DATE.test(to)) throw new RangeError('dates must be YYYY-MM-DD');
  if (from > to) throw new RangeError('from must not be after to');

  const params = { firm, journal, from, to };
  const documents = db.prepare(`
    SELECT saga_id AS id, number, date, kind, cash_vat AS cashVat, partner_name AS partnerName,
           partner_cui AS partnerCui, base, vat, total
      FROM vat_documents
     WHERE firm_code = :firm AND journal = :journal AND date BETWEEN :from AND :to
     ORDER BY date, saga_id`).all(params);

  const lines = db.prepare(`
    SELECT l.saga_id AS id, l.rate, l.base, l.vat
      FROM vat_lines l JOIN vat_documents d USING (firm_code, journal, saga_id)
     WHERE d.firm_code = :firm AND d.journal = :journal AND d.date BETWEEN :from AND :to`).all(params);

  const byDocument = new Map(documents.map((d) => [d.id, { ...d, cashVat: d.cashVat === 1, byRate: {} }]));
  const totals = { base: 0, vat: 0, total: 0, byRate: {} };
  for (const { id, rate, base, vat } of lines) {
    byDocument.get(id).byRate[rate] = { base, vat };
    const t = (totals.byRate[rate] ??= { base: 0, vat: 0 });
    t.base += base;
    t.vat += vat;
  }
  for (const d of documents) {
    totals.base += d.base;
    totals.vat += d.vat;
    totals.total += d.total;
  }
  // Only the rates that occur in the period get a column, highest first, like
  // Saga: a month with only 21% should not show five empty column pairs.
  const rates = Object.keys(totals.byRate).map(Number).sort((a, b) => b - a);
  return { firm, journal, from, to, rates, documents: [...byDocument.values()], totals };
}
