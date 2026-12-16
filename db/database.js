// One place that knows where our SQLite copy lives. The accounting modules
// take a `db` argument instead of opening it themselves, so tests can hand
// them a small in-memory database with made-up entries.

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export const DB_PATH = new URL('../data-private/app.sqlite', import.meta.url);
const SCHEMA_PATH = new URL('./schema.sql', import.meta.url);

// The web app only reads: the Python importer is the single writer.
export function openDatabase(path = DB_PATH) {
  return new DatabaseSync(path, { readOnly: true });
}

// Empty database with our schema, for tests.
export function createMemoryDatabase() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(SCHEMA_PATH, 'utf8'));
  return db;
}
