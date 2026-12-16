// /api/firms/... : read-only views over the imported Saga data.
// All money is in bani (integers), as stored; the UI divides by 100 to show lei.
// Keeping integers over the wire means no client ever adds up rounded floats.

import { Router } from 'express';
import { getBalance } from '../accounting/balance.js';
import { getMonthlyPnl, getPnlDetail } from '../accounting/pnl.js';
import { getMonthClose } from '../accounting/month-close.js';
import { vatReturnPeriods, checkVatReturn } from '../accounting/vat-return.js';
import { computeIndicators, indicatorHistory, shiftMonth } from '../accounting/indicators.js';
import { getLedger } from '../accounting/ledger.js';
import { getCalendar, getObligations } from '../accounting/declarations.js';
import { getVatJournal } from '../accounting/vat-journals.js';
import { getOpenItems, getPartners } from '../accounting/partners.js';
import { BadRequest } from './errors.js';
import { addInvoiceRoutes } from './invoices.js';
import { anafRoutes } from './anaf.js';
import { badgesOf, sortTasks } from '../accounting/tasks.js';
import { summaryCache } from '../services/summaries.js';
import { getCashForecast } from '../accounting/cash-forecast.js';

const MONTH = /^\d{4}-\d{2}$/;
const ACCOUNT = /^\d{3,4}(\.[0-9A-Za-z]+)?$/;

export { BadRequest };

function requireParam(query, name, pattern, example) {
  const value = query[name];
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new BadRequest(`query parameter "${name}" is required, e.g. ${name}=${example}`);
  }
  return value;
}

// "Today" is injected so tests do not depend on the date they run on.
const localToday = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time

export function firmsRouter(db, { today = localToday, invoices, anaf } = {}) {
  const router = Router();

  // Each firm's alerts and tasks (with the last ANAF check of its suppliers)
  // come from one summary per firm, kept in memory until its data, the day or
  // the ANAF check changes. The home page, "Azi" and the menu all read it.
  const anafAlerts = anaf ? anafRoutes(router, db, { ...anaf, today }) : async () => [];
  const summaries = summaryCache(db, { today, anafAlerts, anafVersion: () => anaf?.cache?.version ?? 0 });
  router.warm = summaries.warm;

  router.get('/', (req, res) => {
    const firms = db.prepare(`
      SELECT f.code, f.name, f.cui, f.caen, f.vat_payer AS vatPayer, f.imported_at AS importedAt,
             f.backup_date AS backupDate,
             (SELECT MAX(date) FROM entries e WHERE e.firm_code = f.code) AS lastEntryDate
        FROM firms f ORDER BY f.code`).all();
    res.json(firms.map((f) => ({ ...f, vatPayer: f.vatPayer === 1 })));
  });

  // Key figures of every firm side by side, each at its own latest month
  // (firms are not all equally up to date in Saga).
  router.get('/overview', async (req, res) => {
    const names = new Map(db.prepare('SELECT code, name FROM firms').all().map((f) => [f.code, f.name]));
    res.json((await summaries.getAll()).map(([code, s]) => ({
      code, name: names.get(code), lastEntryDate: s.lastEntryDate, month: s.month,
      indicators: Object.fromEntries(s.indicators.map((i) => [i.id, { value: i.value, level: i.level }])),
      lastYear: s.lastYear,
      trend: s.trend,
      missingDeclarations: s.calendar.filter((c) => c.status === 'missing').length,
      problems: s.alerts.filter((a) => a.level === 'bad').length,
      warnings: s.alerts.filter((a) => a.level === 'warning').length,
    })));
  });

  // "Azi": the tasks of every firm in one list, most urgent first.
  router.get('/today', async (req, res) => {
    const names = new Map(db.prepare('SELECT code, name FROM firms').all().map((f) => [f.code, f.name]));
    const all = await summaries.getAll();
    const tasks = all.flatMap(([code, s]) => s.tasks.map((t) => ({ ...t, firmCode: code, firmName: names.get(code) })));
    res.json({ today: today(), firms: all.length, tasks: sortTasks(tasks) });
  });

  // Every firm's declarations that need attention: missing ones, and those
  // due from today on. Sorted by due date: the accountant's to-do list.
  router.get('/agenda', async (req, res) => {
    const now = today();
    const names = new Map(db.prepare('SELECT code, name FROM firms').all().map((f) => [f.code, f.name]));
    const items = (await summaries.getAll()).flatMap(([code, s]) => s.calendar
      .filter((c) => c.status === 'missing' || c.dueDate >= now)
      .map((c) => ({ ...c, firmCode: code, firmName: names.get(code) })));
    items.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
    res.json({ today: now, items });
  });

  // Runs before every /:code route: unknown firm = 404 in one place.
  router.param('code', (req, res, next, code) => {
    const firm = db.prepare('SELECT code FROM firms WHERE code = ?').get(code);
    if (!firm) return res.status(404).json({ error: `firm ${code} not found` });
    next();
  });

  // Numbers next to the menu items: what is waiting on each page.
  router.get('/:code/tasks', async (req, res) => {
    res.json({ firm: req.params.code, today: today(), tasks: sortTasks((await summaries.get(req.params.code)).tasks) });
  });

  router.get('/:code/badges', async (req, res) => {
    res.json(badgesOf((await summaries.get(req.params.code)).tasks));
  });

  router.get('/:code/balance', (req, res) => {
    const from = requireParam(req.query, 'from', /^\d{4}-\d{2}-\d{2}$/, '2026-10-01');
    const to = requireParam(req.query, 'to', /^\d{4}-\d{2}-\d{2}$/, '2026-10-31');
    res.json(getBalance(db, req.params.code, from, to));
  });

  router.get('/:code/vat-journal/:journal', (req, res) => {
    const from = requireParam(req.query, 'from', /^\d{4}-\d{2}-\d{2}$/, '2026-03-01');
    const to = requireParam(req.query, 'to', /^\d{4}-\d{2}-\d{2}$/, '2026-03-31');
    res.json(getVatJournal(db, req.params.code, req.params.journal, from, to));
  });

  // Optional ?from=&to= (either end may be left out); ?year=2026 is kept as a
  // shorthand for the whole year. Bad dates become a 400 (RangeError).
  const periodOf = (q) => (q.year !== undefined
    ? { from: `${requireParam(q, 'year', /^\d{4}$/, '2026')}-01-01`, to: `${q.year}-12-31` }
    : { from: q.from || null, to: q.to || null });

  router.get('/:code/open-items/:side', (req, res) => {
    res.json(getOpenItems(db, req.params.code, req.params.side, today(), { ...periodOf(req.query), by: req.query.by ?? 'due' }));
  });

  router.get('/:code/partners/:kind', (req, res) => {
    res.json(getPartners(db, req.params.code, req.params.kind, periodOf(req.query), today()));
  });

  router.get('/:code/cash-forecast', (req, res) => {
    const days = Number(requireParam(req.query, 'days', /^\d{1,3}$/, '90'));
    res.json(getCashForecast(db, req.params.code, today(), { days, lateClients: req.query.lateClients ?? 'exclude' }));
  });

  router.get('/:code/pnl', (req, res) => {
    const year = requireParam(req.query, 'year', /^\d{4}$/, '2026');
    res.json({ firm: req.params.code, year: Number(year), months: getMonthlyPnl(db, req.params.code, year) });
  });

  // Every D300 prepared in Saga, newest first, checked against the ledger.
  router.get('/:code/vat-returns', (req, res) => {
    const firm = req.params.code;
    res.json({ firm, returns: vatReturnPeriods(db, firm).map(({ period, months }) => checkVatReturn(db, firm, period, months)) });
  });

  router.get('/:code/month-close', (req, res) => {
    const month = requireParam(req.query, 'month', MONTH, '2026-10');
    res.json(getMonthClose(db, req.params.code, month));
  });

  router.get('/:code/pnl/detail', (req, res) => {
    const year = requireParam(req.query, 'year', /^\d{4}$/, '2026');
    res.json(getPnlDetail(db, req.params.code, year));
  });

  router.get('/:code/indicators', (req, res) => {
    const month = requireParam(req.query, 'month', MONTH, '2026-10');
    // Same month last year, so the page can say "+12% față de oct 2025":
    // a figure alone does not tell the owner whether things are getting better.
    const lastYear = shiftMonth(month, -12);
    const before = Object.fromEntries(computeIndicators(db, req.params.code, lastYear).map((i) => [i.id, i.value]));
    const indicators = computeIndicators(db, req.params.code, month).map((i) => ({ ...i, previous: before[i.id] }));
    res.json({ firm: req.params.code, month, previousMonth: lastYear, indicators });
  });

  router.get('/:code/indicators/history', (req, res) => {
    const month = requireParam(req.query, 'month', MONTH, '2026-10');
    res.json({ firm: req.params.code, month, history: indicatorHistory(db, req.params.code, month) });
  });

  router.get('/:code/alerts', async (req, res) => {
    res.json({ firm: req.params.code, alerts: (await summaries.get(req.params.code)).alerts });
  });

  router.get('/:code/calendar', (req, res) => {
    const items = getCalendar(db, req.params.code, today()).map((c) => ({
      ...c,
      lines: c.status === 'prepared' && c.form !== 'D300' ? getObligations(db, req.params.code, c.form, c.period) : [],
    }));
    res.json({ firm: req.params.code, today: today(), items });
  });

  if (invoices) addInvoiceRoutes(router, db, invoices);

  router.get('/:code/ledger/:account', (req, res) => {
    if (!ACCOUNT.test(req.params.account)) throw new BadRequest('account must look like 5121 or 5121.01');
    const from = requireParam(req.query, 'from', /^\d{4}-\d{2}-\d{2}$/, '2026-10-01');
    const to = requireParam(req.query, 'to', /^\d{4}-\d{2}-\d{2}$/, '2026-10-31');
    res.json(getLedger(db, req.params.code, req.params.account, from, to));
  });

  return router;
}
