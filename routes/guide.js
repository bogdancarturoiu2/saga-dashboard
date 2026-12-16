// /api/guide : what the user guide page shows that must not drift from the code.
// The indicator catalog and every threshold come from the same constants the
// calculations use, so changing a threshold also changes its explanation.

import { Router } from 'express';
import { readdirSync, existsSync } from 'node:fs';
import { catalog } from '../accounting/indicators.js';
import { ALERT_SETTINGS } from '../accounting/alerts.js';
import { TASK_SETTINGS } from '../accounting/tasks.js';
import { TOLERANCE, SALARY_LOOKBACK } from '../accounting/month-close.js';
import { VAT_TOLERANCE } from '../accounting/vat-return.js';
import { NEAR_DAYS } from '../accounting/invoice-check.js';

export function guideRouter({ shotsDir = null } = {}) {
  const router = Router();
  router.get('/', (req, res) => {
    // Screenshots show real firms, so they are made on this computer only
    // (npm run guide:shots) and never committed; the page lists what exists.
    const shots = shotsDir && existsSync(shotsDir)
      ? readdirSync(shotsDir).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4))
      : [];
    res.json({
      indicators: catalog.map(({ id, name, group, definition, unit, formula, rules, fallback, hidden }) =>
        ({ id, name, group, definition, unit, formula, rules: rules ?? [], fallback: fallback ?? null, hidden: Boolean(hidden) })),
      settings: {
        ...ALERT_SETTINGS,
        ...TASK_SETTINGS,
        closeTolerance: TOLERANCE,      // bani
        vatTolerance: VAT_TOLERANCE,    // bani
        salaryLookback: SALARY_LOOKBACK,
        invoiceNearDays: NEAR_DAYS,
      },
      shots,
    });
  });
  return router;
}
