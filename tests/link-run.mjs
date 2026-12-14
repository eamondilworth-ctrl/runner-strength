// Browser check: a free run pulled from Intervals is linked to the week's
// long run (moves to the day it was run, planned workout removed from
// Intervals), then unlinked again. iPhone size.
// Run: python3 -m http.server 8123 (in repo root), then node tests/link-run.mjs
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
const env = { INTERVALS_API_KEY: 'k', APP_PASSCODE: 'passcode-for-tests-1', ALLOWED_ORIGINS: new URL(BASE).origin };

const today = todayInSydney();
const ws = weekStartOf(today);
let longDate = addDays(ws, 6); if (longDate === today) longDate = addDays(today, 5);
const easyDate = addDays(today, 2);

const p = emptyPlanner();
p.intervals.endpoint = PROXY;
const easy = addSession(p, { date: easyDate, type: 'run', run: makeTemplate('easy') });
const long = addSession(p, { date: longDate, type: 'run', run: { ...makeTemplate('long'), name: 'Long run' } });
const events = new Map();
for (const s of [easy, long]) {
  const ev = { ...eventPayload(p, s), id: events.size + 700 };
  events.set(ev.id, ev);
  recordSent(p, s.id, eventPayload(p, s), ev);
}

const activities = [{ id: 'i901', type: 'Run', name: 'Morning Run', start_date_local: `${today}T06:02:00`, distance: 18240, moving_time: 6420, elapsed_time: 6500, average_heartrate: 146, max_heartrate: 165, total_elevation_gain: 96, device_name: 'Garmin Forerunner 265' }];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); const method = init.method || 'GET'; const path = u.pathname.replace('/api/v1/athlete/0', '');
  const ok = (d) => new Response(JSON.stringify(d), { status: 200 });
  const body = init.body ? JSON.parse(init.body) : null;
  if (path === '') return ok({ id: 'i1', name: 'Test' });
  if (path === '/activities') return ok(activities);
  if (path === '/wellness') return ok([]);
  if (path === '/events' && method === 'GET') return ok([...events.values()]);
  if (path === '/events/bulk') return ok(body.map((e) => { const f = [...events.values()].find((x) => x.external_id === e.external_id); if (f) return Object.assign(f, e); const ev = { ...e, id: 800 + events.size }; events.set(ev.id, ev); return ev; }));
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

await page.goto(BASE);
await page.waitForSelector('.strip-day');
// The free run comes in as an unplanned run on today.
await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions).some((s) => s.unplanned));
await page.click(`.strip-day[data-date="${today}"]`);
await shot('1-home');
await page.locator('.week-page .workout-card.completed .wc-main').first().click();
await page.waitForSelector('.sheet .link-chip');
await shot('2-unplanned-run');
await page.click('.sheet .link-chip');
await page.waitForSelector('.sheet .link-choice');
const choices = await page.locator('.sheet .link-choice').allInnerTexts();
assert.equal(choices.length, 2);
assert.match(choices.find((c) => /Closest/.test(c)), /Long run/);
await shot('3-pick');
await page.locator('.sheet .link-choice', { hasText: 'Long run' }).click();
await page.waitForFunction((id) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].status === 'completed', long.id);
await page.waitForFunction(() => !JSON.parse(localStorage.getItem('runner-strength-planner-v1')).pendingDeletes.length);
let s = (await stored()).sessions[long.id];
assert.equal(s.date, today);
assert.equal(s.result.plannedDate, longDate);
assert.equal(s.result.activity.id, 'i901');
assert.ok(![...events.values()].some((e) => e.external_id === externalId(long)), 'planned long run removed from Intervals');
assert.equal(Object.values((await stored()).sessions).filter((x) => x.unplanned).length, 0);
assert.match(await page.locator('.sheet .act-head').innerText(), /planned/i);
await shot('4-linked');
await page.click('.sheet [data-action="pl-close-sheet"].sheet-close');
await shot('5-home-after');

// A fresh check for runs leaves it linked.
await page.reload(); await page.waitForSelector('.strip-day');
await page.waitForTimeout(800);
assert.equal((await stored()).sessions[long.id].result.activity.id, 'i901');

// Unlink: the long run goes back to its day, the run is unplanned again.
await page.click(`.strip-day[data-date="${today}"]`);
await page.locator('.week-page .workout-card.completed .wc-main').first().click();
await page.click('.sheet [data-action="pl-menu"]');
await shot('6-menu');
await page.click('.sheet [data-action="pl-unlink"]');
await page.waitForFunction((id) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].status === 'planned', long.id);
s = (await stored()).sessions[long.id];
assert.equal(s.date, longDate);
assert.ok(Object.values((await stored()).sessions).some((x) => x.unplanned && x.result.activity.id === 'i901'));
await page.waitForFunction(() => document.querySelector('.sheet .link-chip'));
// It goes back on Intervals as a planned workout.
await page.waitForTimeout(800);
assert.ok([...events.values()].some((e) => e.external_id === externalId(long)), 'long run sent to Intervals again');
assert.deepEqual(errors, []);
await browser.close();
console.log('link-run: ok');
