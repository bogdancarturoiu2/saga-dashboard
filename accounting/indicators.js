// Computes the indicators described in indicators.json for one firm and month.
// The catalog is data: this file only knows the formula types below, so a new
// indicator (or a better threshold) is a JSON change, not a code change.
//
// Formula types:
//   pnl       year to date from the monthly P&L (window "12m": the last 12 months)
//   balance   net final balance of accounts starting with the prefixes
//   balances  only the balances on one side: e.g. every credit balance in class 4
//             = what the firm owes, without the debit balances (what it is owed)
//   flow      turnover from 1 January on one side (debit or credit) of the accounts
//   sum       other indicators added up (a term with "-" in front is subtracted)
//   ratio     numerator / denominator, in % (scale 100) or as a plain number (scale 1)
//   days      stock / (flow per day): how many days of sales or purchases it covers
// Helper values (hidden: true) feed other indicators and are not shown.

import { readFileSync } from 'node:fs';
import { getBalance } from './balance.js';
import { getMonthlyPnl, yearToDate } from './pnl.js';

export const catalog = JSON.parse(
  readFileSync(new URL('./indicators.json', import.meta.url), 'utf8')
).indicators;

function lastDayOf(month) {
  const [y, m] = month.split('-').map(Number);
  // Day 0 of the next month is the last day of this one.
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

function dayOfYear(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return Math.round((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
}

// Money stays in bani (integers) until the UI formats it; thresholds in the
// catalog are written in lei because that is how people think about them.
const toCompare = (unit, lei) => (unit === 'RON' ? Math.round(lei * 100) : lei);

function evaluate(indicator, value, values) {
  if (value === null) return { level: 'unknown', advice: indicator.nullAdvice ?? 'Nu se poate calcula (lipsesc date pentru perioada aleasă).' };
  for (const rule of indicator.rules ?? []) {
    const limit = rule.ref !== undefined
      ? values[rule.ref] * (rule.factor ?? 1)
      : toCompare(indicator.unit, rule.value);
    if (limit === null || Number.isNaN(limit)) continue;
    const hit = rule.op === '<' ? value < limit : value > limit;
    if (hit) return { level: rule.level, advice: rule.advice };
  }
  return indicator.fallback ?? { level: 'neutral', advice: null };
}

export function computeIndicators(db, firm, month) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new RangeError('month must be YYYY-MM');
  const to = lastDayOf(month);
  const year = month.slice(0, 4);
  // From 1 January: final balances are the same as for the month alone, and the
  // "period" columns become the turnover since the start of the year (for flows).
  const balance = getBalance(db, firm, `${year}-01-01`, to);
  const months = getMonthlyPnl(db, firm, year);
  const pnl = yearToDate(months, month);
  // Last 12 months: this year up to the month, plus the rest from last year.
  let last12 = null;
  const pnlOf = (field, window) => {
    if (window !== '12m') return pnl[field];
    last12 ??= [...getMonthlyPnl(db, firm, Number(year) - 1), ...months]
      .filter((m) => m.month > shiftMonth(month, -12) && m.month <= month);
    return last12.reduce((s, m) => s + m[field], 0);
  };

  // Net balance of a group of accounts, positive on the side the indicator expects.
  const rowsOf = (prefixes) => balance.rows.filter((r) => prefixes.some((p) => r.account.startsWith(p)));
  const total = (rows, field) => rows.reduce((sum, r) => sum + r[field], 0);
  const balanceOf = ({ side, prefixes }) => {
    const net = total(rowsOf(prefixes), 'totalDebit') - total(rowsOf(prefixes), 'totalCredit');
    return side === 'debit' ? net : -net;
  };
  const balancesOf = ({ side, prefixes }) => total(rowsOf(prefixes), side === 'debit' ? 'finalDebit' : 'finalCredit');
  const flowOf = ({ side, prefixes }) => total(rowsOf(prefixes), side === 'debit' ? 'periodDebit' : 'periodCredit');

  // Ratios refer to other indicators, so compute in catalog order and look back.
  const values = {};
  for (const ind of catalog) {
    const f = ind.formula;
    let value;
    if (f.type === 'pnl') value = pnlOf(f.field, f.window);
    else if (f.type === 'balance') value = balanceOf(f);
    else if (f.type === 'balances') value = balancesOf(f);
    else if (f.type === 'flow') value = flowOf(f);
    else if (f.type === 'sum') {
      value = f.terms.reduce((sum, t) => sum + (t.startsWith('-') ? -values[t.slice(1)] : values[t]), 0);
    } else if (f.type === 'ratio') {
      const den = values[f.denominator];
      const scale = f.scale ?? 100;
      // Two decimals either way: 12,34 % or 1,35.
      // Keeps the sign rule the margin always had: any non-zero denominator.
      value = den && values[f.numerator] !== null ? Math.round((values[f.numerator] / den) * scale * 100) / 100 : null;
    } else if (f.type === 'days') {
      const dailySales = (values[f.flow] * (f.vat ?? 1)) / dayOfYear(to);
      value = dailySales > 0 ? Math.round(values[f.stock] / dailySales) : null;
    } else {
      throw new Error(`unknown formula type ${f.type} in indicator ${ind.id}`);
    }
    values[ind.id] = value;
  }

  return catalog.map((ind) => ({
    id: ind.id,
    name: ind.name,
    group: ind.group ?? null,
    unit: ind.unit,
    value: values[ind.id],
    definition: ind.definition,
    ...(ind.hidden && { hidden: true }),
    ...evaluate(ind, values[ind.id], values),
  }));
}

// 'YYYY-MM' moved by `delta` months (negative = back in time).
export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Values of every indicator for the `count` months ending with `month`,
// oldest first: the data behind the 12-month trend lines.
// One full computation per month (~75 ms each on a real firm): fine for one
// dashboard; if it ever gets slow, cache per firm and import.
export function indicatorHistory(db, firm, month, count = 12) {
  const months = [];
  for (let i = count - 1; i >= 0; i--) months.push(shiftMonth(month, -i));
  return months.map((m) => ({
    month: m,
    values: Object.fromEntries(computeIndicators(db, firm, m).map((ind) => [ind.id, ind.value])),
  }));
}
