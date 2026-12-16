// Tasks: what someone has to DO for a firm, each with a link to the page where
// it gets done. Alerts (alerts.js) also include analysis (a loss, a weak
// indicator); tasks keep only the actionable part. The home page lists the
// tasks of every firm ("Azi") and the menu counts them per page (badges), so
// both always agree: they come from this one function.
//
// Levels: bad = urgent (a deadline already missed), warning = to do now,
// info = to keep an eye on.

import { getCalendar } from './declarations.js';
import { checkInvoices } from './invoice-check.js';
import { getOpenItems } from './partners.js';
import { ALERT_SETTINGS } from './alerts.js';
import { getMonthClose } from './month-close.js';
import { shiftMonth } from './indicators.js';

// The month to check before closing: the last one with entries, but never the
// calendar month still running (it is normal for that one not to be closed yet).
export function monthToClose(lastEntry, today) {
  const previous = shiftMonth(today.slice(0, 7), -1);
  const last = lastEntry.slice(0, 7);
  return last < previous ? last : previous;
}

// Kept here so they are easy to discuss and change.
export const TASK_SETTINGS = {
  declarationSoonDays: 7,  // a declaration due within a week shows up as a task
  clientLateDays: 90,      // clients this late are worth a phone call…
  clientLateMin: 10_000,   // …when it is at least 100 lei (bani): small change is not a task
};

const DAY = 86_400_000;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const ro = (iso) => iso.slice(0, 10).split('-').reverse().join('.');
const lei = (bani) => `${(bani / 100).toLocaleString('ro-RO', { maximumFractionDigits: 0 })} lei`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const FORMS = { D100: 'D100', D112: 'D112', D300: 'D300' };
const MONTHS = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august',
  'septembrie', 'octombrie', 'noiembrie', 'decembrie'];
const period = (d) => (d.quarterly
  ? `trimestrul ${Math.ceil(Number(d.period.slice(5)) / 3)} ${d.period.slice(0, 4)}`
  : `${MONTHS[Number(d.period.slice(5)) - 1]} ${d.period.slice(0, 4)}`);
const url = (path, query) => `${path}?${new URLSearchParams(query)}`;

/** Tasks of one firm. page = the menu item the task belongs to (for badges);
 *  count = how many things it covers (4 invoices, 2 declarations…). */
export function getFirmTasks(db, firm, today, shared = {}) {
  const tasks = [];
  const add = (t) => tasks.push({ dueDate: null, amount: null, count: 1, ...t });

  const info = db.prepare(`SELECT backup_date AS backupDate,
      (SELECT MAX(date) FROM entries WHERE firm_code = f.code) AS lastEntry
      FROM firms f WHERE code = ?`).get(firm);
  if (!info?.lastEntry) return tasks;

  // Declarations: missed deadlines first, then those due within a week.
  const calendar = shared.calendar ?? getCalendar(db, firm, today);
  for (const d of calendar.filter((c) => c.status === 'missing')) {
    add({ kind: 'declaration', page: 'declarations', level: 'bad', dueDate: d.dueDate,
      title: `${FORMS[d.form]} pentru ${period(d)} lipsește din Saga`,
      detail: `Termenul a fost ${ro(d.dueDate)}. Dacă a fost depusă din alt program, ignoră.`,
      href: url('/declarations.html', { firm }) });
  }
  const soon = addDays(today, TASK_SETTINGS.declarationSoonDays);
  for (const d of calendar.filter((c) => c.status === 'todo' && c.dueDate >= today && c.dueDate <= soon)) {
    const left = daysBetween(today, d.dueDate);
    add({ kind: 'declaration', page: 'declarations', level: 'warning', dueDate: d.dueDate,
      title: `${FORMS[d.form]} pentru ${period(d)}: termen ${left === 0 ? 'azi' : left === 1 ? 'mâine' : `în ${left} zile`}`,
      detail: `Până la ${ro(d.dueDate)}. Încă nu e generată în Saga.`,
      href: url('/declarations.html', { firm }) });
  }

  // e-Factura: invoices in SPV that Saga does not have yet.
  const { counts, lastPurchase } = shared.invoiceCheck ?? checkInvoices(db, firm);
  if (counts.new) {
    add({ kind: 'efactura', page: 'invoices', level: 'warning', count: counts.new,
      title: `${plural(counts.new, 'factură nouă', 'facturi noi')} în SPV, de introdus în Saga`,
      detail: lastPurchase ? `Primite după ultima intrare din Saga (${ro(lastPurchase)}).` : 'Firma nu are încă nicio intrare în Saga.',
      href: url('/invoices.html', { firm, status: 'new' }) });
  }
  if (counts.missing) {
    add({ kind: 'efactura', page: 'invoices', level: 'info', count: counts.missing,
      title: `${plural(counts.missing, 'factură din SPV nu apare', 'facturi din SPV nu apar')} în jurnalul de cumpărări`,
      detail: 'Mai vechi decât ultima intrare din Saga: neintroduse sau înregistrate printr-o notă contabilă.',
      href: url('/invoices.html', { firm, status: 'missing' }) });
  }

  // Clients who are very late. Only when Saga's per-invoice "unpaid" agrees
  // with the ledger: at firms that book payments by notes the invoices look
  // unpaid when they are not, and a task would send someone chasing paid money.
  const receivables = getOpenItems(db, firm, 'receivables', today);
  if (receivables.reconciliation.matches) {
    const late = receivables.items.filter((i) => i.daysLate > TASK_SETTINGS.clientLateDays);
    const lateTotal = late.reduce((s, i) => s + i.unpaid, 0);
    if (late.length && lateTotal >= TASK_SETTINGS.clientLateMin) {
      const clients = new Set(late.map((i) => i.partnerCode ?? i.partnerName)).size;
      add({ kind: 'receivables', page: 'open-items', level: 'warning', count: late.length,
        amount: lateTotal,
        title: `${lei(lateTotal)} de încasat, întârziat peste ${TASK_SETTINGS.clientLateDays} de zile`,
        detail: `${plural(late.length, 'factură', 'facturi')} de la ${plural(clients, 'client', 'clienți')}.`,
        // Lands on exactly these invoices: due more than 90 days ago.
        href: url('/open-items.html', { firm, side: 'receivables', to: addDays(today, -TASK_SETTINGS.clientLateDays - 1) }) });
    }
  }

  // Month-close checklist: one task per firm, listing what is not right yet.
  const close = shared.monthClose ?? getMonthClose(db, firm, monthToClose(info.lastEntry, today));
  const open = close.checks.filter((c) => c.level === 'bad' || c.level === 'warning');
  if (open.length) {
    add({ kind: 'closing', page: 'close', level: close.counts.bad ? 'bad' : 'warning', count: open.length,
      title: `Închiderea lunii ${MONTHS[Number(close.month.slice(5)) - 1]} ${close.month.slice(0, 4)}: ${plural(open.length, 'verificare', 'verificări')} de făcut`,
      detail: open.map((c) => c.title).join(', '),
      href: url('/close.html', { firm, month: close.month }) });
  }

  // Our data is only as fresh as Saga's bookkeeping and its last backup.
  const stale = daysBetween(info.lastEntry, today);
  if (stale > ALERT_SETTINGS.staleAfterDays) {
    add({ kind: 'data', page: 'overview', level: 'info',
      title: `Ultima înregistrare în Saga e din ${ro(info.lastEntry)}`,
      detail: 'Contabilitatea nu e la zi în Saga, firma e inactivă, sau backup-ul e vechi.',
      href: url('/firm.html', { firm }) });
  } else if (info.backupDate && daysBetween(info.backupDate, today) > ALERT_SETTINGS.oldBackupAfterDays) {
    add({ kind: 'data', page: 'overview', level: 'info',
      title: `Datele sunt din backup-ul Saga din ${ro(info.backupDate)}`,
      detail: 'Fă un backup nou în Saga, apoi „Actualizează din Saga”.',
      href: url('/firm.html', { firm }) });
  }
  return tasks;
}

const RANK = { bad: 0, warning: 1, info: 2 };

/** Menu badges: per page, how many things are waiting and the worst level.
 *  Only urgent and to-do tasks count: "keep an eye on" would make every
 *  number big and the menu would stop meaning anything. */
export function badgesOf(tasks) {
  const badges = {};
  for (const t of tasks.filter((x) => x.level !== 'info')) {
    const b = badges[t.page] ?? { count: 0, level: 'info' };
    b.count += t.count;
    if (RANK[t.level] < RANK[b.level]) b.level = t.level;
    badges[t.page] = b;
  }
  return badges;
}

/** Most urgent first; within a level, the nearest deadline first. */
export function sortTasks(tasks) {
  return tasks.sort((a, b) => RANK[a.level] - RANK[b.level]
    || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
}
