// Received e-Factura invoices: list, PDF and the original ANAF archive.
// Files are read from Saga's e-Factura folder (never written there). A PDF
// missing from Saga is made once by ANAF's public XML -> PDF converter and kept
// in data-private/, so each invoice goes to ANAF at most once.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BadRequest } from './errors.js';
import { checkInvoices } from '../accounting/invoice-check.js';

// A stored relative path must stay inside its base folder: a tampered
// database row like "..\\..\\Windows\\..." must not reach other files.
function inside(base, relative) {
  const root = path.resolve(base);
  const full = path.resolve(root, relative);
  if (!full.startsWith(root + path.sep)) throw new Error(`path outside ${root}`);
  return full;
}

// "FURNIZOR SRL", "4500 2187/013" -> "FURNIZOR-SRL_4500-2187-013.pdf"
const fileName = (inv, ext) =>
  `${[inv.supplierName, inv.number].map((s) => String(s ?? '').replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '')).join('_')}.${ext}`;

const COLUMNS = `id, number, issue_date AS issueDate, due_date AS dueDate, type_code AS typeCode, currency,
  supplier_name AS supplierName, supplier_cui AS supplierCui, net, vat, total,
  xml_path AS xmlPath, zip_path AS zipPath, pdf_path AS pdfPath`;

export function addInvoiceRoutes(router, db, { legacyEfacturaDir = null, cacheDir, convert }) {
  // Saga's e-Factura folder as the importer found it: its name differs between
  // installs, so only the importer looks for it, and the stored invoice paths
  // are relative to exactly that folder. Read on each request, because an
  // import can run while the server is up.
  const folderInfo = () => {
    const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'install_info'").get();
    const facts = Object.fromEntries((hasTable ? db.prepare('SELECT key, value FROM install_info').all() : [])
      .map((r) => [r.key, r.value]));
    // A database imported before the importer recorded the folder: that
    // importer always read SAGA_DIR\e-Factura, so its rows point there.
    if (!('efactura_dir' in facts)) return { folder: legacyEfacturaDir, searchedIn: null, known: false };
    return { folder: facts.efactura_dir || null, searchedIn: facts.efactura_searched ?? null, known: true };
  };
  const efacturaDir = () => {
    const { folder } = folderInfo();
    if (!folder) throw new Error('e-Factura folder not found');
    return folder;
  };

  const find = (firm, id) => {
    if (!/^\d+$/.test(id)) throw new BadRequest('invoice id must be a number');
    return db.prepare(`SELECT ${COLUMNS} FROM invoices WHERE firm_code = ? AND id = ?`).get(firm, Number(id));
  };
  const send = (res, req, buffer, name, type) => {
    // ?download=1 saves the file; otherwise the browser shows it in a tab.
    const disposition = req.query.download ? 'attachment' : 'inline';
    res.set('Content-Type', type);
    res.set('Content-Disposition', `${disposition}; filename="${name}"`);
    res.send(buffer);
  };

  router.get('/:code/invoices', (req, res) => {
    const rows = db.prepare(`SELECT ${COLUMNS} FROM invoices WHERE firm_code = ?
                             ORDER BY issue_date DESC, id DESC`).all(req.params.code);
    const { byId } = checkInvoices(db, req.params.code);
    res.json(rows.map(({ xmlPath, zipPath, pdfPath, ...inv }) => ({
      ...inv, hasZip: Boolean(zipPath), savedPdf: Boolean(pdfPath),
      saga: byId.get(inv.id) ?? { status: 'missing', match: null },
    })));
  });

  // Lets the page say "folder not found" instead of showing an empty list.
  router.get('/:code/invoices/folder', (req, res) => {
    const { folder, searchedIn, known } = folderInfo();
    res.json({ known, found: Boolean(folder), folder, searchedIn });
  });

  router.get('/:code/invoices/:id/pdf', async (req, res) => {
    const inv = find(req.params.code, req.params.id);
    if (!inv) return res.status(404).json({ error: 'invoice not found' });
    const name = fileName(inv, 'pdf');

    if (inv.pdfPath) return send(res, req, await readFile(inside(efacturaDir(), inv.pdfPath)), name, 'application/pdf');

    // Cache key from the file path, not the row id: ids change on every import.
    const cached = path.join(cacheDir, req.params.code, `${createHash('sha1').update(inv.xmlPath).digest('hex')}.pdf`);
    if (existsSync(cached)) return send(res, req, await readFile(cached), name, 'application/pdf');

    // Read outside the try: a missing file is our problem (500), not ANAF's (502).
    const xml = await readFile(inside(efacturaDir(), inv.xmlPath), 'utf8');
    let pdf;
    try {
      pdf = await convert(xml);
    } catch (err) {
      return res.status(502).json({ error: `ANAF nu a putut genera PDF-ul: ${err.message}` });
    }
    await mkdir(path.dirname(cached), { recursive: true });
    await writeFile(cached, pdf);
    send(res, req, pdf, name, 'application/pdf');
  });

  router.get('/:code/invoices/:id/zip', async (req, res) => {
    const inv = find(req.params.code, req.params.id);
    if (!inv?.zipPath) return res.status(404).json({ error: 'original archive not found' });
    send(res, req, await readFile(inside(efacturaDir(), inv.zipPath)), fileName(inv, 'zip'), 'application/zip');
  });
}

// ANAF's public converter (no login): UBL XML in, PDF out. "DA" = convert
// without re-validating; the invoice was already validated when it was sent.
export async function anafConvert(xml) {
  const res = await fetch('https://webservicesp.anaf.ro/prod/FCTEL/rest/transformare/FACT1/DA', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: xml,
    signal: AbortSignal.timeout(30_000),
  });
  const body = Buffer.from(await res.arrayBuffer());
  // ANAF answers errors with HTTP 200 and a JSON body, so check the bytes.
  if (!res.ok || body.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error(body.toString('utf8', 0, 300) || `HTTP ${res.status}`);
  }
  return body;
}
