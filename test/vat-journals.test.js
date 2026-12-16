// VAT journals on made-up documents: per-rate columns, totals and validation.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVatJournal } from '../accounting/vat-journals.js';
import { createApp } from '../app.js';
import { FIRM, sample } from './fixtures.js';

function withDocuments() {
  const db = sample();
  const doc = db.prepare(`INSERT INTO vat_documents (firm_code, journal, saga_id, number, date, kind, cash_vat,
                          partner_name, partner_cui, base, vat, total) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`);
  const line = db.prepare('INSERT INTO vat_lines (firm_code, journal, saga_id, rate, base, vat) VALUES (?, ?, ?, ?, ?, ?)');
  // A mixed-rate purchase, a storno, a cash-VAT purchase, one in another month, one sale.
  doc.run(FIRM, 'purchases', 1, 'F1', '2026-03-02', 0, 'FURNIZOR A SRL', 'RO111', 15000, 2700, 17700);
  line.run(FIRM, 'purchases', 1, 21, 10000, 2100);
  line.run(FIRM, 'purchases', 1, 11, 5000, 600);
  doc.run(FIRM, 'purchases', 2, 'F1-S', '2026-03-20', 0, 'FURNIZOR A SRL', 'RO111', -5000, -600, -5600);
  line.run(FIRM, 'purchases', 2, 11, -5000, -600);
  doc.run(FIRM, 'purchases', 3, 'F2', '2026-03-25', 1, 'FURNIZOR B SRL', '222', 1000, 210, 1210);
  line.run(FIRM, 'purchases', 3, 21, 1000, 210);
  doc.run(FIRM, 'purchases', 4, 'F3', '2026-04-01', 0, 'FURNIZOR B SRL', '222', 100, 21, 121);
  line.run(FIRM, 'purchases', 4, 21, 100, 21);
  doc.run(FIRM, 'sales', 1, 'V1', '2026-03-05', 0, 'CLIENT PERSOANA FIZICA', null, 2000, 420, 2420);
  line.run(FIRM, 'sales', 1, 21, 2000, 420);
  return db;
}

test('purchase journal: documents of the period, per-rate totals', () => {
  const j = getVatJournal(withDocuments(), FIRM, 'purchases', '2026-03-01', '2026-03-31');
  assert.deepEqual(j.documents.map((d) => d.number), ['F1', 'F1-S', 'F2']);
  assert.deepEqual(j.rates, [21, 11]);
  assert.deepEqual(j.totals, {
    base: 11000, vat: 2310, total: 13310,
    byRate: { 21: { base: 11000, vat: 2310 }, 11: { base: 0, vat: 0 } },
  });
  assert.deepEqual(j.documents[0].byRate, { 21: { base: 10000, vat: 2100 }, 11: { base: 5000, vat: 600 } });
  assert.equal(j.documents[2].cashVat, true);
});

test('sales journal keeps private persons without a tax ID', () => {
  const j = getVatJournal(withDocuments(), FIRM, 'sales', '2026-03-01', '2026-03-31');
  assert.equal(j.documents.length, 1);
  assert.equal(j.documents[0].partnerCui, null);
  assert.equal(j.totals.vat, 420);
});

test('rejects an unknown journal and reversed dates', () => {
  const db = withDocuments();
  assert.throws(() => getVatJournal(db, FIRM, 'other', '2026-03-01', '2026-03-31'), RangeError);
  assert.throws(() => getVatJournal(db, FIRM, 'sales', '2026-03-31', '2026-03-01'), RangeError);
});

test('GET vat-journal: 200, and 400 for bad input', async () => {
  const db = withDocuments();
  const server = createApp(() => db).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}/api/firms/${FIRM}/vat-journal`;
  try {
    const ok = await fetch(`${base}/purchases?from=2026-03-01&to=2026-03-31`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).documents.length, 3);
    assert.equal((await fetch(`${base}/purchases?from=2026-03-01`)).status, 400);
    assert.equal((await fetch(`${base}/other?from=2026-03-01&to=2026-03-31`)).status, 400);
  } finally {
    server.close();
  }
});
