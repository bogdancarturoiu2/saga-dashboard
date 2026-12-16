// /api/news : changes in tax and accounting rules, from content/news.json.
// Read on every request, so a new entry shows up without restarting the app.
// Which firms an entry affects is worked out by the page from /api/firms/agenda,
// so this route needs no database and works before the first import.

import { Router } from 'express';
import { readFileSync } from 'node:fs';

const NEWS_PATH = new URL('../content/news.json', import.meta.url);
const STATUSES = new Set(['in-force', 'draft', 'app']);

export function loadNews(path = NEWS_PATH) {
  const { news } = JSON.parse(readFileSync(path, 'utf8'));
  // A typo in a hand-written entry should be caught here, loudly, not shown half-broken.
  for (const n of news) {
    if (!n.id || !n.date || !n.title || !STATUSES.has(n.status)) throw new Error(`news entry ${n.id ?? '?'} is incomplete`);
  }
  return [...news].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function newsRouter({ path } = {}) {
  const router = Router();
  router.get('/', (req, res) => res.json({ news: loadNews(path) }));
  return router;
}
