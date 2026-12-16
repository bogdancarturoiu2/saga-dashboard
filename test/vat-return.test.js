// D300 against the books, on made-up returns in both form versions
// (the 2026 form moved "total TVA dedusă" from row 36 to row 35).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRM, makeFirm } from './fixtures.js';
import { meaningOf, checkVatReturn, vatReturnPeriods } from '../accounting/vat-return.js';

function addReturn(db, period, rows) {
  const add = db.prepare('INSERT INTO vat_return_lines (firm_code, period, row, name, base, vat) VALUES (?, ?, ?, ?, 0, ?)');
  for (const [row, name, lei] of rows) add.run(FIRM, period, row, name, Math.round(lei * 100));
}
// One sale with 210 VAT, one purchase with 105 VAT, settled into 4423.
const month = () => makeFirm([
  [1, '2026-03-10', '4111', '4427', 210],
  [2, '2026-03-12', '4426', '401', 105],
  [3, '2026-03-31', '4427', '4426', 105],
  [3, '2026-03-31', '4427', '4423', 105],
]);

test('rows are recognised by their label, in either form version and with or without diacritics', () => {
  assert.equal(meaningOf('TOTAL TAXA COLECTATA (suma de la rd.1 pâna la rd.18)'), 'collected');
  assert.equal(meaningOf('TOTAL TAXA DEDUSA (rd.34+rd.35+rd.36+rd.37)'), 'deducted');
  assert.equal(meaningOf('Taxă de plată în perioada de raportare (rd.19-rd.36)'), 'payable');
  assert.equal(meaningOf('Taxa de plata in  perioada de raportare'), 'payable');
  assert.equal(meaningOf('Suma negativă a TVA în perioada de raportare (rd.35-rd. 19)'), 'refundable');
  // Similar labels that are NOT the totals we compare.
  assert.equal(meaningOf('SUB-TOTAL TAXA DEDUSA CONFORM ART. 297'), null);
  assert.equal(meaningOf('Suma negativă a TVA cumulate'), null);
});

test('a return that matches the ledger is good, whatever the row numbers', () => {
  const db = month();
  addReturn(db, '2026-03', [
    ['19', 'TOTAL TAXA COLECTATA', 210], ['30', 'TOTAL TAXA DEDUCTIBILA', 105],
    ['35', 'TOTAL TAXA DEDUSA', 105], ['37', 'Taxă de plată în perioada de raportare', 105],
  ]);
  const r = checkVatReturn(db, FIRM, '2026-03');
  assert.equal(r.level, 'good');
  assert.deepEqual(r.rows.map((x) => [x.id, x.d300, x.ledger]), [
    ['collected', 21000, 21000], ['deductible', 10500, 10500], ['payable', 10500, 10500], ['refundable', 0, 0]]);
});

test('whole-lei rounding on the form is not a difference; 10 lei is', () => {
  const db = month();
  addReturn(db, '2026-03', [['19', 'TOTAL TAXA COLECTATA', 211], ['31', 'TOTAL TAXA DEDUCTIBILA', 95],
    ['38', 'Taxă de plată în perioada de raportare', 116]]);
  const r = checkVatReturn(db, FIRM, '2026-03');
  assert.equal(r.rows.find((x) => x.id === 'collected').level, 'good'); // 1 leu: rounding
  assert.equal(r.rows.find((x) => x.id === 'deductible').level, 'warning'); // 10 lei less on the form
  assert.equal(r.level, 'warning');
});

test('deductible VAT matches either the deductible or the deducted total', () => {
  const db = month();
  // Form: 120 deductible, 105 deducted after pro-rata; the books hold 105 on 4426.
  addReturn(db, '2026-03', [['19', 'TOTAL TAXA COLECTATA', 210], ['31', 'TOTAL TAXA DEDUCTIBILA', 120],
    ['36', 'TOTAL TAXA DEDUSA', 105], ['38', 'Taxă de plată în perioada de raportare', 105]]);
  const deductible = checkVatReturn(db, FIRM, '2026-03').rows.find((x) => x.id === 'deductible');
  assert.deepEqual([deductible.level, deductible.d300], ['good', 10500]);
});

test('quarterly returns cover three months; the journal is shown, the ledger decides', () => {
  const db = makeFirm([
    [1, '2026-01-10', '4111', '4427', 100],
    [2, '2026-03-10', '4111', '4427', 100],
    // VAT on cash basis becoming due: in the ledger, not in this quarter's sales journal.
    [3, '2026-02-10', '4428', '4427', 50],
  ]);
  addReturn(db, '2025-12', [['19', 'TOTAL TAXA COLECTATA', 1]]);
  addReturn(db, '2026-03', [['19', 'TOTAL TAXA COLECTATA', 250]]);
  const periods = vatReturnPeriods(db, FIRM);
  assert.deepEqual(periods[0], { period: '2026-03', months: 3 });
  const collected = checkVatReturn(db, FIRM, '2026-03', 3).rows.find((x) => x.id === 'collected');
  assert.deepEqual([collected.level, collected.ledger], ['good', 25000]);
});
