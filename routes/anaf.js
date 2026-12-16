// /api/firms/:code/suppliers/anaf : each supplier's standing at ANAF.
// GET reads what was checked before (instant); POST asks ANAF again.

import { supplierActivity } from '../accounting/partners.js';
import { romanianCui, assessSupplier } from '../services/anaf.js';

// Re-checking more often than this is pointless: ANAF updates the registry daily.
const FRESH_DAYS = 1;
// An inactive supplier from years ago changes nothing today; alerts look at recent ones.
const RECENT_DAYS = 365;
const DAY = 86_400_000;

export function anafRoutes(router, db, { cache, fetchStatus, today }) {
  let running = false;

  async function suppliersWithStatus(firm) {
    const statuses = await cache.read();
    return supplierActivity(db, firm).map((s) => {
      const cui = romanianCui(s.cui);
      const status = cui ? statuses[cui] ?? null : null;
      return {
        code: s.code, name: s.name, cui: s.cui, lastDate: s.lastDate, documents: s.documents,
        checkable: cui !== null, checkedOn: status?.checkedOn ?? null,
        status, assessment: cui ? assessSupplier(status, s) : { level: 'unknown', label: 'CUI străin sau lipsă', detail: null },
      };
    });
  }

  async function report(firm) {
    const suppliers = await suppliersWithStatus(firm);
    const counts = { bad: 0, warning: 0, info: 0, good: 0, unknown: 0 };
    for (const s of suppliers) counts[s.assessment.level] += 1;
    const checked = suppliers.map((s) => s.checkedOn).filter(Boolean).sort();
    return { firm, suppliers, counts, checkedOn: checked[0] ?? null, unchecked: suppliers.filter((s) => s.checkable && !s.checkedOn).length };
  }

  router.get('/:code/suppliers/anaf', async (req, res) => {
    res.json(await report(req.params.code));
  });

  router.post('/:code/suppliers/anaf', async (req, res) => {
    if (running) return res.status(409).json({ error: 'O verificare la ANAF e deja în curs.' });
    running = true;
    try {
      const date = today();
      const staleBefore = new Date(Date.parse(date) - FRESH_DAYS * DAY).toISOString().slice(0, 10);
      const statuses = await cache.read();
      const cuis = supplierActivity(db, req.params.code).map((s) => romanianCui(s.cui)).filter((cui) => cui !== null
        && (req.query.force || !statuses[cui] || statuses[cui].checkedOn <= staleBefore));
      if (cuis.length) await cache.merge(await fetchStatus(cuis, date), date);
      res.json({ ...(await report(req.params.code)), asked: cuis.length });
    } catch (err) {
      res.status(502).json({ error: `Verificarea la ANAF nu a reușit: ${err.message}` });
    } finally {
      running = false;
    }
  });

  /** Alerts from the last check: inactive / deregistered recent suppliers,
   *  and non-VAT payers whose invoices carry VAT. */
  return async function anafAlerts(firm) {
    const date = today();
    const recent = (await suppliersWithStatus(firm))
      .filter((s) => s.lastDate && Date.parse(date) - Date.parse(s.lastDate) <= RECENT_DAYS * DAY);
    const alerts = [];
    const bad = recent.filter((s) => s.assessment.level === 'bad');
    if (bad.length) {
      alerts.push({ level: 'bad', kind: 'anaf-supplier', count: bad.length,
        title: `${bad.length} ${bad.length === 1 ? 'furnizor recent e inactiv sau radiat' : 'furnizori recenți sunt inactivi sau radiați'} la ANAF`,
        detail: `${bad.slice(0, 3).map((s) => s.name).join(', ')}${bad.length > 3 ? '…' : ''}. TVA-ul de pe facturile lor de după inactivare nu e deductibil.` });
    }
    // "warning" covers two different cases; each gets its own, true sentence.
    const names = (list) => `${list.slice(0, 3).map((s) => s.name).join(', ')}${list.length > 3 ? '…' : ''}`;
    const nonPayers = recent.filter((s) => s.assessment.level === 'warning' && s.assessment.label === 'Neplătitor de TVA');
    if (nonPayers.length) {
      alerts.push({ level: 'warning', kind: 'anaf-supplier', count: nonPayers.length,
        title: `${nonPayers.length} ${nonPayers.length === 1 ? 'furnizor nu e plătitor de TVA' : 'furnizori nu sunt plătitori de TVA'}, dar facturează cu TVA`,
        detail: names(nonPayers) });
    }
    const inactive = recent.filter((s) => s.assessment.level === 'warning' && s.assessment.label !== 'Neplătitor de TVA');
    if (inactive.length) {
      alerts.push({ level: 'info', kind: 'anaf-supplier', count: inactive.length,
        title: `${inactive.length} ${inactive.length === 1 ? 'furnizor recent a devenit inactiv' : 'furnizori recenți au devenit inactivi'} la ANAF`,
        detail: `${names(inactive)}. Facturile de până acum sunt în regulă; cele noi nu ar mai avea TVA deductibil.` });
    }
    return alerts;
  };
}
