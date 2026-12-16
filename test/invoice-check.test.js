// SPV invoices against the purchase journal: one made-up invoice per outcome.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkInvoices } from '../accounting/invoice-check.js';
import { getAlerts } from '../accounting/alerts.js';
import { FIRM, sample } from './fixtures.js';

function setup() {
  const db = sample();
  const doc = db.prepare(`INSERT INTO vat_documents (firm_code, journal, saga_id, number, date, cash_vat, partner_cui, base, vat, total)
                          VALUES (?, 'purchases', ?, ?, ?, 0, ?, 0, 0, ?)`);
  doc.run(FIRM, 1, 'DCD 10953', '2026-03-02', 'RO111', 12100);
  doc.run(FIRM, 2, '0042', '2026-03-05', '222', 5000);
  doc.run(FIRM, 3, 'X-1', '2026-03-10', '333', 7700);
  doc.run(FIRM, 4, 'LAST', '2026-03-20', '444', 100);
  const inv = db.prepare(`INSERT INTO invoices (id, firm_code, number, issue_date, supplier_cui, total, xml_path)
                          VALUES (?, ?, ?, ?, ?, ?, 'x.xml')`);
  inv.run(1, FIRM, 'DCD.10953', '2026-03-01', '111', 12100); // same number, other punctuation
  inv.run(2, FIRM, 'A42', '2026-03-04', '222', 5000);          // same digits only
  inv.run(3, FIRM, 'Q-9', '2026-03-09', '333', 7700);           // same supplier and total, near date
  inv.run(4, FIRM, 'F-77', '2026-03-12', '555', 900);           // not in Saga, older than the last entry
  inv.run(5, FIRM, 'F-78', '2026-03-25', '555', 900);           // after the last Saga entry
  return db;
}

test('classifies each received invoice against the purchase journal', () => {
  const { byId, counts, lastPurchase } = checkInvoices(setup(), FIRM);
  assert.deepEqual([1, 2, 3, 4, 5].map((id) => byId.get(id).status), ['booked', 'probable', 'probable', 'missing', 'new']);
  assert.deepEqual(byId.get(1).match, { number: 'DCD 10953', date: '2026-03-02', total: 12100 });
  assert.deepEqual(counts, { booked: 1, probable: 2, missing: 1, new: 1 });
  assert.equal(lastPurchase, '2026-03-20');
});

test('alerts for invoices missing from Saga and for new ones', () => {
  const alerts = getAlerts(setup(), FIRM, '2026-03-31');
  const missing = alerts.find((a) => a.kind === 'efactura-missing');
  assert.equal(missing.level, 'warning');
  assert.match(missing.title, /^1 factură primită în SPV nu apare/);
  assert.match(alerts.find((a) => a.kind === 'efactura-new').title, /^1 factură nouă/);
});
