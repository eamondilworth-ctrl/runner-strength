// Browser check: tapping a step in a run pop-up opens the small step editor,
// whose Time | Distance switch turns a timed warm-up into a distance one
// (and back), and Save sends it to Intervals. iPhone size.
// Run: python3 -m http.server 8123 (in repo root), then node tests/step-measure.mjs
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

const thu = addDays(weekStartOf(todayInSydney()), 10);
const p = emptyPlanner();
p.intervals.endpoint = PROXY;
const tempo = addSession(p, { date: thu, type: 'run', run: { ...makeTemplate('tempo', p.paces), name: 'Tempo run' } });
assert.equal(tempo.run.steps[0].type, 'warmup');
assert.equal(tempo.run.steps[0].measure.by, 'time');
const events = new Map();
{ const ev = { ...eventPayload(p, tempo), id: 700 }; events.set(ev.id, ev); recordSent(p, tempo.id, eventPayload(p, tempo), ev); }
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); const method = init.method || 'GET'; const path = u.pathname.replace('/api/v1/athlete/0', '');
  const ok = (d) => new Response(JSON.stringify(d), { status: 200 });
  const body = init.body ? JSON.parse(init.body) : null;
  if (path === '') return ok({ id: 'i1', name: 'Test' });
  if (path === '/activities' || path === '/wellness') return ok([]);
  if (path === '/events' && method === 'GET') return ok([...events.values()]);
  if (path === '/events/bulk') return ok(body.map((e) => { const f = [...events.values()].find((x) => x.external_id === e.external_id); if (f) return Object.assign(f, e); const ev = { ...e, id: 800 + events.size }; events.set(ev.id, ev); return ev; }));
  const m = path.match(/^\/events\/(\d+)$/);
  if (m) { const e = events.get(Number(m[1])); if (!e) return new Response('', { status: 404 }); if (method === 'PUT') Object.assign(e, body); return ok(e); }
  return ok({});
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Australia/Sydney', colorScheme: process.env.SCHEME || 'light' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.route(`${PROXY}/**`, async (route) => {
  const req = route.request();
  const res = await worker.fetch(new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.method() === 'POST' || req.method() === 'PUT' ? req.postData() : undefined }), env);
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
await page.waitForSelector('.tab[data-view="plan"]');
await page.click('.tab[data-view="plan"]');
const chip = page.locator(`.glance-chip[data-id="${tempo.id}"]`);
await chip.scrollIntoViewIfNeeded();
await chip.click();
await page.click(`.step-tap[data-path="0"]`);
await page.waitForSelector('.step-sheet .se-by');
assert.equal(await page.locator('.step-sheet .se-by button.on').innerText(), 'Time');
await shot('1-time');
await page.click('.step-sheet .se-by button[data-by="distance"]');
assert.equal(await page.locator('.step-sheet .se-by button.on').innerText(), 'Distance');
assert.equal(await page.locator('.step-sheet [data-se="min"]').count(), 0);
await page.selectOption('.step-sheet [data-se="km"]', '2');
await shot('2-distance');
await page.click('[data-action="pl-se-save"]');
await page.waitForFunction((id) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].run.steps[0].measure.by === 'distance', tempo.id);
const w = (await stored()).sessions[tempo.id].run.steps[0];
assert.deepEqual(w.measure, { by: 'distance', km: 2 });
await page.waitForFunction(() => /Intervals/.test(document.body.innerText));
await page.waitForTimeout(500);
const ev = [...events.values()].find((e) => e.external_id === externalId(tempo));
assert.match(ev.description, /^Warmup\n- .*2(\.0)?km/m, 'Intervals gets the distance warm-up');
await shot('3-saved');

// And back to time.
await page.click(`.step-tap[data-path="0"]`);
await page.click('.step-sheet .se-by button[data-by="time"]');
assert.ok(await page.locator('.step-sheet [data-se="min"]').count());
await page.click('[data-action="pl-se-save"]');
await page.waitForFunction((id) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].run.steps[0].measure.by === 'time', tempo.id);
assert.deepEqual(errors, []);
await browser.close();
console.log('step-measure: ok');
