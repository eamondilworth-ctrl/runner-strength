// Browser check: on the Plan tab, holding a planned run and dropping it on a
// day with another planned run swaps their days (both updated on Intervals);
// dropping on a day whose run is done just moves it. iPhone size.
// Run: python3 -m http.server 8123 (in repo root), then node tests/swap-drag.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import { emptyPlanner, addSession, eventPayload, recordSent, externalId, setStatus } from '../planner/model.js';
import { makeTemplate } from '../planner/runs.js';
import { todayInSydney, weekStartOf, addDays } from '../planner/dates.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const PROXY = 'https://proxy.test';
const env = { INTERVALS_API_KEY: 'k', APP_PASSCODE: 'passcode-for-tests-1', ALLOWED_ORIGINS: new URL(BASE).origin };

const today = todayInSydney();
const next = addDays(weekStartOf(today), 7); // next Monday: all days in the future
const tue = addDays(next, 1); const thu = addDays(next, 3); const sat = addDays(next, 5);

const p = emptyPlanner();
p.intervals.endpoint = PROXY;
const easy = addSession(p, { date: tue, type: 'run', run: { ...makeTemplate('easy'), name: 'Easy run' } });
const tempo = addSession(p, { date: thu, type: 'run', run: { ...makeTemplate('tempo'), name: 'Tempo run' } });
const gym = addSession(p, { date: thu, type: 'strength', strength: { session: 'A', programWeek: 1 } });
const done = addSession(p, { date: sat, type: 'run', run: { ...makeTemplate('long'), name: 'Long run' } });
setStatus(p, done.id, 'completed', {});
const events = new Map();
for (const s of [easy, tempo]) {
  const ev = { ...eventPayload(p, s), id: events.size + 700 };
  events.set(ev.id, ev);
  recordSent(p, s.id, eventPayload(p, s), ev);
}
const activities = [];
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

const evFor = (s) => [...events.values()].find((e) => e.external_id === externalId(s));
const cdp = await ctx.newCDPSession(page);
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
async function drag(from, to) {
  const a = await from.boundingBox();
  const x0 = a.x + a.width / 2, y0 = a.y + a.height / 2;
  await touch('touchStart', x0, y0);
  await page.waitForTimeout(500);
  const b = await to.boundingBox();
  const x1 = b.x + b.width / 2, y1 = b.y + b.height / 2;
  for (let i = 1; i <= 8; i++) await touch('touchMove', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8);
  if (drag.mid) { await shot(drag.mid); drag.mid = null; }
  await touch('touchEnd');
}

await page.goto(BASE);
await page.waitForSelector('.tab[data-view="plan"]');
await page.click('.tab[data-view="plan"]');
await page.waitForSelector(`.ov-week li[data-drop-date="${tue}"]`);
await page.evaluate((d) => { const el = document.querySelector(`.ov-week li[data-drop-date="${d}"]`).closest('.ov-week'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70); }, tue);
await page.waitForTimeout(300);
await shot('1-plan-before');

// Easy (Tue) onto Thu: swaps with the tempo run; strength stays on Thu.
drag.mid = '2-dragging';
await drag(page.locator(`.glance-chip[data-id="${easy.id}"]`), page.locator(`.ov-week li[data-drop-date="${thu}"]`));
await page.waitForFunction(([id, d]) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].date === d, [easy.id, thu]);
let st = (await stored()).sessions;
assert.equal(st[easy.id].date, thu);
assert.equal(st[tempo.id].date, tue);
assert.equal(st[gym.id].date, thu, 'strength is not swapped with a run');
await page.waitForFunction(() => document.body.innerText.includes('Intervals updated'));
assert.match(await page.locator('body').innerText(), /Swapped: Easy run → Thu \d+, Tempo run → Tue \d+\. Intervals updated\./);
await shot('3-swapped');
await page.evaluate(() => window.scrollTo(0, 0)); await shot('3b-notice');
await page.evaluate((d) => document.querySelector(`.ov-week li[data-drop-date="${d}"]`).scrollIntoView({ block: 'center' }), thu); await page.waitForTimeout(200);
assert.ok(evFor(easy).start_date_local.startsWith(thu), 'easy run moved on Intervals');
assert.ok(evFor(tempo).start_date_local.startsWith(tue), 'tempo run moved on Intervals');

// Tempo (now Tue) onto Sat, where the long run is done: just moves, no swap.
await drag(page.locator(`.glance-chip[data-id="${tempo.id}"]`), page.locator(`.ov-week li[data-drop-date="${sat}"]`));
await page.waitForFunction(([id, d]) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].date === d, [tempo.id, sat]);
st = (await stored()).sessions;
assert.equal(st[done.id].date, sat, 'a done run is never swapped');
assert.equal(st[done.id].status, 'completed');
await shot('4-moved-next-to-done');
await page.waitForFunction(() => /sent to Intervals/.test(document.querySelector('.notice')?.innerText || ''));
await page.waitForTimeout(300);

// A done run is locked: holding it starts no drag and it stays put.
{
  const d = page.locator(`.glance-chip[data-id="${done.id}"]`);
  await d.scrollIntoViewIfNeeded();
  const a = await d.boundingBox();
  const b = await page.locator(`.ov-week li[data-drop-date="${addDays(next, 6)}"]`).boundingBox();
  const x0 = a.x + a.width / 2, y0 = a.y + a.height / 2;
  await touch('touchStart', x0, y0);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.drag-ghost').count(), 0, 'no drag on a done run');
  for (let i = 1; i <= 6; i++) await touch('touchMove', x0, y0 + (b.y + 30 - y0) * i / 6);
  await touch('touchEnd');
  await page.waitForTimeout(300);
  assert.equal((await stored()).sessions[done.id].date, sat, 'done run not moved');
}

// The app redraws mid-drag (e.g. "Intervals updated" arrives): the dragged
// copy must still drop and then disappear, not stay stuck on screen.
{
  const chip = page.locator(`.glance-chip[data-id="${easy.id}"]`);
  await chip.scrollIntoViewIfNeeded();
  const a = await chip.boundingBox();
  const x0 = a.x + a.width / 2, y0 = a.y + a.height / 2;
  await touch('touchStart', x0, y0);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.drag-ghost').count(), 1);
  // Redraw: the card under the finger is replaced by a fresh one.
  await page.evaluate((id) => { const el = document.querySelector(`.glance-chip[data-id="${id}"]`); el.replaceWith(el.cloneNode(true)); }, easy.id);
  const b = await page.locator(`.ov-week li[data-drop-date="${addDays(next, 4)}"]`).boundingBox();
  for (let i = 1; i <= 6; i++) await touch('touchMove', x0 + (b.x + 60 - x0) * i / 6, y0 + (b.y + b.height / 2 - y0) * i / 6);
  await touch('touchEnd');
  await page.waitForFunction(([id, d]) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].date === d, [easy.id, addDays(next, 4)]);
  assert.equal(await page.locator('.drag-ghost').count(), 0, 'no stuck copy after the drop');
  // A hold that a redraw interrupts before the copy appears leaves nothing behind either.
  const c = await page.locator(`.glance-chip[data-id="${easy.id}"]`).boundingBox();
  await touch('touchStart', c.x + 20, c.y + 20);
  await page.evaluate((id) => { const el = document.querySelector(`.glance-chip[data-id="${id}"]`); el.replaceWith(el.cloneNode(true)); }, easy.id);
  await page.waitForTimeout(500);
  await touch('touchEnd');
  assert.equal(await page.locator('.drag-ghost').count(), 0, 'no copy from a redrawn card');
}
assert.deepEqual(errors, []);
await browser.close();
console.log('swap-drag: ok');
