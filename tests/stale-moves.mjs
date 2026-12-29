// Browser check: a run moved to a past day or skipped comes off Intervals, one
// moved back is sent again, a leftover from before is cleaned up on open, and
// Home only says "up to date" when it is. iPhone size.
// Run: python3 -m http.server 8123 (in repo root), then node tests/stale-moves.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import { emptyPlanner, addSession, eventPayload, recordSent, externalId } from '../planner/model.js';
import { makeTemplate } from '../planner/runs.js';
import { todayInSydney, weekStartOf, addDays } from '../planner/dates.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const PROXY = 'https://proxy.test';
const kv = new Map();
const env = { INTERVALS_API_KEY: 'k', APP_PASSCODE: 'passcode-for-tests-1', ALLOWED_ORIGINS: new URL(BASE).origin,
  SYNC_KV: { get: async (k, o) => { const v = kv.get(k) ?? null; return v && (o === 'json' || o?.type === 'json') ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, v); } } };

const today = todayInSydney();
const yday = addDays(today, -1); const tmrw = addDays(today, 1);

const p = emptyPlanner();
p.intervals.endpoint = PROXY;
const mk = (name, date) => addSession(p, { date, type: 'run', run: { ...makeTemplate('intervals'), name } });
const leftover = mk('Leftover reps', today);
const easy = mk('Easy aerobic', today);
const tempo = mk('Tempo run', today);
const edited = mk('Edited run', tmrw);
const events = new Map();
for (const s of [leftover, easy, tempo, edited]) {
  const ev = { ...eventPayload(p, s), id: events.size + 700 };
  events.set(ev.id, ev);
  recordSent(p, s.id, eventPayload(p, s), ev);
}
leftover.date = yday; // moved by the old version: Intervals was never told
let down = false; let nextId = 800;
const activities = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); const method = init.method || 'GET'; const path = u.pathname.replace('/api/v1/athlete/0', '');
  if (down && path.startsWith('/events')) return new Response('', { status: 500 });
  const ok = (d) => new Response(JSON.stringify(d), { status: 200 });
  const body = init.body ? JSON.parse(init.body) : null;
  if (path === '') return ok({ id: 'i1', name: 'Test' });
  if (path === '/activities') return ok(activities);
  if (path === '/wellness') return ok([]);
  if (path === '/events' && method === 'GET') return ok([...events.values()]);
  if (path === '/events/bulk') return ok(body.map((e) => { const f = [...events.values()].find((x) => x.external_id === e.external_id); if (f) return Object.assign(f, e); const ev = { ...e, id: nextId++ }; events.set(ev.id, ev); return ev; }));
  if (path === '/events/bulk-delete') { for (const { external_id } of body) for (const [id, e] of events) if (e.external_id === external_id) events.delete(id); return ok({}); }
  const m = path.match(/^\/events\/(\d+)$/);
  if (m) { const e = events.get(Number(m[1])); if (!e) return new Response('', { status: 404 }); if (method === 'DELETE') events.delete(e.id); else if (method === 'PUT') Object.assign(e, body); return ok(e); }
  if (/\/laps$|\/intervals$/.test(path)) return ok({ icu_intervals: [] });
  if (/streams/.test(path)) return ok([]);
  return ok({});
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Australia/Sydney', colorScheme: process.env.SCHEME || 'light' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#eef0ea"/></svg>' }));
await page.route(`${PROXY}/**`, async (route) => {
  const req = route.request();
  const res = await worker.fetch(new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.method() === 'POST' ? req.postData() : undefined }), env);
  route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
});
await ctx.addInitScript(([planner, pass]) => {
  if (sessionStorage.getItem('seeded')) return;
  sessionStorage.setItem('seeded', '1');
  localStorage.clear();
  localStorage.setItem('runner-strength-planner-v1', planner);
  localStorage.setItem('runner-strength-proxy-passcode', pass);
}, [JSON.stringify(p), env.APP_PASSCODE]);
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-planner-v1')));
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

const evFor = (s) => [...events.values()].find((e) => e.external_id === externalId(s));
const text = () => page.locator('body').innerText();
const until = async (fn, what) => { for (let i = 0; i < 50; i++) { if (await fn()) return; await page.waitForTimeout(100); } assert.fail(what); };
const act = (action, data) => page.evaluate(([a, d]) => { const b = document.createElement('button'); b.dataset.action = a; Object.assign(b.dataset, d); document.querySelector('#app .app-shell').append(b); b.click(); }, [action, data]);

await page.goto(BASE);
await page.waitForSelector('.strip-day');
await until(() => !evFor(leftover), 'an old leftover is removed on open');
await until(async () => /Leftover reps removed from Intervals/.test(await text()), 'says so');
assert.ok(evFor(easy) && evFor(tempo) && evFor(edited), 'nothing else is removed');
await shot('1-cleaned');

// Move today's run to yesterday: gone. Move it back to tomorrow: there again.
await act('pl-move-to', { id: tempo.id, date: yday });
await until(() => !evFor(tempo), 'moved to a past day');
await act('pl-move-to', { id: tempo.id, date: tmrw });
await until(() => evFor(tempo)?.start_date_local.startsWith(tmrw), 'moved back');

// Skip and back to planned.
await act('pl-status', { id: easy.id, status: 'skipped' });
await until(() => !evFor(easy), 'skipped');
await act('pl-status', { id: easy.id, status: 'planned' });
await until(() => evFor(easy)?.start_date_local.startsWith(today), 'back to planned');
await until(async () => /Runs up to date/.test(await text()), 'up to date');

// Intervals failing: Home says so instead of "up to date", then recovers.
down = true;
await act('pl-move-to', { id: easy.id, date: yday });
await until(async () => /still on Intervals/.test(await text()), 'failure shown');
assert.doesNotMatch(await text(), /Runs up to date/);
await shot('2-failed');
down = false;
await page.click('[data-action="pl-retry-deletes"]');
await until(() => !evFor(easy), 'removed on retry');

// Edited in Intervals: a move leaves it alone and Home says so.
evFor(edited).name = 'Changed by hand';
await act('pl-move-to', { id: edited.id, date: today });
await until(async () => /Edited run was changed in Intervals, so the app left it alone/.test(await text()), 'conflict shown');
assert.doesNotMatch(await text(), /Runs up to date/);
await shot('3-conflict');
assert.equal(events.size, 2);
assert.deepEqual(errors, []);
await browser.close();
console.log('stale-moves: ok');
