// Browser check: a finished run card puts pace and HR on the same line as
// distance and time, in italics ("9.01 km · 50 min · 5:30 /km · 158 bpm"),
// and still shows the "Planned ..." tag. iPhone size.
// Run: python3 -m http.server 8123 (in repo root), then node tests/run-card-line.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { emptyPlanner, addSession, setStatus } from '../planner/model.js';
import { makeTemplate } from '../planner/runs.js';
import { todayInSydney } from '../planner/dates.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';
const DEVICE = process.env.DEVICE || 'iPhone 13';

const p = emptyPlanner();
const s = addSession(p, { date: todayInSydney(), type: 'run', run: { ...makeTemplate('intervals'), name: 'Extended Intervals 3 x 1.6km' } });
setStatus(p, s.id, 'completed', { km: 9.01, minutes: 50, activity: { id: 'i1', pace: 330, avgHr: 158 } });

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices[DEVICE], timezoneId: 'Australia/Sydney', colorScheme: process.env.SCHEME || 'light' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.route(/workers\.dev|proxy\.test/, (r) => r.abort());
await ctx.addInitScript((planner) => {
  if (sessionStorage.getItem('seeded')) return;
  sessionStorage.setItem('seeded', '1');
  localStorage.clear();
  localStorage.setItem('runner-strength-planner-v1', planner);
}, JSON.stringify(p));

await page.goto(BASE);
const done = page.locator('.workout-card .wc-done').first();
await done.waitFor();
assert.equal(await done.locator('.wc-head').innerText(), '9.01 km · 50 min');
assert.equal(await done.locator('.wc-sub').innerText(), '5:30 /km · 158 bpm');
// The "·" between them is drawn by CSS (hidden when the line wraps).
assert.equal(await done.locator('.wc-sub').evaluate((e) => getComputedStyle(e, '::before').content), '"·"');
const [hb, sb] = [await done.locator('.wc-head').boundingBox(), await done.locator('.wc-sub').boundingBox()];
const sameLine = Math.abs(hb.y + hb.height - (sb.y + sb.height)) < 4;
console.log(DEVICE, sameLine ? 'one line' : 'wrapped');
assert.equal(await done.locator('.wc-sub').evaluate((e) => getComputedStyle(e).fontStyle), 'italic');
assert.equal(await done.locator('.wc-head').evaluate((e) => getComputedStyle(e).fontStyle), 'normal');
assert.equal(await page.locator('.workout-card .wc-result').count(), 0, 'no separate pace/HR line');
assert.match(await page.locator('.workout-card .wc-planned').first().innerText(), /^Planned /);
if (SHOTS) await page.locator('.workout-card').first().screenshot({ path: `${SHOTS}/card-${DEVICE.replace(/\W+/g, '-')}-${process.env.SCHEME || 'light'}.png` });
assert.deepEqual(errors, []);
await browser.close();
console.log('ok');
