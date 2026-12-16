// Firm summaries in memory: computed once, rebuilt exactly when the data,
// the day or the ANAF check changes, and never kept for a deleted firm.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRM, sample } from './fixtures.js';
import { summaryCache } from '../services/summaries.js';

function setup() {
  const db = sample();
  let day = '2026-04-10';
  let version = 0;
  let anafCalls = 0;
  const cache = summaryCache(db, {
    today: () => day,
    anafAlerts: async () => { anafCalls += 1; return [{ level: 'bad', kind: 'anaf-supplier', title: 'Furnizor radiat' }]; },
    anafVersion: () => version,
  });
  return { db, cache, calls: () => anafCalls, nextDay: () => { day = '2026-04-11'; }, newCheck: () => { version += 1; } };
}

test('a summary is computed once and then served from memory', async () => {
  const s = setup();
  const first = await s.cache.get(FIRM);
  assert.equal(await s.cache.get(FIRM), first);
  assert.equal(s.calls(), 1);
  // ANAF findings are part of it, as an alert and as a task.
  assert.ok(first.alerts.some((a) => a.title === 'Furnizor radiat'));
  assert.ok(first.tasks.some((t) => t.kind === 'anaf' && t.page === 'partners'));
});

test('rebuilt after an import, on a new day and after an ANAF check', async () => {
  const s = setup();
  await s.cache.get(FIRM);
  s.db.prepare("UPDATE firms SET imported_at = 'y' WHERE code = ?").run(FIRM);
  await s.cache.get(FIRM);
  s.nextDay();
  await s.cache.get(FIRM);
  s.newCheck();
  await s.cache.get(FIRM);
  assert.equal(s.calls(), 4);
});

test('a firm deleted from the database disappears from the list', async () => {
  const s = setup();
  assert.equal((await s.cache.getAll()).length, 1);
  s.db.prepare('DELETE FROM entries WHERE firm_code = ?').run(FIRM);
  s.db.prepare('DELETE FROM firms WHERE code = ?').run(FIRM);
  assert.deepEqual(await s.cache.getAll(), []);
  assert.equal(await s.cache.get(FIRM), null);
});

test('warm-up runs once at a time', async () => {
  const s = setup();
  const a = s.cache.warm();
  assert.equal(s.cache.warm(), a);
  await a;
  assert.equal(s.calls(), 1);
});
