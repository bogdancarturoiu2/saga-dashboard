// Keeps each firm's summary (key figures, alerts, tasks) in memory, so the
// home page with 80-90 firms does not recompute every firm on every visit.
//
// A summary is valid as long as nothing it depends on has changed:
//   - the firm's data (firms.imported_at changes with each import),
//   - the day (deadlines and "days late" move with it),
//   - the ANAF check (cache.version goes up after each check).
// Those three make up its key; a different key means compute again. No timer
// guesses when data is stale, and nothing has to remember to clear the cache.

import { buildFirmSummary } from '../accounting/firm-summary.js';
import { sortTasks } from '../accounting/tasks.js';

const LEVEL_ORDER = { bad: 0, warning: 1, info: 2 };
// Gives the event loop a turn: other requests are answered between two firms.
const breathe = () => new Promise((resolve) => setImmediate(resolve));

export function summaryCache(db, { today, anafAlerts = async () => [], anafVersion = () => 0 }) {
  const cache = new Map(); // firm code -> { key, value }
  let warming = null;

  const keyOf = (code) => {
    const firm = db.prepare('SELECT imported_at AS importedAt FROM firms WHERE code = ?').get(code);
    return firm ? `${firm.importedAt}|${today()}|${anafVersion()}` : null;
  };

  async function compute(code) {
    const s = buildFirmSummary(db, code, today());
    // ANAF findings join the firm's own alerts and tasks.
    const anaf = await anafAlerts(code);
    const alerts = [...s.alerts, ...anaf].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
    const tasks = sortTasks([...s.tasks, ...anaf.map(({ kind, ...a }) => ({
      kind: 'anaf', page: 'partners', dueDate: null, amount: null, count: 1, ...a,
      href: `/partners.html?${new URLSearchParams({ firm: code, kind: 'suppliers', anaf: 'problems' })}`,
    }))]);
    return { ...s, alerts, tasks };
  }

  /** The summary of one firm, from memory when still valid. */
  async function get(code) {
    const key = keyOf(code);
    if (key === null) return null;
    const hit = cache.get(code);
    if (hit?.key === key) return hit.value;
    const value = await compute(code);
    cache.set(code, { key, value });
    return value;
  }

  /** Summaries of every firm, computed one at a time with a pause between,
   *  so a cold start of 90 firms never freezes the server for other pages. */
  async function getAll() {
    const codes = db.prepare('SELECT code FROM firms ORDER BY code').all().map((f) => f.code);
    // Firms deleted in Saga (and so in our database) must not linger here.
    for (const code of cache.keys()) if (!codes.includes(code)) cache.delete(code);
    const out = [];
    for (const code of codes) {
      out.push([code, await get(code)]);
      await breathe();
    }
    return out;
  }

  /** Prepares every summary in the background (after start, an import, a new
   *  day). Only one run at a time: a second call waits for the first. */
  function warm() {
    warming ??= getAll().catch((err) => console.error('Summary warm-up failed:', err)).finally(() => { warming = null; });
    return warming;
  }

  return { get, getAll, warm };
}
