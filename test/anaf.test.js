// Supplier checks with ANAF, without calling ANAF: its answers are faked here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { romanianCui, summarize, assessSupplier, fetchVatStatus } from '../services/anaf.js';
import { createApp } from '../app.js';
import { FIRM, sample } from './fixtures.js';

// The shape of one ANAF v9 "found" entry, trimmed to the fields we read.
const anafEntry = (cui, { vat = true, vatEnded = '', cash = false, inactiveFrom = '', deregistered = '', state = 'INREGISTRAT din data 01.01.2000' } = {}) => ({
  date_generale: { cui, denumire: `FIRMA ${cui} SRL`, statusRO_e_Factura: true, stare_inregistrare: state },
  inregistrare_scop_Tva: { scpTVA: vat && !vatEnded,
    perioade_TVA: vat ? [{ data_inceput_ScpTVA: '2001-12-01', data_sfarsit_ScpTVA: vatEnded }] : [] },
  inregistrare_RTVAI: { statusTvaIncasare: cash, dataInceputTvaInc: cash ? '2025-01-01' : '' },
  stare_inactiv: { statusInactivi: Boolean(inactiveFrom), dataInactivare: inactiveFrom, dataRadiere: deregistered },
});

test('romanianCui keeps Romanian tax IDs only', () => {
  assert.deepEqual(['RO1234567', ' 1234567', 'RO 12', 'DE123456789', '', null, '1'].map(romanianCui),
    [1234567, 1234567, 12, null, null, null, null]);
});

test('assessSupplier: one verdict per situation', () => {
  const verdict = (entry, activity) => assessSupplier(summarize(entry), activity);
  assert.equal(verdict(anafEntry(10)).level, 'good');
  assert.equal(verdict(anafEntry(10, { cash: true })).label, 'TVA la încasare');
  assert.equal(verdict(anafEntry(10, { vat: false }), { vat: 0 }).level, 'good');
  assert.equal(verdict(anafEntry(10, { vat: false }), { vat: 2100 }).level, 'warning');
  const inactive = verdict(anafEntry(10, { inactiveFrom: '2026-02-01' }), { lastDate: '2026-03-01' });
  assert.equal(inactive.level, 'bad');
  assert.match(inactive.detail, /din 01\.02\.2026.*nu e deductibil/);
  // Inactive or deregistered after the last invoice: worth knowing, not a VAT problem.
  assert.equal(verdict(anafEntry(10, { inactiveFrom: '2026-02-01' }), { lastDate: '2026-01-15' }).level, 'warning');
  assert.equal(verdict(anafEntry(10, { deregistered: '2025-05-05' }), { lastDate: '2025-01-01' }).level, 'unknown');
  assert.equal(verdict(anafEntry(10, { deregistered: '2025-05-05' }), { lastDate: '2025-06-01' }).level, 'bad');
  // Merged in 2025: it was a VAT payer for the 2024 invoices, not for 2026 ones.
  const merged = { vatEnded: '2025-09-30', state: 'DIZOLVARE FARA LICHIDARE(FUZIUNE) din data 30.09.2025' };
  assert.equal(verdict(anafEntry(10, merged), { lastDate: '2024-10-26', vat: 2100 }).label, 'Nu mai funcționează');
  assert.equal(verdict(anafEntry(10, merged), { lastDate: '2026-01-10', vat: 2100 }).level, 'warning');
  // A move to another tax office is an ordinary state of a working firm.
  assert.equal(verdict(anafEntry(10, { state: 'Transfer(sosire) din data 23.06.2016' })).level, 'good');
  assert.equal(assessSupplier({ notFound: true }).label, 'Negăsit la ANAF');
  assert.equal(assessSupplier(null).label, 'Neverificat');
});

test('fetchVatStatus asks at most 100 tax IDs per request', async () => {
  const calls = [];
  const fakeFetch = async (url, { body }) => {
    const asked = JSON.parse(body);
    calls.push(asked.length);
    return { ok: true, json: async () => ({ found: asked.filter((a) => a.cui !== 999).map((a) => anafEntry(a.cui)), notFound: asked.some((a) => a.cui === 999) ? [999] : [] }) };
  };
  const cuis = Array.from({ length: 150 }, (_, i) => i + 10).concat(999, 10); // 10 twice: asked once
  const result = await fetchVatStatus(cuis, '2026-03-01', { fetchFn: fakeFetch, pauseMs: 0 });
  assert.deepEqual(calls, [100, 51]);
  assert.equal(result.size, 151);
  assert.deepEqual(result.get(999), { cui: 999, notFound: true });
});

test('API: check suppliers, keep the answers, raise alerts', async () => {
  const db = sample();
  db.prepare("INSERT INTO partners (firm_code, kind, code, name, cui, account) VALUES (?, 'supplier', 'F1', 'FURNIZOR INACTIV SRL', 'RO111', '401.00001'), (?, 'supplier', 'F2', 'FURNIZOR BUN SRL', '222', '401.00002'), (?, 'supplier', 'F3', 'FURNIZOR STRAIN', 'DE999', '401.00003')").run(FIRM, FIRM, FIRM);
  const doc = db.prepare(`INSERT INTO vat_documents (firm_code, journal, saga_id, number, date, cash_vat, partner_code, base, vat, total)
                          VALUES (?, 'purchases', ?, 'X', ?, 0, ?, 0, 100, 0)`);
  doc.run(FIRM, 1, '2026-03-05', 'F1');
  doc.run(FIRM, 2, '2026-03-06', 'F2');
  doc.run(FIRM, 3, '2026-03-07', 'F3');

  let store = {};
  const cache = { read: async () => store, merge: async (m, checkedOn) => { for (const [k, v] of m) store[k] = { ...v, checkedOn }; return store; } };
  let asked = [];
  const fetchStatus = async (cuis) => {
    asked = cuis;
    return new Map(cuis.map((c) => [c, summarize(anafEntry(c, c === 111 ? { inactiveFrom: '2026-01-10' } : {}))]));
  };
  const server = createApp(() => db, { today: () => '2026-03-31', anaf: { cache, fetchStatus } }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}/api/firms/${FIRM}`;
  try {
    const before = await (await fetch(`${base}/suppliers/anaf`)).json();
    assert.equal(before.unchecked, 2); // the foreign supplier cannot be checked

    const after = await (await fetch(`${base}/suppliers/anaf`, { method: 'POST' })).json();
    assert.deepEqual(asked.sort(), [111, 222]);
    assert.deepEqual(after.counts, { bad: 1, warning: 0, info: 0, good: 1, unknown: 1 });
    assert.equal(after.checkedOn, '2026-03-31');

    // Checked today: a second press does not ask ANAF again, unless forced.
    asked = [];
    await fetch(`${base}/suppliers/anaf`, { method: 'POST' });
    assert.deepEqual(asked, []);

    const { alerts } = await (await fetch(`${base}/alerts`)).json();
    const anaf = alerts.find((a) => a.kind === 'anaf-supplier');
    assert.equal(anaf.level, 'bad');
    assert.match(anaf.detail, /FURNIZOR INACTIV SRL/);
  } finally {
    server.close();
  }
});
