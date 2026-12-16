# Saga Dashboard

A local management dashboard for accounting firms that keep their clients' books in **Saga C 3.0** (Romania).
It imports each firm from Saga's own backups and shows balances, P&L, cash-flow, VAT checks, month-end
checks, filing deadlines and accounting news, across all firms at once.

- **Read-only towards Saga.** It never writes to Saga's databases or folders; it reads copies of Saga's backups.
- **Local only.** The server listens on `127.0.0.1`; nothing is reachable from the network.
- **No data in this repository.** Imported data lives in `data-private/` on the user's PC and is git-ignored.

The user interface and the installation guide are in Romanian.

## Install (Windows)

Download **`Instaleaza Saga Dashboard.cmd`** from the latest release and double-click it.
It installs Node.js and Python with `winget` if they are missing, downloads the app to `C:\saga-dashboard`,
runs the first import, and sets up a background start at logon (with automatic updates), a nightly import
and a desktop shortcut. Step-by-step guide, manual install and troubleshooting: [INSTALARE.md](INSTALARE.md).

## Development

Requires Node.js 22.13+ and Python 3 (for the importer, which reads Saga's Firebird 3 databases).

```powershell
npm ci
py -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
npm run import:all   # import every firm from Saga's backups into data-private/
npm run dev          # http://localhost:3000
npm test
```

| Folder | What is in it |
|---|---|
| `importer/` | Python: extracts a firm from its latest Saga backup into SQLite |
| `accounting/` | Pure calculation modules (balances, P&L, VAT, deadlines, checks), each covered by tests |
| `routes/`, `app.js` | Express REST API over the imported data |
| `public/` | Plain HTML/CSS/JS front end |
| `scripts/` | Installer, background start, nightly import, guide screenshots |

## Stack

Node.js (ES modules) + Express + `node:sqlite`, vanilla HTML/CSS/JS, `node:test`; Python with `firebird-driver` for the import.
