// Alerts: what an accountant should look at first, per firm.
// Sources: indicator rules (indicators.json), the monthly P&L, data freshness
// and the tax calendar. Levels match the indicators: bad / warning / info.

import { computeIndicators } from './indicators.js';
import { getMonthlyPnl } from './pnl.js';
import { getCalendar } from './declarations.js';
import { checkInvoices } from './invoice-check.js';

// Thresholds kept here, in one place, so they are easy to discuss and change.
export const ALERT_SETTINGS = {
  staleAfterDays: 60,      // last entry older than this: bookkeeping not up to date in Saga
  oldBackupAfterDays: 14,  // our data is only as fresh as Saga's last backup
};

const FORMS = { D100: 'D100 (impozit profit / micro)', D112: 'D112 (salarii)', D300: 'D300 (decont TVA)' };
// Romanian: "19 zile", but "20 de zile", "105 zile", "654 de zile".
const days = (n) => { const r = n % 100; return r >= 20 || (r === 0 && n > 0) ? `${n} de zile` : `${n} zile`; };
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86_400_000);
const ro = (iso) => iso.slice(0, 10).split('-').reverse().join('.');
const MONTHS = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august',
  'septembrie', 'octombrie', 'noiembrie', 'decembrie'];
const monthName = (m) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const lei = (bani) => `${(bani / 100).toLocaleString('ro-RO', { maximumFractionDigits: 0 })} lei`;

/** shared: results already computed for this firm and day (see
 *  firm-summary.js), so alerts and tasks do not each redo the same work.
 *  Anything missing is computed here. */
export function getAlerts(db, firm, today, shared = {}) {
  const info = db.prepare(`SELECT backup_date AS backupDate,
      (SELECT MAX(date) FROM entries WHERE firm_code = f.code) AS lastEntry
      FROM firms f WHERE code = ?`).get(firm);
  if (!info?.lastEntry) return [{ level: 'info', kind: 'empty', title: 'Nicio înregistrare contabilă în Saga.' }];

  const alerts = [];
  const lastMonth = info.lastEntry.slice(0, 7);

  const stale = daysBetween(info.lastEntry, today);
  if (stale > ALERT_SETTINGS.staleAfterDays) {
    alerts.push({ level: 'warning', kind: 'stale',
      title: `Ultima înregistrare e din ${ro(info.lastEntry)}`,
      detail: `Acum ${days(stale)}. Contabilitatea nu e la zi în Saga, firma e inactivă, sau backup-ul e vechi.` });
  }
  const backupAge = info.backupDate ? daysBetween(info.backupDate, today) : null;
  if (backupAge !== null && backupAge > ALERT_SETTINGS.oldBackupAfterDays) {
    alerts.push({ level: 'info', kind: 'backup',
      title: `Datele sunt din backup-ul Saga din ${ro(info.backupDate)}`,
      detail: 'Fă un backup nou în Saga și apasă „Actualizează din Saga” ca să vezi ce s-a lucrat după.' });
  }

  for (const d of (shared.calendar ?? getCalendar(db, firm, today)).filter((c) => c.status === 'missing')) {
    alerts.push({ level: 'bad', kind: 'declaration',
      title: `${FORMS[d.form]} pentru ${monthName(d.period)} nu e generată în Saga`,
      detail: `Termen: ${ro(d.dueDate)}. Dacă a fost depusă din alt program, ignoră alerta.` });
  }

  const { counts, lastPurchase } = shared.invoiceCheck ?? checkInvoices(db, firm);
  if (counts.missing) {
    alerts.push({ level: 'warning', kind: 'efactura-missing',
      title: `${counts.missing} ${counts.missing === 1 ? 'factură primită în SPV nu apare' : 'facturi primite în SPV nu apar'} în jurnalul de cumpărări`,
      detail: 'Sunt mai vechi decât ultima intrare din Saga. Fie nu au fost introduse, fie au fost înregistrate direct printr-o notă contabilă.' });
  }
  if (counts.new) {
    alerts.push({ level: 'info', kind: 'efactura-new',
      title: `${counts.new} ${counts.new === 1 ? 'factură nouă' : 'facturi noi'} în SPV, de introdus în Saga`,
      detail: lastPurchase ? `Primite după ultima intrare din Saga (${ro(lastPurchase)}).` : 'Firma nu are încă nicio intrare în Saga.' });
  }

  const month = getMonthlyPnl(db, firm, lastMonth.slice(0, 4)).find((m) => m.month === lastMonth);
  if (month && month.profit < 0) {
    alerts.push({ level: 'warning', kind: 'loss',
      title: `Pierdere în ${monthName(lastMonth)}: ${lei(month.profit)}`,
      detail: `Venituri ${lei(month.revenue)}, cheltuieli ${lei(month.expenses)}.` });
  }

  for (const ind of shared.indicators ?? computeIndicators(db, firm, lastMonth)) {
    if (ind.level === 'bad' || ind.level === 'warning') {
      alerts.push({ level: ind.level, kind: 'indicator', indicator: ind.id, title: ind.name, detail: ind.advice });
    }
  }

  const order = { bad: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => order[a.level] - order[b.level]);
}

