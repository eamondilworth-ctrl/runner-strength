// Browser check: the Plan tab's "This week" header shows run distance as
// done / planned ("21 / 42.4 km"); the Home Totals card shows one period at a
// time (Week | Month switch) as "21 of 42.4 km" with a bar. iPhone size.
// Run: python3 -m http.server 8123 (in repo root), then node tests/week-km.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { emptyPlanner, addSession, setStatus, weekTotals } from '../planner/model.js';
import { makeTemplate } from '../planner/runs.js';
import { todayInSydney, weekStartOf, addDays } from '../planner/dates.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';

const ws = weekStartOf(todayInSydney());
const p = emptyPlanner();
const runs = [[0, 'easy', 10.5], [1, 'tempo', 10.5], [3, 'easy'], [5, 'long'], [6, 'easy']].map(([d, kind, km]) => {
  const s = addSession(p, { date: addDays(ws, d), type: 'run', run: { ...makeTemplate(kind), name: `${kind[0].toUpperCase()}${kind.slice(1)} run` } });
  if (km) setStatus(p, s.id, 'completed', { km, minutes: 55 });
  return s;
});
addSession(p, { date: addDays(ws, 2), type: 'strength', strength: { session: 'A', programWeek: 1 } });
const planned = weekTotals(p, ws).run.planned.km;
assert.ok(runs.length === 5 && planned > 21);

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Australia/Sydney', colorScheme: process.env.SCHEME || 'light' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.route(/workers\.dev|proxy\.test/, (r) => r.abort());
await ctx.addInitScript((planner) => {
  if (sessionStorage.getItem('seeded')) return;
  sessionStorage.setItem('seeded', '1');
  localStorage.clear();
  localStorage.setItem('runner-strength-planner-v1', planner);
}, JSON.stringify(p));
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

await page.goto(BASE);
await page.waitForSelector('.tot-dist');
const dist = async () => (await page.locator('.tot-dist').innerText()).replace(/\s+/g, ' ');
assert.equal(await dist(), `21 of ${planned} km`);
assert.match((await page.locator('.tot-tiles').innerText()).replace(/\s+/g, ' '), /Runs 2\/5 Strength 0\/1 Time/);
const box = await page.locator('.tot-dist').boundingBox();
assert.ok(box.height < 45, 'distance on one line');
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await shot('home-week');
await page.click('[data-action="pl-tot-mode"][data-mode="month"]');
assert.equal(await page.locator('[data-action="pl-tot-mode"][data-mode="month"]').getAttribute('aria-selected'), 'true');
assert.match(await dist(), /^\d+(\.\d)? of [\d.]+ km$/);
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await shot('home-month');
await page.click('[data-action="pl-tot-mode"][data-mode="week"]');

await page.click('.tab[data-view="plan"]');
await page.waitForSelector('.ov-week .ov-head');
const head = await page.locator('.ov-week .ov-head span').first().innerText();
assert.ok(head.includes(`5 runs · 21 / ${planned} km · 1 strength`), head);
const next = await page.locator('.ov-week .ov-head span').nth(1).innerText();
assert.ok(!next.includes(' / '), next); // future weeks: planned only
await shot('plan-week');

assert.deepEqual(errors, []);
await browser.close();
console.log('week-km: ok', head);
