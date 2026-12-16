"""Import Saga C firms into our SQLite database.

Usage:  python importer/import_firm.py 0001 [0002 ...]
        python importer/import_firm.py --all

Flow:   latest Saga backup (.zip)  ->  extracted copy in data-private/work/
        ->  brought online (gfix)  ->  read-only query (Firebird embedded)
        ->  data-private/app.sqlite

Safety: we only ever READ from Saga's folder. Firm data comes from the backup
zips; firm names come from a copy of config.fdb. The live Saga databases are
never opened, so the importer cannot damage Saga, even with a bug in this script.
"""

import os
import shutil
import sqlite3
import subprocess
import sys
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from firebird.driver import connect, driver_config

# Defaults match a standard Saga C install; env vars allow another PC
# (e.g. mum's) without editing code.
SAGA_DIR = Path(os.environ.get("SAGA_DIR", r"C:\SAGA C.3.0"))
FIREBIRD_DIR = Path(os.environ.get("FIREBIRD_DIR", r"C:\Program Files\Firebird\Firebird30_Saga"))
# Only for a Saga that keeps its e-Factura downloads outside its own folder;
# otherwise the folder is found by find_efactura_dir().
EFACTURA_DIR = Path(os.environ["EFACTURA_DIR"]) if os.environ.get("EFACTURA_DIR") else None

PROJECT_DIR = Path(__file__).resolve().parent.parent
PRIVATE_DIR = PROJECT_DIR / "data-private"
WORK_DIR = PRIVATE_DIR / "work"
SQLITE_PATH = Path(os.environ.get("APP_DB", PRIVATE_DIR / "app.sqlite"))
SCHEMA_PATH = PROJECT_DIR / "db" / "schema.sql"

# Saga's databases are created with this character set; reading them with
# another one would corrupt Romanian characters.
SAGA_CHARSET = "WIN1252"


def find_latest_backup(firm_code: str) -> Path:
    folder = SAGA_DIR / "salv_bd" / firm_code
    backups = list(folder.glob("*.zip"))
    if not backups:
        raise FileNotFoundError(f"No Saga backups found in {folder}")
    # Modification time, not the file name: names are dd-mm-yyyy, which does
    # not sort chronologically as text (01-12-2026 < 31-01-2025).
    return max(backups, key=lambda p: p.stat().st_mtime)


def extract_copy(backup: Path, firm_code: str) -> Path:
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    target = WORK_DIR / f"{firm_code}.fdb"
    with zipfile.ZipFile(backup) as archive:
        member = next((n for n in archive.namelist() if n.upper().endswith(".FDB")), None)
        if member is None:
            raise ValueError(f"{backup.name} contains no .FDB database")
        with archive.open(member) as src, open(target, "wb") as dst:
            shutil.copyfileobj(src, dst)
    return target


def bring_online(db_path: Path) -> None:
    # Saga shuts the database down before backing it up, so the copy refuses
    # connections until it is marked online. This changes only our copy.
    result = subprocess.run(
        [str(FIREBIRD_DIR / "gfix.exe"), "-user", "SYSDBA", "-online", str(db_path)],
        capture_output=True, text=True,
    )
    # gfix also exits non-zero when the database is already online; that is fine.
    if result.returncode != 0 and "shutdown" in result.stderr.lower():
        raise RuntimeError(f"gfix could not bring the copy online: {result.stderr.strip()}")


def read_firm_registry() -> dict:
    """Saga's own list of firms: {code: {"name", "cui"}}. Names are optional:
    if config.fdb cannot be read, the import goes on and the UI shows codes."""
    source = SAGA_DIR / "config.fdb"
    copy = WORK_DIR / "config-copy.fdb"
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    driver_config.fb_client_library.value = str(FIREBIRD_DIR / "fbclient.dll")
    try:
        # Copy first, then open the copy: we never open a live Saga file.
        shutil.copyfile(source, copy)
        with connect(str(copy), user="SYSDBA", charset=SAGA_CHARSET) as con:
            cur = con.cursor()
            # Only these columns. The same file holds Saga users and their
            # passwords (table OAMENI): we never read that table.
            cur.execute("SELECT COD, NUME, COD_FISCAL FROM FIRME")
            return {clean(cod): {"name": clean(nume), "cui": clean(cui)}
                    for cod, nume, cui in cur.fetchall()}
    except Exception as exc:
        print(f"Warning: could not read firm names from {source}: {exc}", file=sys.stderr)
        return {}
    finally:
        copy.unlink(missing_ok=True)


def firm_codes_with_backups() -> list:
    folder = SAGA_DIR / "salv_bd"
    return sorted(p.name for p in folder.iterdir()
                  if p.is_dir() and p.name.isdigit() and any(p.glob("*.zip")))


def to_bani(value) -> int:
    # Decimal -> integer bani with exact rounding (no float in between).
    return int((Decimal(value or 0) * 100).quantize(Decimal("1")))


def romanian(text):
    """Saga's D300 labels are Romanian text (Windows-1250) that we read as
    Windows-1252 (the database's declared charset), so "plată" arrives as
    "platã". Re-reading the same bytes as 1250 gives the real letters."""
    if not isinstance(text, str):
        return text
    try:
        return text.encode("cp1252").decode("cp1250")
    except UnicodeError:
        return text


def clean(text):
    # Firebird CHAR columns are padded with spaces to their full length.
    return text.strip() if isinstance(text, str) else text


def read_saga(db_path: Path) -> dict:
    driver_config.fb_client_library.value = str(FIREBIRD_DIR / "fbclient.dll")
    # Embedded mode: a local file path (no host) opens the file directly,
    # without the Saga server, so no server password is involved.
    with connect(str(db_path), user="SYSDBA", charset=SAGA_CHARSET) as con:
        cur = con.cursor()

        cur.execute("SELECT COD_CAEN, PLATA_TVA FROM SOCIET")
        caen, vat = cur.fetchone()

        cur.execute("SELECT CONT, DENUMIRE, TIP, DEB_INIT, CRED_INIT FROM CONTURI")
        accounts = [
            (clean(cont), clean(name), clean(tip), to_bani(d), to_bani(c))
            for cont, name, tip, d, c in cur.fetchall()
        ]

        cur.execute(
            "SELECT ID_NOTA, DATA, CONT_D, CONT_C, SUMA, EXPLICATIE, VALIDAT FROM REGISTRU"
        )
        entries = [
            (int(nota) if nota is not None else None, data.isoformat(), clean(cd), clean(cc),
             to_bani(suma), clean(expl), 1 if clean(valid) else 0)
            for nota, data, cd, cc, suma, expl, valid in cur.fetchall()
        ]

        declarations, obligations, vat_return = read_declarations(cur)
        vat_documents, vat_lines, partner_rows = read_vat_journals(cur)

    return {
        "vat_documents": vat_documents,
        "vat_lines": vat_lines,
        "partners": partner_rows,
        "declarations": declarations,
        "obligations": obligations,
        "vat_return": vat_return,
        "caen": clean(caen),
        "vat_payer": 1 if clean(vat) else 0,
        "accounts": accounts,
        "entries": entries,
    }


def read_declarations(cur):
    """D100 and D112 (Saga tables D100_DET, DU_A) with Saga's own amounts and
    due dates, plus the periods for which a D300 VAT return was prepared.
    Only aggregate, per-budget-code tables: never the per-employee ones
    (DU_SAL holds personal data such as CNP)."""
    declarations, obligations = {}, []
    for form, table in (("D100", "D100_DET"), ("D112", "DU_A")):
        cur.execute(f'SELECT "an", LUNA, COD, DENUMIRE, DATORAT, SCADENTA FROM {table}')
        for year, month, code, name, owed, due in cur.fetchall():
            period = f"{int(year):04d}-{int(month):02d}"
            due_iso = due.isoformat() if due else None
            amount = to_bani(owed)
            key = (form, period)
            total = declarations.get(key, (due_iso, 0))
            declarations[key] = (total[0] or due_iso, total[1] + amount)
            if amount:
                obligations.append((form, period, str(code).strip(), clean(name), amount, due_iso))

    # D300 row by row (RAND = the row number printed on the form, VALOARE = base).
    # Saga keeps a row even when it is zero; only the others are worth storing.
    cur.execute('SELECT "an", LUNA, RAND, DENUMIRE, VALOARE, TVA FROM D300')
    vat_return = {}
    for year, month, row, name, base, vat in cur.fetchall():
        period = f"{int(year):04d}-{int(month):02d}"
        # Saga stores no due date for D300; the legal one is the 25th of the
        # month after the period (Codul fiscal, art. 323).
        y, m = (int(year), int(month) + 1) if int(month) < 12 else (int(year) + 1, 1)
        declarations[("D300", period)] = (f"{y:04d}-{m:02d}-25", None)
        base, vat = to_bani(base), to_bani(vat)
        if base or vat:
            vat_return[(period, clean(row))] = (romanian(clean(name)), base, vat)

    return ([(form, period, due, amount) for (form, period), (due, amount) in declarations.items()],
            obligations,
            [(period, row, name, base, vat) for (period, row), (name, base, vat) in vat_return.items()])


# Saga keeps purchases and sales in twin tables; only the names differ.
JOURNALS = {
    "purchases": ("INTRARI", "INTR_DET", "ID_INTRARE", "NR_INTRARE", "FURNIZORI", "CONT_FUR", "supplier"),
    "sales": ("IESIRI", "IES_DET", "ID_IESIRE", "NR_IESIRE", "CLIENTI", "CONT_CLI", "client"),
}


def partner_cui(code):
    """Company tax ID, or None for a private person. Saga keeps a client's
    CNP in the same column; a CNP has 13 digits, a CUI at most 10. We never
    copy CNPs out of Saga."""
    digits = plain_cui(code)
    return None if not digits or len(digits) == 13 else clean(code)


def read_vat_journals(cur):
    """Documents of the purchase and sales journals with their per-rate split.
    From the partner tables only code, name and tax ID are read: CLIENTI also
    holds ID-card data (BI_SERIE, BI_NUMAR) that the app has no use for."""
    documents, lines, partner_rows = [], [], []
    for journal, (head, detail, key, number, partners, account, kind_name) in JOURNALS.items():
        cur.execute(f"""SELECT h.{key}, h.{number}, h.DATA, h.TIP, h.TVAI, p.DENUMIRE, p.COD_FISCAL,
                               h.BAZA_TVA, h.TVA, h.TOTAL, h.COD, h.{account}, h.SCADENT, h.NEACHITAT
                        FROM {head} h LEFT JOIN {partners} p ON p.COD = h.COD""")
        for (saga_id, nr, date, kind, cash_vat, name, cui, base, vat, total,
             partner_code, doc_account, due, unpaid) in cur.fetchall():
            documents.append((journal, int(saga_id), clean(nr), date.isoformat(), clean(kind) or None,
                              1 if cash_vat else 0, clean(name), partner_cui(cui),
                              to_bani(base), to_bani(vat), to_bani(total), clean(partner_code),
                              clean(doc_account), due.isoformat() if due else None, to_bani(unpaid)))
        # Only these four columns: CLIENTI also has ID-card data and phone numbers.
        cur.execute(f"SELECT COD, DENUMIRE, COD_FISCAL, ANALITIC FROM {partners}")
        for code, name, cui, analytic in cur.fetchall():
            partner_rows.append((kind_name, clean(code), clean(name), partner_cui(cui), clean(analytic) or None))
        cur.execute(f"SELECT {key}, TVA_ART, SUM(VALOARE), SUM(TVA_DED) FROM {detail} GROUP BY 1, 2")
        for saga_id, rate, base, vat in cur.fetchall():
            lines.append((journal, int(saga_id), int(rate or 0), to_bani(base), to_bani(vat)))
    return documents, lines, partner_rows


UBL = {
    "cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
    "cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
}


def plain_cui(value):
    # "RO1234567" and "1234567" are the same company: compare digits only.
    return "".join(ch for ch in (value or "") if ch.isdigit()) or None


def parse_invoice(path: Path) -> dict:
    """The few fields we list from a UBL (CIUS-RO) invoice. ElementTree does
    not fetch external entities, so a hostile file cannot read local files."""
    root = ET.parse(path).getroot()

    def text(xpath, node=root):
        found = node.find(xpath, UBL)
        return found.text.strip() if found is not None and found.text else None

    def party_cui(party):
        return plain_cui(text("cac:Party/cac:PartyTaxScheme/cbc:CompanyID", party)
                         or text("cac:Party/cac:PartyLegalEntity/cbc:CompanyID", party))

    supplier = root.find("cac:AccountingSupplierParty", UBL)
    customer = root.find("cac:AccountingCustomerParty", UBL)
    totals = root.find("cac:LegalMonetaryTotal", UBL)
    money = lambda xp: to_bani(text(xp, totals)) if totals is not None and text(xp, totals) else None
    return {
        "number": text("cbc:ID"),
        "issue_date": text("cbc:IssueDate"),
        "due_date": text("cbc:DueDate"),
        "type_code": text("cbc:InvoiceTypeCode") or text("cbc:CreditNoteTypeCode"),
        "currency": text("cbc:DocumentCurrencyCode"),
        "supplier_name": supplier is not None and (
            text("cac:Party/cac:PartyLegalEntity/cbc:RegistrationName", supplier)
            or text("cac:Party/cac:PartyName/cbc:Name", supplier)),
        "supplier_cui": party_cui(supplier) if supplier is not None else None,
        "customer_cui": party_cui(customer) if customer is not None else None,
        "net": money("cbc:TaxExclusiveAmount"),
        "total": money("cbc:TaxInclusiveAmount"),
    }


def find_efactura_dir():
    """Saga's folder of invoices downloaded from SPV, or None.

    Its name differs between Saga installs ("e-Factura", "e-Facturi"), so it is
    recognised by its layout, <firm>/<month>/FacturiPrimite, not by its name.
    """
    if EFACTURA_DIR:
        return EFACTURA_DIR if EFACTURA_DIR.is_dir() else None
    if not SAGA_DIR.is_dir():
        return None
    # Folders named like "e-Fact..." first: usually the first one tried is it.
    folders = sorted((p for p in SAGA_DIR.iterdir() if p.is_dir()),
                     key=lambda p: (not p.name.lower().startswith("e-fact"), p.name.lower()))
    return next((p for p in folders if next(p.glob("*/*/FacturiPrimite"), None)), None)


def save_install_info(facts: dict) -> None:
    con = open_sqlite()
    try:
        with con:
            con.executemany("INSERT OR REPLACE INTO install_info (key, value) VALUES (?, ?)", facts.items())
    finally:
        con.close()


def read_received_invoices(registry: dict, base: Path) -> dict:
    """{firm_code: [invoice rows]} from every FacturiPrimite folder under base."""
    by_cui = {plain_cui(info.get("cui")): code for code, info in registry.items() if info.get("cui")}
    result, skipped = {}, 0
    for xml_path in base.glob("*/*/FacturiPrimite/**/*.xml"):
        try:
            inv = parse_invoice(xml_path)
        except ET.ParseError:
            skipped += 1
            continue
        code = by_cui.get(inv.pop("customer_cui"))
        if code is None:
            skipped += 1
            continue
        stem = xml_path.with_suffix("")
        sibling = lambda ext: next((str(p.relative_to(base)) for p in (stem.with_suffix(ext), stem.with_suffix(ext.upper()))
                                    if p.exists()), None)
        inv["vat"] = inv["total"] - inv["net"] if inv["total"] is not None and inv["net"] is not None else None
        inv.update(xml_path=str(xml_path.relative_to(base)), zip_path=sibling(".zip"), pdf_path=sibling(".pdf"))
        result.setdefault(code, []).append(inv)
    if skipped:
        print(f"Invoices: {skipped} files skipped (unreadable or for a firm not in Saga's list)")
    return result


def write_invoices(firm_code: str, invoices: list) -> None:
    cols = ["number", "issue_date", "due_date", "type_code", "currency", "supplier_name", "supplier_cui",
            "net", "vat", "total", "xml_path", "zip_path", "pdf_path"]
    con = open_sqlite()
    try:
        with con:
            con.execute("DELETE FROM invoices WHERE firm_code = ?", (firm_code,))
            con.executemany(
                f"INSERT INTO invoices (firm_code, {', '.join(cols)}) VALUES (?, {', '.join('?' * len(cols))})",
                [(firm_code, *(inv[c] for c in cols)) for inv in invoices],
            )
    finally:
        con.close()


def open_sqlite():
    SQLITE_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(SQLITE_PATH)
    con.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    # CREATE TABLE IF NOT EXISTS does not add columns to a table created by an
    # older version of schema.sql, so add the ones that appeared later.
    added_later = {
        "firms": [("name", "TEXT"), ("cui", "TEXT")],
        "vat_documents": [("partner_code", "TEXT"), ("account", "TEXT"), ("due_date", "TEXT"),
                          ("unpaid", "INTEGER NOT NULL DEFAULT 0")],
    }
    for table, columns in added_later.items():
        existing = {row[1] for row in con.execute(f"PRAGMA table_info({table})")}
        for column, sql_type in columns:
            if column not in existing:
                con.execute(f"ALTER TABLE {table} ADD COLUMN {column} {sql_type}")
    return con


def write_sqlite(firm_code: str, backup: Path, data: dict, info: dict) -> None:
    con = open_sqlite()
    try:
        backup_date = datetime.fromtimestamp(backup.stat().st_mtime).isoformat(timespec="seconds")
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")

        # One transaction: either the firm is fully replaced or nothing
        # changes. A crash halfway must never leave half old, half new data.
        with con:
            con.execute("DELETE FROM entries WHERE firm_code = ?", (firm_code,))
            con.execute("DELETE FROM accounts WHERE firm_code = ?", (firm_code,))
            con.execute("DELETE FROM declarations WHERE firm_code = ?", (firm_code,))
            con.execute("DELETE FROM obligations WHERE firm_code = ?", (firm_code,))
            con.execute("DELETE FROM vat_return_lines WHERE firm_code = ?", (firm_code,))
            con.execute("DELETE FROM vat_documents WHERE firm_code = ?", (firm_code,))
            con.execute("DELETE FROM vat_lines WHERE firm_code = ?", (firm_code,))
            con.execute("DELETE FROM partners WHERE firm_code = ?", (firm_code,))
            con.execute(
                """INSERT INTO firms (code, name, cui, caen, vat_payer, imported_at, backup_file, backup_date)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(code) DO UPDATE SET name = excluded.name, cui = excluded.cui,
                     caen = excluded.caen,
                     vat_payer = excluded.vat_payer, imported_at = excluded.imported_at,
                     backup_file = excluded.backup_file, backup_date = excluded.backup_date""",
                (firm_code, info.get("name"), info.get("cui"), data["caen"], data["vat_payer"],
                 now, backup.name, backup_date),
            )
            con.executemany(
                """INSERT INTO accounts (firm_code, account, name, type, opening_debit, opening_credit)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                [(firm_code, *row) for row in data["accounts"]],
            )
            con.executemany(
                """INSERT INTO entries (firm_code, note_id, date, debit_account, credit_account,
                                        amount, explanation, validated)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                [(firm_code, *row) for row in data["entries"]],
            )
            con.executemany(
                "INSERT INTO declarations (firm_code, form, period, due_date, amount) VALUES (?, ?, ?, ?, ?)",
                [(firm_code, *row) for row in data["declarations"]],
            )
            con.executemany(
                """INSERT INTO obligations (firm_code, form, period, code, name, amount, due_date)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                [(firm_code, *row) for row in data["obligations"]],
            )
            con.executemany(
                "INSERT INTO vat_return_lines (firm_code, period, row, name, base, vat) VALUES (?, ?, ?, ?, ?, ?)",
                [(firm_code, *row) for row in data["vat_return"]],
            )
            con.executemany(
                """INSERT INTO vat_documents (firm_code, journal, saga_id, number, date, kind, cash_vat,
                                              partner_name, partner_cui, base, vat, total,
                                              partner_code, account, due_date, unpaid)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [(firm_code, *row) for row in data["vat_documents"]],
            )
            con.executemany(
                "INSERT INTO vat_lines (firm_code, journal, saga_id, rate, base, vat) VALUES (?, ?, ?, ?, ?, ?)",
                [(firm_code, *row) for row in data["vat_lines"]],
            )
            con.executemany(
                "INSERT INTO partners (firm_code, kind, code, name, cui, account) VALUES (?, ?, ?, ?, ?, ?)",
                [(firm_code, *row) for row in data["partners"]],
            )
    finally:
        con.close()


def log_import(firm_code, started, backup, count, status, error=None):
    con = open_sqlite()
    try:
        with con:
            con.execute(
                """INSERT INTO imports (firm_code, started_at, finished_at, backup_file,
                                        entries_count, status, error)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (firm_code, started, datetime.now(timezone.utc).isoformat(timespec="seconds"),
                 backup.name if backup else None, count, status, error),
            )
    finally:
        con.close()


# Every table that holds a firm's data. Children first, the firm itself last.
FIRM_TABLES = ["entries", "accounts", "declarations", "obligations", "vat_return_lines", "invoices",
               "vat_lines", "vat_documents", "partners", "imports", "firms"]


def remove_firms_gone_from_saga(registry: dict) -> list:
    """A firm deleted in Saga leaves its backups behind in salv_bd, but it is
    gone from Saga's firm list (FIRME). Saga's list is the truth: firms not in
    it are removed from our database and our work copy. Only our own files are
    touched, never Saga's. Returns the codes removed."""
    if not registry:
        # The list could not be read: we cannot tell deleted from unreadable,
        # so nothing is removed (an empty list must never empty the app).
        return []
    con = open_sqlite()
    try:
        ours = [row[0] for row in con.execute("SELECT code FROM firms")]
        gone = sorted(code for code in ours if code not in registry)
        with con:  # all firms or none
            for code in gone:
                for table in FIRM_TABLES:
                    column = "code" if table == "firms" else "firm_code"
                    con.execute(f"DELETE FROM {table} WHERE {column} = ?", (code,))
    finally:
        con.close()
    for code in gone:
        (WORK_DIR / f"{code}.fdb").unlink(missing_ok=True)
        print(f"{code}: removed (no longer in Saga's firm list)")
    return gone


def import_firm(firm_code: str, info: dict) -> int:
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    backup = None
    try:
        backup = find_latest_backup(firm_code)
        print(f"{firm_code} {info.get('name') or ''}: backup {backup.name}")
        copy = extract_copy(backup, firm_code)
        bring_online(copy)
        data = read_saga(copy)
        write_sqlite(firm_code, backup, data, info)
        log_import(firm_code, started, backup, len(data["entries"]), "ok")
        print(f"{firm_code}: imported {len(data['accounts'])} accounts, {len(data['entries'])} entries")
        return 0
    except Exception as exc:
        # Logged, not swallowed: the error is saved for the UI and re-shown here.
        log_import(firm_code, started, backup, None, "error", str(exc))
        print(f"Import failed for {firm_code}: {exc}", file=sys.stderr)
        return 1


def main(args: list) -> int:
    if args == ["--all"]:
        codes = firm_codes_with_backups()
    elif args and all(a.isdigit() for a in args):
        codes = args
    else:
        print("Usage: python importer/import_firm.py 0001 [0002 ...] | --all", file=sys.stderr)
        return 2

    registry = read_firm_registry()
    if registry:
        # Backups of a deleted firm stay in salv_bd: import only Saga's own firms.
        skipped = [c for c in codes if c not in registry]
        codes = [c for c in codes if c in registry]
        if skipped:
            print(f"Skipped (not in Saga's firm list): {', '.join(skipped)}")
        remove_firms_gone_from_saga(registry)
    # Each firm in its own transaction: one broken backup must not stop the others.
    failed = [code for code in codes if import_firm(code, registry.get(code, {})) != 0]

    efactura = find_efactura_dir()
    searched = EFACTURA_DIR or SAGA_DIR
    # The web app reads the folder from here, so it opens the same files the
    # invoice rows below point to (their paths are relative to this folder).
    save_install_info({"efactura_dir": str(efactura) if efactura else "", "efactura_searched": str(searched)})
    invoices = read_received_invoices(registry, efactura) if efactura else {}
    for code in codes:
        if code not in failed:
            write_invoices(code, invoices.get(code, []))
    if efactura:
        print(f"Invoices: {sum(len(invoices.get(c, [])) for c in codes)} received e-Factura invoices indexed from {efactura}")
    else:
        print(f"Invoices: no e-Factura folder (<firm>\\<month>\\FacturiPrimite) found in {searched}; "
              "set EFACTURA_DIR if Saga saves them elsewhere")
    print(f"Done: {len(codes) - len(failed)} of {len(codes)} firms imported"
          + (f", failed: {', '.join(failed)}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
