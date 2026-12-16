// Builds the Express app. The database comes from outside as a function:
// server.js opens the real SQLite copy (lazily, so a first import through the
// UI works without a restart); tests hand in an in-memory one.

import express from 'express';
import { fileURLToPath } from 'node:url';
import { firmsRouter, BadRequest } from './routes/firms.js';
import { importsRouter } from './routes/imports.js';
import { guideRouter } from './routes/guide.js';
import { newsRouter } from './routes/news.js';

const noImporter = async () => ({ ok: false, output: 'importer not available' });

export function createApp(database, { runImport = noImporter, today, invoices, anaf, guideShotsDir = null } = {}) {
  const app = express();

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', database: database() ? 'ready' : 'missing' });
  });

  // Before the first import there is no database yet: no router either.
  let firms = null;
  const firmsApi = () => {
    const db = database();
    return db ? (firms ??= firmsRouter(db, { ...(today && { today }), invoices, anaf })) : null;
  };
  // Prepares every firm's summary in the background (see services/summaries.js):
  // server.js calls it at start and every few minutes, the import after it runs.
  app.warm = () => firmsApi()?.warm() ?? Promise.resolve();

  app.use('/api/imports', importsRouter(database, runImport, app.warm));
  app.use('/api/guide', guideRouter({ shotsDir: guideShotsDir }));
  app.use('/api/news', newsRouter());

  // Before the first import, say so clearly instead of crashing.
  app.use('/api/firms', (req, res, next) => {
    const router = firmsApi();
    if (!router) return res.status(503).json({ error: 'no data yet: run "npm run import -- --all" first' });
    router(req, res, next);
  });

  app.use('/api', (req, res) => res.status(404).json({ error: `no such endpoint: ${req.method} ${req.originalUrl}` }));

  app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))));
  // Guide screenshots live in data-private/ (they show real firms); served
  // only by this local server, never part of public/ or of git.
  if (guideShotsDir) app.use('/guide-shots', express.static(guideShotsDir));

  // Express 5 forwards thrown errors here. Our accounting functions throw
  // RangeError for impossible periods (to before from, two years): also a 400.
  app.use((err, req, res, next) => {
    if (err instanceof BadRequest || err instanceof RangeError) {
      return res.status(400).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
