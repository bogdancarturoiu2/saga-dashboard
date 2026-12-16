-- Our own copy of the Saga data. Shared by the Python importer (writes)
-- and the Node server (reads). Safe to delete: re-running the import rebuilds it.

-- Money is stored as INTEGER bani (1 leu = 100 bani), never as REAL.
-- REAL is binary floating point: 0.1 + 0.2 = 0.30000000000000004, and those
-- errors add up across thousands of entries until totals stop matching Saga.

CREATE TABLE IF NOT EXISTS firms (
  code           TEXT PRIMARY KEY,      -- Saga folder number, e.g. '0001'
  name           TEXT,                  -- from Saga's firm list (config.fdb, table FIRME)
  cui            TEXT,                  -- fiscal code, same source
  caen           TEXT,
  vat_payer      INTEGER,               -- 1 / 0, from SOCIET.PLATA_TVA
  imported_at    TEXT NOT NULL,         -- ISO timestamp of the last import
  backup_file    TEXT NOT NULL,         -- which Saga backup the data came from
  backup_date    TEXT NOT NULL          -- data is current only up to this moment
);

CREATE TABLE IF NOT EXISTS accounts (
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  account        TEXT NOT NULL,         -- e.g. '4426', '5121.01'
  name           TEXT,
  type           TEXT,                  -- A (activ), P (pasiv), B (bifunctional)
  opening_debit  INTEGER NOT NULL DEFAULT 0,  -- bani, start of the year
  opening_credit INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (firm_code, account)
);

CREATE TABLE IF NOT EXISTS entries (
  id             INTEGER PRIMARY KEY,
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  note_id        INTEGER,               -- Saga REGISTRU.ID_NOTA (one note = several lines)
  date           TEXT NOT NULL,         -- 'YYYY-MM-DD': sorts and compares correctly as text
  debit_account  TEXT NOT NULL,
  credit_account TEXT NOT NULL,
  amount         INTEGER NOT NULL,      -- bani; negative = storno
  explanation    TEXT,
  validated      INTEGER NOT NULL       -- 1 / 0
);

-- Almost every query filters by firm and period, so this index turns a scan
-- of every entry of every firm into a direct jump to the right rows.
CREATE INDEX IF NOT EXISTS idx_entries_firm_date ON entries (firm_code, date);

CREATE TABLE IF NOT EXISTS imports (
  id             INTEGER PRIMARY KEY,
  firm_code      TEXT NOT NULL,
  started_at     TEXT NOT NULL,
  finished_at    TEXT,
  backup_file    TEXT,
  entries_count  INTEGER,
  status         TEXT NOT NULL,         -- 'ok' / 'error'
  error          TEXT
);

-- Tax declarations prepared in Saga (D100, D112, D300): one row per form and
-- period. Due dates and amounts are Saga's own, so the calendar never relies on
-- rules we wrote ourselves.
CREATE TABLE IF NOT EXISTS declarations (
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  form           TEXT NOT NULL,         -- 'D100' | 'D112' | 'D300'
  period         TEXT NOT NULL,         -- 'YYYY-MM' (last month of a quarter for quarterly forms)
  due_date       TEXT,                  -- 'YYYY-MM-DD'
  amount         INTEGER,               -- bani owed in total; NULL when Saga keeps no total (D300)
  PRIMARY KEY (firm_code, form, period)
);

-- The VAT return (D300) as Saga prepared it, row by row ('9', '19', '12.1'...).
-- Only non-zero rows; a missing row is 0. Saga keeps whole lei, stored here as bani.
CREATE TABLE IF NOT EXISTS vat_return_lines (
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  period         TEXT NOT NULL,         -- 'YYYY-MM' (last month of the quarter for quarterly payers)
  row            TEXT NOT NULL,
  name           TEXT,                  -- the row's label on the form: row numbers change between form versions, labels do not
  base           INTEGER NOT NULL,      -- bani
  vat            INTEGER NOT NULL,      -- bani
  PRIMARY KEY (firm_code, period, row)
);

-- The non-zero lines of D100 / D112: what exactly is owed, per budget code.
CREATE TABLE IF NOT EXISTS obligations (
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  form           TEXT NOT NULL,
  period         TEXT NOT NULL,
  code           TEXT,
  name           TEXT,
  amount         INTEGER NOT NULL,      -- bani
  due_date       TEXT
);

-- Received e-Factura invoices, indexed from the files Saga downloads from ANAF
-- (C:\SAGA C.3.0\e-Factura\<firm>\<month>\FacturiPrimite\<supplier>\).
-- Paths are relative to that e-Factura folder; the files stay where Saga keeps them.
CREATE TABLE IF NOT EXISTS invoices (
  id             INTEGER PRIMARY KEY,
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  number         TEXT,
  issue_date     TEXT,                  -- 'YYYY-MM-DD'
  due_date       TEXT,
  type_code      TEXT,                  -- 380 invoice, 381 credit note, ...
  currency       TEXT,
  supplier_name  TEXT,
  supplier_cui   TEXT,
  net            INTEGER,               -- in the invoice currency, x100 (bani for RON)
  vat            INTEGER,
  total          INTEGER,
  xml_path       TEXT NOT NULL,
  zip_path       TEXT,                  -- ANAF original: XML + ANAF signature
  pdf_path       TEXT                   -- only when Saga saved a PDF too
);
CREATE INDEX IF NOT EXISTS idx_invoices_firm_date ON invoices (firm_code, issue_date);

-- Purchase and sales documents behind Saga's VAT journals (Jurnal de
-- cumpărări / vânzări), from INTRARI / IESIRI. Amounts in bani.
CREATE TABLE IF NOT EXISTS vat_documents (
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  journal        TEXT NOT NULL,         -- 'purchases' | 'sales'
  saga_id        INTEGER NOT NULL,      -- ID_INTRARE / ID_IESIRE
  number         TEXT,
  date           TEXT NOT NULL,         -- 'YYYY-MM-DD', the date the journal is kept by
  kind           TEXT,                  -- Saga's TIP, kept as-is (blank = invoice)
  cash_vat       INTEGER NOT NULL,      -- 1 = TVA la încasare
  partner_name   TEXT,
  partner_cui    TEXT,                  -- NULL for private persons: their code is a CNP
  base           INTEGER NOT NULL,
  vat            INTEGER NOT NULL,
  total          INTEGER NOT NULL,
  partner_code   TEXT,                  -- Saga's partner code (CLIENTI / FURNIZORI .COD)
  account        TEXT,                  -- 4111.xxxxx / 401.xxxxx; 5311 for a cash sale
  due_date       TEXT,                  -- 'YYYY-MM-DD'
  unpaid         INTEGER NOT NULL DEFAULT 0, -- what Saga still shows as not paid (NEACHITAT)
  PRIMARY KEY (firm_code, journal, saga_id)
);
CREATE INDEX IF NOT EXISTS idx_vat_documents_date ON vat_documents (firm_code, journal, date);

-- The same documents split by VAT rate: the journal has one column pair per rate.
CREATE TABLE IF NOT EXISTS vat_lines (
  firm_code      TEXT NOT NULL,
  journal        TEXT NOT NULL,
  saga_id        INTEGER NOT NULL,
  rate           INTEGER NOT NULL,      -- 21, 19, 11, 9, 5, 0
  base           INTEGER NOT NULL,
  vat            INTEGER NOT NULL,
  PRIMARY KEY (firm_code, journal, saga_id, rate)
);

-- Clients and suppliers as Saga keeps them: only what the app shows. Saga's
-- CLIENTI also holds ID-card data and phone numbers; those are never copied.
CREATE TABLE IF NOT EXISTS partners (
  firm_code      TEXT NOT NULL REFERENCES firms(code),
  kind           TEXT NOT NULL,         -- 'client' | 'supplier'
  code           TEXT NOT NULL,
  name           TEXT,
  cui            TEXT,                  -- NULL for private persons (their code is a CNP)
  account        TEXT,                  -- the partner's analytic account, e.g. 401.00031
  PRIMARY KEY (firm_code, kind, code)
);

-- What the importer found on this PC's Saga install, for the web app (which
-- only reads the database). One row per fact:
--   efactura_dir       Saga's folder of invoices downloaded from SPV, '' if none was found
--   efactura_searched  where the importer looked for it (shown when nothing was found)
CREATE TABLE IF NOT EXISTS install_info (
  key            TEXT PRIMARY KEY,
  value          TEXT
);
