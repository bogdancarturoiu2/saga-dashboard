// Everything the home page and the menu need about one firm, computed in one
// go: key figures, alerts and tasks. The tax calendar, the SPV check and the
// indicators are computed once here and handed to both alerts and tasks,
// instead of each computing them again.

import { computeIndicators, shiftMonth } from './indicators.js';
import { getMonthlyPnl, yearToDate } from './pnl.js';
import { getCalendar } from './declarations.js';
import { checkInvoices } from './invoice-check.js';
import { getAlerts } from './alerts.js';
import { getFirmTasks, monthToClose } from './tasks.js';
import { getMonthClose } from './month-close.js';

export function buildFirmSummary(db, firm, today) {
  const { lastEntryDate } = db.prepare('SELECT MAX(date) AS lastEntryDate FROM entries WHERE firm_code = ?').get(firm);
  if (!lastEntryDate) {
    return { lastEntryDate: null, month: null, indicators: [], calendar: [], alerts: getAlerts(db, firm, today), tasks: [], lastYear: null, trend: [] };
  }
  const month = lastEntryDate.slice(0, 7);
  const shared = {
    indicators: computeIndicators(db, firm, month),
    calendar: getCalendar(db, firm, today),
    invoiceCheck: checkInvoices(db, firm),
    monthClose: getMonthClose(db, firm, monthToClose(lastEntryDate, today)),
  };
  // The dashboard compares every firm with itself a year ago and draws its last
  // 12 months. Both come from the monthly P&L (two cheap queries), not from a
  // second full indicator run: at 90 firms that would double the warm-up.
  const year = Number(month.slice(0, 4));
  const thisYear = getMonthlyPnl(db, firm, year);
  const before = getMonthlyPnl(db, firm, year - 1);
  const ytd = yearToDate(before, shiftMonth(month, -12));
  const trend = [...before, ...thisYear]
    .filter((m) => m.month > shiftMonth(month, -12) && m.month <= month)
    .map(({ month: m, turnover, profit }) => ({ month: m, turnover, profit }));
  return {
    lastEntryDate, month,
    lastYear: { turnover: ytd.turnover, profit: ytd.profit },
    trend,
    indicators: shared.indicators,
    calendar: shared.calendar,
    monthClose: shared.monthClose,
    alerts: getAlerts(db, firm, today, shared),
    tasks: getFirmTasks(db, firm, today, shared),
  };
}
