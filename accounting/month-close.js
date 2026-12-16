// "Is the month ready to close?" A checklist per firm and month: the mistakes
// an accountant looks for by hand before closing a month, found for every firm
// at once. Read-only, from the journal only.
//
// Each check says good / warning / bad, or "na" when it does not apply (a firm
// without employees has no salaries to check). "info" is for things worth a
// glance that are often legitimate (a supplier with a debit balance may be an
// advance payment), so they never count as problems.

import { MOVEMENTS_SQL, NOT_AN_ACCOUNT, syntheticOf } from './ledger-rows.js';
import { shiftMonth } from './indicators.js';
import { isVatQuarterly } from './declarations.js';
import { checkVatReturn } from './vat-return.js';

// 10 lei. Clearing accounts often keep a few lei of rounding from Saga: not worth a warning.
export const TOLERANCE = 1000;
// How far back a payroll counts as "the firm has employees".
export const SALARY_LOOKBACK = 3;

function lastDayOf(month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

export function getMonthClose(db, firm, month) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new RangeError('month must be YYYY-MM');
  const from = `${month}-01`;
  const to = lastDayOf(month);
  const accounts = new Map(db.prepare('SELECT account, name, type FROM accounts WHERE firm_code = ?')
    .all(firm).map((a) => [a.account, a]));
  const nameOf = (account) => accounts.get(account)?.name ?? accounts.get(syntheticOf(account))?.name ?? null;
  const typeOf = (account) => accounts.get(account)?.type || accounts.get(syntheticOf(account))?.type || null;

  // Every account's balance at month end, read once (all years sit in one
  // journal, so a balance is everything up to that day). Reading the journal
  // again for each check took over a second per firm; once is ~10x faster.
  const all = db.prepare(`SELECT account, SUM(debit) - SUM(credit) AS net FROM (${MOVEMENTS_SQL})
                           WHERE account NOT IN ${NOT_AN_ACCOUNT} GROUP BY account HAVING net <> 0`).all({ firm, to })
    .map((r) => ({ account: r.account, name: nameOf(r.account), amount: r.net }));
  const balances = (prefixes) => all.filter((b) => prefixes.some((p) => b.account.startsWith(p)));
  // Same, added up per synthetic account (371 + 371.00 + 371.01 ...), as Saga's trial balance shows it.
  const synthetic = (prefixes) => {
    const sums = new Map();
    for (const b of balances(prefixes)) {
      const s = syntheticOf(b.account);
      sums.set(s, (sums.get(s) ?? 0) + b.amount);
    }
    return [...sums].map(([account, amount]) => ({ account, name: nameOf(account), amount }));
  };
  // Turnover in the month on one side of the accounts under the prefixes.
  const flow = (prefixes, side, f = from, t = to) => {
    const col = side === 'debit' ? 'debit_account' : 'credit_account';
    const like = prefixes.map((_, i) => `${col} LIKE :p${i}`).join(' OR ');
    const params = Object.fromEntries(prefixes.map((p, i) => [`p${i}`, `${p}%`]));
    return db.prepare(`SELECT COALESCE(SUM(amount), 0) AS n FROM entries
                        WHERE firm_code = :firm AND date BETWEEN :f AND :t AND (${like})`).get({ firm, f, t, ...params }).n;
  };
  const checks = [];
  const add = (id, title, level, text, extra = {}) => checks.push({ id, title, level, text, items: [], ...extra });

  // 1. Month closed into 121 (or an analytic of it, as some firms do).
  const pnlActivity = flow(['6'], 'debit') + flow(['7'], 'credit');
  const closings = db.prepare(`SELECT COUNT(*) AS n FROM entries WHERE firm_code = ? AND date BETWEEN ? AND ?
                                AND (debit_account LIKE '121%' OR credit_account LIKE '121%')`).get(firm, from, to).n;
  if (!pnlActivity) add('closing', 'Închiderea lunii (121)', 'na', 'Nicio înregistrare de venituri sau cheltuieli în lună.');
  else if (closings) add('closing', 'Închiderea lunii (121)', 'good', 'Veniturile și cheltuielile sunt închise în 121.');
  else add('closing', 'Închiderea lunii (121)', 'warning', 'Veniturile și cheltuielile nu sunt încă închise în 121.', { account: '121' });

  // 2. VAT settled: 4426 and 4427 at zero at the end of the firm's VAT period.
  const vatEver = db.prepare(`SELECT 1 FROM entries WHERE firm_code = ? AND date <= ?
                               AND (debit_account LIKE '4427%' OR credit_account LIKE '4427%'
                                 OR debit_account LIKE '4426%' OR credit_account LIKE '4426%') LIMIT 1`).get(firm, to);
  const quarterly = isVatQuarterly(db, firm);
  if (!vatEver) add('vat', 'Regularizarea TVA (4426 / 4427)', 'na', 'Firma nu are înregistrări de TVA.');
  else if (quarterly && Number(month.slice(5)) % 3 !== 0) {
    add('vat', 'Regularizarea TVA (4426 / 4427)', 'na', 'Firma depune TVA trimestrial: se regularizează la sfârșitul trimestrului.');
  } else {
    const open = balances(['4426', '4427']).filter((b) => Math.abs(b.amount) > TOLERANCE);
    add('vat', 'Regularizarea TVA (4426 / 4427)', open.length ? 'warning' : 'good',
      open.length ? 'TVA deductibilă sau colectată a rămas cu sold: decontul pe perioadă nu e regularizat în 4423 / 4424.'
        : 'TVA e regularizată la sfârșitul perioadei.', { items: open, account: '4427' });
  }

  // 2b. The D300 of the period against the ledger, when Saga has one.
  const periodEnd = vatEver && !(quarterly && Number(month.slice(5)) % 3 !== 0);
  const vatReturn = periodEnd ? checkVatReturn(db, firm, month, quarterly ? 3 : 1) : null;
  const leiText = (bani) => `${(bani / 100).toLocaleString('ro-RO', { maximumFractionDigits: 0 })} lei`;
  if (!periodEnd) add('vatReturn', 'Decontul de TVA (D300) față de contabilitate', 'na', 'Nu e sfârșit de perioadă de TVA pentru această firmă.');
  else if (!vatReturn) add('vatReturn', 'Decontul de TVA (D300) față de contabilitate', 'na', 'Decontul pe această perioadă nu e generat încă în Saga.');
  else {
    const off = vatReturn.rows.filter((r) => r.level !== 'good');
    add('vatReturn', 'Decontul de TVA (D300) față de contabilitate', vatReturn.level,
      off.length ? `D300 diferă de contabilitate la: ${off.map((r) => `${r.label} (D300 ${leiText(r.d300)}, în conturi ${leiText(r.ledger)})`).join('; ')}.`
        : 'Sumele din D300 se potrivesc cu conturile 4426, 4427, 4423 și 4424.',
      { href: `/declarations.html?firm=${encodeURIComponent(firm)}#vat-returns` });
  }

  // 3. Goods sold (707) need their cost (607): the "descărcare de gestiune".
  const goodsSold = flow(['707'], 'credit');
  const goodsCost = flow(['607'], 'debit');
  if (!goodsSold) add('goods', 'Descărcarea de gestiune (707 / 607)', 'na', 'Nicio vânzare de mărfuri în lună.');
  else if (!goodsCost) {
    add('goods', 'Descărcarea de gestiune (707 / 607)', 'warning',
      'Sunt vânzări de mărfuri, dar niciun cost al mărfurilor vândute: descărcarea de gestiune pare să lipsească.',
      { amount: goodsSold, account: '607' });
  } else add('goods', 'Descărcarea de gestiune (707 / 607)', 'good', 'Mărfurile vândute au și costul înregistrat.', { amount: goodsSold });

  // 4. Salaries booked, and with their contributions and tax.
  // Looking back 3 months, not 1: two months in a row without a payroll is
  // the bigger problem, and it must not turn into "does not apply".
  const salaries = flow(['641'], 'debit');
  const contributions = flow(['431', '436', '444'], 'credit');
  const lastPayroll = salaries ? null : db.prepare(`SELECT substr(MAX(date), 1, 7) AS month FROM entries
      WHERE firm_code = ? AND debit_account LIKE '641%' AND date BETWEEN ? AND ?`)
    .get(firm, `${shiftMonth(month, -SALARY_LOOKBACK)}-01`, lastDayOf(shiftMonth(month, -1))).month;
  if (!salaries && !lastPayroll) add('salaries', 'Salarii și contribuții', 'na', `Firma nu are salarii în ultimele ${SALARY_LOOKBACK} luni.`);
  else if (!salaries) {
    add('salaries', 'Salarii și contribuții', 'warning',
      'Nicio înregistrare de salarii luna aceasta, deși au fost înainte: statul de plată pare neînregistrat. Dacă firma nu mai are angajați, ignoră.',
      { lastMonth: lastPayroll, amount: flow(['641'], 'debit', `${lastPayroll}-01`, lastDayOf(lastPayroll)), account: '641' });
  } else if (!contributions) {
    add('salaries', 'Salarii și contribuții', 'bad', 'Salarii fără contribuții (431, 436) și fără impozit (444).', { amount: salaries, account: '641' });
  } else add('salaries', 'Salarii și contribuții', 'good', 'Salariile au contribuțiile și impozitul înregistrate.', { amount: salaries });

  // 5. Cash can never be negative, not even for a day: look at every day of the month.
  const days = db.prepare(`SELECT date, SUM(debit) - SUM(credit) AS net FROM (${MOVEMENTS_SQL})
                            WHERE account LIKE '531%' AND date >= :from GROUP BY date ORDER BY date`).all({ firm, from, to });
  // Balance before the 1st = balance at month end minus what moved during the month.
  const cashStart = balances(['531']).reduce((s, b) => s + b.amount, 0) - days.reduce((s, d) => s + d.net, 0);
  let cash = cashStart;
  let lowest = { date: null, amount: cashStart };
  for (const d of days) {
    cash += d.net;
    if (cash < lowest.amount) lowest = { date: d.date, amount: cash };
  }
  if (!cashStart && !days.length) add('cash', 'Casa (531)', 'na', 'Firma nu folosește casa.');
  else if (lowest.amount < 0) {
    add('cash', 'Casa (531)', 'bad', 'Casa a ajuns pe minus: s-au înregistrat plăți în numerar înaintea încasărilor.',
      { amount: lowest.amount, date: lowest.date, account: '5311' });
  } else add('cash', 'Casa (531)', 'good', 'Casa nu a fost pe minus în nicio zi.', { amount: cash });

  // 6. Stock accounts (assets in Saga's chart: 371, 301...) with a credit balance
  //    = more went out than came in. 378 / 308 are not assets (type B), so they are left alone.
  //    Judged per synthetic account: some firms buy on 371.00 and sell from 371, so
  //    the analytic alone looks negative while the stock as a whole is fine.
  const negativeStock = synthetic(['3']).filter((b) => typeOf(b.account) === 'A' && b.amount < -TOLERANCE);
  add('stock', 'Stocuri negative', negativeStock.length ? 'bad' : 'good',
    negativeStock.length ? 'Conturi de stoc cu sold creditor: s-a descărcat mai mult decât a intrat.' : 'Niciun stoc pe minus.',
    { items: negativeStock });

  // 7. Bank accounts below zero at month end: an overdraft belongs on 5191, or a payment is booked twice.
  const negativeBank = balances(['512']).filter((b) => b.amount < -TOLERANCE);
  add('bank', 'Bănci cu sold negativ', negativeBank.length ? 'warning' : 'good',
    negativeBank.length ? 'Conturi bancare pe minus la sfârșitul lunii: verifică extrasul (plată dublă, încasare lipsă sau descoperit de cont).'
      : 'Toate conturile bancare au sold pozitiv sau zero.', { items: negativeBank });

  // 8. Accounts that should be empty at month end.
  const pending = balances(['473', '581']).filter((b) => Math.abs(b.amount) > TOLERANCE);
  add('pending', 'Conturi de clarificat (473, 581)', pending.length ? 'warning' : 'good',
    pending.length ? 'Sume în curs de clarificare sau viramente interne neînchise; ar trebui să fie zero.' : 'Nicio sumă rămasă de clarificat.',
    { items: pending });

  // 9-10. Partners on the "wrong" side: often advances, sometimes double payments.
  const suppliersDebit = balances(['401', '404']).filter((b) => b.amount > TOLERANCE);
  add('suppliers', 'Furnizori cu sold debitor', suppliersDebit.length ? 'info' : 'good',
    suppliersDebit.length ? 'Furnizori plătiți mai mult decât au facturat: avans, plată dublă sau factură neintrodusă.' : 'Niciun furnizor plătit în plus.',
    { items: suppliersDebit });
  const clientsCredit = balances(['411']).filter((b) => b.amount < -TOLERANCE);
  add('clients', 'Clienți cu sold creditor', clientsCredit.length ? 'info' : 'good',
    clientsCredit.length ? 'Clienți care au plătit mai mult decât li s-a facturat: avans sau factură neîntocmită.' : 'Niciun client cu plată în plus.',
    { items: clientsCredit });

  // 11. Notes not validated in Saga (a note counts as validated if any of its lines is: Saga marks only the header).
  // The month's notes first, then every line of those notes whatever its date
  // (a few notes span two days): one pass over the firm, not one per line.
  const unvalidated = db.prepare(`SELECT COUNT(*) AS n FROM (
                                     SELECT note_id FROM entries
                                      WHERE firm_code = :firm
                                        AND note_id IN (SELECT note_id FROM entries WHERE firm_code = :firm AND date BETWEEN :from AND :to)
                                      GROUP BY note_id HAVING MAX(validated) = 0)`).get({ firm, from, to }).n;
  add('validation', 'Note nevalidate', unvalidated ? 'info' : 'good',
    unvalidated ? `${unvalidated} ${unvalidated === 1 ? 'notă contabilă nevalidată' : 'note contabile nevalidate'} în Saga.` : 'Toate notele lunii sunt validate.',
    { count: unvalidated });

  const count = (level) => checks.filter((c) => c.level === level).length;
  return { firm, month, checks, counts: { bad: count('bad'), warning: count('warning'), info: count('info'), good: count('good') } };
}
