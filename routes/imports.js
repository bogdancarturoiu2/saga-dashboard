// /api/imports: history of imports, and "update from Saga" (runs the importer).
// The runner is passed in, so tests use a fake one instead of starting Python.

import { Router } from 'express';

export function importsRouter(database, runImport, afterImport = () => {}) {
  const router = Router();
  // Two imports at once would both rewrite the same firms: allow one at a time.
  let running = false;

  router.get('/', (req, res) => {
    const db = database();
    if (!db) return res.json([]);
    res.json(db.prepare(`
      SELECT i.id, i.firm_code AS firmCode, f.name AS firmName, i.started_at AS startedAt,
             i.finished_at AS finishedAt, i.backup_file AS backupFile,
             i.entries_count AS entriesCount, i.status, i.error
        FROM imports i LEFT JOIN firms f ON f.code = i.firm_code
       ORDER BY i.id DESC LIMIT 30`).all());
  });

  router.post('/', async (req, res) => {
    if (running) return res.status(409).json({ error: 'an import is already running' });
    running = true;
    try {
      const { ok, output } = await runImport();
      // New data: start rebuilding the firm summaries now, not on the next visit.
      afterImport();
      res.json({ ok, summary: output.trim().split('\n').at(-1) ?? '' });
    } finally {
      running = false;
    }
  });

  return router;
}
