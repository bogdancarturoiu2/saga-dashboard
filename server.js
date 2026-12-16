import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { localOptions } from './local-options.js';
import { DB_PATH, openDatabase } from './db/database.js';

const PORT = process.env.PORT || 3000;
// Only this computer can reach the app: it shows real client data and can
// start an import. Opening it to the network is phase 8 (login, HTTPS).
const HOST = '127.0.0.1';
const PROJECT_DIR = fileURLToPath(new URL('.', import.meta.url));
const PYTHON = process.env.PYTHON || fileURLToPath(new URL('./.venv/Scripts/python.exe', import.meta.url));

let db = null;
const database = () => (db ??= existsSync(DB_PATH) ? openDatabase() : null);

// Runs the same command as "npm run import -- --all" and reports how it went.
function runImport() {
  return new Promise((resolve) => {
    execFile(PYTHON, ['importer/import_firm.py', '--all'], { cwd: PROJECT_DIR, timeout: 10 * 60_000 },
      (err, stdout, stderr) => {
        if (stderr) console.error(stderr);
        resolve({ ok: !err, output: stdout || stderr || String(err) });
      });
  });
}

const app = createApp(database, { runImport, ...localOptions() });

// Firm summaries are ready before anyone opens the home page, and rebuilt
// soon after midnight (deadlines move with the day). When nothing changed, a
// check costs a few milliseconds. unref(): this timer never keeps Node alive.
const WARM_EVERY = 10 * 60_000;
setInterval(() => app.warm(), WARM_EVERY).unref();

app.listen(PORT, HOST, (err) => {
  // Express 5 reports startup failures (e.g. port already in use) here;
  // never print "running" for a server that is not.
  if (err) {
    console.error(`Could not start on port ${PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Saga dashboard on http://localhost:${PORT}${database() ? '' : ' (no data yet: run the import)'}`);
  const started = performance.now();
  app.warm().then(() => console.log(`Firm summaries ready in ${Math.round(performance.now() - started)} ms`));
});
