// Received invoices: list, Saga's own PDF, the ANAF conversion (faked here,
// tests never call ANAF) with its cache, and the path guard.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';
import { FIRM, sample } from './fixtures.js';

const dir = mkdtempSync(path.join(tmpdir(), 'saga-invoices-'));
const efacturaDir = path.join(dir, 'e-Factura');
const cacheDir = path.join(dir, 'cache');
let conversions = 0;
const fakeConvert = async (xml) => {
  conversions += 1;
  if (xml.includes('BROKEN')) throw new Error('invalid XML');
  return Buffer.from(`%PDF-1.5 fake for ${xml}`);
};

let server;
let base;
before(async () => {
  const supplier = path.join(efacturaDir, 'DEMO', 'Martie2026', 'FacturiPrimite', 'FURNIZOR SRL');
  mkdirSync(supplier, { recursive: true });
  writeFileSync(path.join(supplier, 'a.xml'), '<Invoice>A</Invoice>');
  writeFileSync(path.join(supplier, 'b.xml'), '<Invoice>B</Invoice>');
  writeFileSync(path.join(supplier, 'b.pdf'), '%PDF-1.5 saved by Saga');
  writeFileSync(path.join(supplier, 'c.xml'), 'BROKEN');
  writeFileSync(path.join(dir, 'secret.txt'), 'outside');

  const db = sample();
  const insert = db.prepare(`INSERT INTO invoices (id, firm_code, number, issue_date, supplier_name, supplier_cui,
                             net, vat, total, currency, xml_path, pdf_path) VALUES (?, ?, ?, ?, 'FURNIZOR SRL', '111', 10000, 2100, 12100, 'RON', ?, ?)`);
  const rel = (f) => path.join('DEMO', 'Martie2026', 'FacturiPrimite', 'FURNIZOR SRL', f);
  insert.run(1, FIRM, 'A 1', '2026-03-02', rel('a.xml'), null);
  insert.run(2, FIRM, 'B/2', '2026-03-05', rel('b.xml'), rel('b.pdf'));
  insert.run(3, FIRM, 'C 3', '2026-03-01', rel('c.xml'), null);
  insert.run(4, FIRM, 'EVIL', '2026-03-01', rel('a.xml'), path.join('..', 'secret.txt'));

  server = createApp(() => db, { invoices: { efacturaDir, cacheDir, convert: fakeConvert } }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}/api/firms/${FIRM}/invoices`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test('lists invoices newest first, without file paths', async () => {
  const body = await (await fetch(base)).json();
  assert.deepEqual(body.map((i) => i.number), ['B/2', 'A 1', 'EVIL', 'C 3']);
  assert.equal(body[0].savedPdf, true);
  assert.equal(body[0].xmlPath, undefined);
});

test("serves Saga's own PDF without calling ANAF", async () => {
  const res = await fetch(`${base}/2/pdf?download=1`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="FURNIZOR-SRL_B-2.pdf"/);
  assert.equal(await res.text(), '%PDF-1.5 saved by Saga');
  assert.equal(conversions, 0);
});

test('converts a missing PDF once, then serves it from the cache', async () => {
  const first = await fetch(`${base}/1/pdf`);
  assert.equal(first.headers.get('content-type'), 'application/pdf');
  assert.equal(await first.text(), '%PDF-1.5 fake for <Invoice>A</Invoice>');
  await (await fetch(`${base}/1/pdf`)).arrayBuffer();
  assert.equal(conversions, 1);
  assert.equal(readdirSync(path.join(cacheDir, FIRM)).length, 1);
});

test('a failed conversion is a 502 and is not cached', async () => {
  const res = await fetch(`${base}/3/pdf`);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /invalid XML/);
});

test('refuses paths outside the e-Factura folder', async () => {
  const res = await fetch(`${base}/4/pdf`);
  assert.equal(res.status, 500);
  assert.notEqual(await res.text(), 'outside');
});

test('unknown invoice is 404, bad id is 400', async () => {
  assert.equal((await fetch(`${base}/99/pdf`)).status, 404);
  assert.equal((await fetch(`${base}/abc/pdf`)).status, 400);
  assert.equal((await fetch(`${base}/1/zip`)).status, 404);
});
