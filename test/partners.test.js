// Open items and partners on made-up documents: aging, totals, the check
// against the ledger, and per-partner figures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getOpenItems, getPartners } from '../accounting/partners.js';
import { createApp } from '../app.js';
import { FIRM, makeFirm } from './fixtures.js';

function setup() {
  // Ledger: client 4111.00001 owes 1500 (sales of 1000 + 500, nothing paid);
  // supplier 401.00001 is owed 300.
  const db = makeFirm([
    [1, '2026-01-10', '4111.00001', '704', 1000],
    [2, '2026-02-10', '4111.00001', '704', 500],
    [3, '2026-02-12', '628', '401.00001', 300],
  ]);
  const partner = db.prepare('INSERT INTO partners (firm_code, kind, code, name, cui, account) VALUES (?, ?, ?, ?, ?, ?)');
  partner.run(FIRM, 'client', 'C1', 'CLIENT UNU SRL', 'RO111', '4111.00001');
  partner.run(FIRM, 'client', 'C2', 'CLIENT NEFOLOSIT SRL', '222', '4111.00002');
  partner.run(FIRM, 'supplier', 'F1', 'FURNIZOR SRL', '333', '401.00001');
  const doc = db.prepare(`INSERT INTO vat_documents (firm_code, journal, saga_id, number, date, due_date, cash_vat,
                          partner_code, partner_name, account, base, vat, total, unpaid)
                          VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, 0, ?, ?)`);
  doc.run(FIRM, 'sales', 1, 'V1', '2026-01-10', '2026-01-20', 'C1', 'CLIENT UNU SRL', '4111.00001', 100000, 100000);
  doc.run(FIRM, 'sales', 2, 'V2', '2026-02-10', '2026-03-12', 'C1', 'CLIENT UNU SRL', '4111.00001', 50000, 50000);
  doc.run(FIRM, 'sales', 3, 'V0', '2025-12-01', '2025-12-10', 'C1', 'CLIENT UNU SRL', '4111.00001', 20000, 0);
  doc.run(FIRM, 'purchases', 1, 'F1', '2026-02-12', null, 'F1', 'FURNIZOR SRL', '401.00001', 30000, 30000);
  return db;
}

test('receivables: aging by due date and a ledger that agrees', () => {
  const o = getOpenItems(setup(), FIRM, 'receivables', '2026-03-01');
  assert.deepEqual(o.items.map((i) => [i.number, i.daysLate, i.bucket]), [['V1', 40, 'd31_60'], ['V2', -11, 'current']]);
  assert.deepEqual(o.totals, { unpaid: 150000, overdue: 100000, documents: 2 });
  assert.equal(o.buckets.d31_60, 100000);
  assert.deepEqual(o.reconciliation, { invoices: 150000, ledger: 150000, matches: true });
  assert.deepEqual(o.partners.map((p) => [p.name, p.unpaid, p.overdue, p.ledgerBalance]), [['CLIENT UNU SRL', 150000, 100000, 150000]]);
});

test('payables: no due date means due on the invoice date; credit balance counts as owed', () => {
  const o = getOpenItems(setup(), FIRM, 'payables', '2026-03-01');
  assert.equal(o.items[0].daysLate, 17);
  assert.equal(o.reconciliation.ledger, 30000);
});

test('flags invoices that disagree with the ledger', () => {
  const db = setup();
  db.prepare("UPDATE vat_documents SET unpaid = 900000 WHERE number = 'V1'").run();
  assert.equal(getOpenItems(db, FIRM, 'receivables', '2026-03-01').reconciliation.matches, false);
});

test('partners: year figures, all-time figures, unused partners left out', () => {
  const p = getPartners(setup(), FIRM, 'clients', { from: '2026-01-01', to: '2026-12-31' }, '2026-03-01');
  assert.equal(p.partners.length, 1);
  const [c] = p.partners;
  assert.deepEqual([c.documents, c.total, c.documentsAll, c.totalAll, c.unpaid, c.overdue, c.ledgerBalance, c.share],
    [2, 150000, 3, 170000, 150000, 100000, 150000, 1]);
  assert.deepEqual([c.firstDate, c.lastDate], ['2025-12-01', '2026-02-10']);
});

test('open items: a period on the due date or on the invoice date; the ledger check stays whole', () => {
  const db = setup();
  const march = getOpenItems(db, FIRM, 'receivables', '2026-03-01', { from: '2026-03-01', to: '2026-03-31' });
  assert.deepEqual(march.items.map((i) => i.number), ['V2']); // due 12 March
  assert.deepEqual(march.totals, { unpaid: 50000, overdue: 0, documents: 1 });
  assert.equal(march.reconciliation.invoices, 150000);
  assert.equal(march.reconciliation.matches, true);
  const issuedInJanuary = getOpenItems(db, FIRM, 'receivables', '2026-03-01', { from: '2026-01-01', to: '2026-01-31', by: 'date' });
  assert.deepEqual(issuedInJanuary.items.map((i) => i.number), ['V1']);
  // Open-ended: everything due up to the end of January.
  assert.deepEqual(getOpenItems(db, FIRM, 'receivables', '2026-03-01', { to: '2026-01-31' }).items.map((i) => i.number), ['V1']);
  assert.throws(() => getOpenItems(db, FIRM, 'receivables', '2026-03-01', { from: '2026-03-31', to: '2026-03-01' }), RangeError);
});

test('partners: figures for any period, all time when none is given', () => {
  const db = setup();
  const [feb] = getPartners(db, FIRM, 'clients', { from: '2026-02-01', to: '2026-02-28' }, '2026-03-01').partners;
  assert.deepEqual([feb.documents, feb.total, feb.share], [1, 50000, 1]);
  const [all] = getPartners(db, FIRM, 'clients', {}, '2026-03-01').partners;
  assert.deepEqual([all.documents, all.total], [3, 170000]);
  // A month with no sales: the client is still listed (it has all-time activity), with zero.
  const [none] = getPartners(db, FIRM, 'clients', { from: '2026-05-01', to: '2026-05-31' }, '2026-03-01').partners;
  assert.deepEqual([none.documents, none.total, none.share], [0, 0, 0]);
});

test('API: open items and partners, 400 on bad input', async () => {
  const db = setup();
  const server = createApp(() => db, { today: () => '2026-03-01' }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}/api/firms/${FIRM}`;
  try {
    assert.equal((await (await fetch(`${base}/open-items/receivables`)).json()).totals.overdue, 100000);
    assert.equal((await (await fetch(`${base}/partners/suppliers?year=2026`)).json()).partners[0].name, 'FURNIZOR SRL');
    assert.equal((await fetch(`${base}/open-items/other`)).status, 400);
    assert.equal((await (await fetch(`${base}/partners/clients?from=2026-02-01&to=2026-02-28`)).json()).totals.total, 50000);
    assert.equal((await (await fetch(`${base}/open-items/receivables?to=2026-01-31`)).json()).totals.documents, 1);
    assert.equal((await fetch(`${base}/partners/clients?from=2026-13-01`)).status, 400);
    assert.equal((await fetch(`${base}/open-items/receivables?by=other`)).status, 400);
  } finally {
    server.close();
  }
});
