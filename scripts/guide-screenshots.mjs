// Takes the screenshots shown in the user guide (ghid.html).
//
//   npm run guide:shots            (uses the first imported firm)
//   npm run guide:shots -- 0005    (uses firm 0005)
//
// The screenshots show real firms and figures, so they are written to
// data-private/guide-shots/ (never committed) and only this computer's
// server shows them. Run it again after the app changes or after an import.
//
// How: starts the app on a free port, starts Microsoft Edge without a window
// (headless) and drives it through its DevTools protocol, the same channel
// the browser's F12 tools use. Both are stopped at the end.

import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import { openDatabase } from '../db/database.js';
import { localOptions } from '../local-options.js';

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = fileURLToPath(new URL('../data-private/guide-shots/', import.meta.url));
const DEBUG_PORT = 9338;
const WIDTH = 1440;
const HEIGHT = 900;

// name -> page, and optionally the part of it to keep (a JS expression that
// returns the element) and something to do first (open a drawer, a tooltip).
const SHOTS = [
  { name: 'dashboard', path: '/' },
  { name: 'dashboard-firms', path: '/', part: "document.getElementById('firms').closest('section')" },
  { name: 'dashboard-today', path: '/', part: "document.getElementById('today').closest('section')" },
  { name: 'news', path: '/noutati.html' },
  { name: 'menu', path: '/firm.html?firm={firm}', part: "document.getElementById('sidebar')" },
  { name: 'overview', path: '/firm.html?firm={firm}' },
  { name: 'overview-indicators', path: '/firm.html?firm={firm}', part: "document.getElementById('ind-table').closest('section')" },
  { name: 'pnl', path: '/pnl.html?firm={firm}' },
  { name: 'open-items', path: '/open-items.html?firm={firm}' },
  { name: 'cash', path: '/cash.html?firm={firm}' },
  {
    name: 'help', path: '/cash.html?firm={firm}', part: "document.getElementById('summary')",
    // Hover is not possible without a mouse: focusing the "?" opens the same box.
    before: "document.querySelectorAll('#summary button.help')[3]?.focus()", margin: 120,
  },
  { name: 'partners', path: '/partners.html?firm={firm}' },
  { name: 'vat', path: '/vat.html?firm={firm}' },
  { name: 'invoices', path: '/invoices.html?firm={firm}' },
  { name: 'declarations', path: '/declarations.html?firm={firm}' },
  { name: 'vat-returns', path: '/declarations.html?firm={firm}', part: "document.getElementById('vat-returns')" },
  { name: 'close', path: '/close.html?firm={firm}' },
  { name: 'balance', path: '/balance.html?firm={firm}' },
  {
    name: 'ledger', path: '/balance.html?firm={firm}',
    // A bank account: it has movements in any month, so the statement is not empty.
    before: "([...document.querySelectorAll('#balance tbody tr.clickable')].find((r) => r.textContent.startsWith('5121')) ?? document.querySelector('#balance tbody tr.clickable'))?.click()",
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startEdge() {
  const profile = join(tmpdir(), `saga-guide-edge-${process.pid}`);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page) return { edge, profile, wsUrl: page.webSocketDebuggerUrl };
    } catch { /* not listening yet */ }
    await sleep(200);
  }
  edge.kill();
  throw new Error(`Edge did not start (${EDGE}). Set EDGE to msedge.exe's path.`);
}

// A tiny DevTools client: send a command, wait for the answer with the same id.
async function devtools(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  return { send, evaluate, close: () => ws.close() };
}

// A page is ready when its placeholders are gone; charts and tables arrive
// after the first paint, so waiting for "load" alone is not enough.
async function waitReady(evaluate) {
  for (let i = 0; i < 60; i++) {
    const busy = await evaluate("document.querySelectorAll('.skeleton, .loading').length + (document.querySelector('#status')?.textContent === 'Se încarcă…' ? 1 : 0)");
    if (busy === 0) break;
    await sleep(250);
  }
  await sleep(600);
}

async function main() {
  const db = openDatabase();
  const firms = db.prepare('SELECT code FROM firms ORDER BY code').all().map((f) => f.code);
  const firm = process.argv[2] ?? firms[0];
  if (!firms.includes(firm)) throw new Error(`firm ${firm} is not imported (imported: ${firms.join(', ')})`);

  const server = createApp(() => db, localOptions()).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { edge, profile, wsUrl } = await startEdge();
  mkdirSync(OUT, { recursive: true });

  try {
    const { send, evaluate, close } = await devtools(wsUrl);
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    for (const shot of SHOTS) {
      await send('Page.navigate', { url: base + shot.path.replace('{firm}', firm) });
      await sleep(300);
      await waitReady(evaluate);
      if (shot.before) { await evaluate(shot.before); await waitReady(evaluate); }
      let clip;
      if (shot.part) {
        // Page coordinates (scroll included), so a part below the fold is captured whole.
        const box = await evaluate(`(() => { const e = ${shot.part}; if (!e) return null; const r = e.getBoundingClientRect();
          return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; })()`);
        if (!box) { console.warn(`skip ${shot.name}: part not found`); continue; }
        const m = shot.margin ?? 8;
        clip = { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.width + 16, height: box.height + 8 + m, scale: 1 };
      }
      const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip && { clip, captureBeyondViewport: true }) });
      writeFileSync(join(OUT, `${shot.name}.png`), Buffer.from(data, 'base64'));
      console.log(`${shot.name}.png`);
    }
    close();
  } finally {
    edge.kill();
    server.close();
    db.close?.();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log(`${SHOTS.length} screenshots of firm ${firm} in ${OUT}`);
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
