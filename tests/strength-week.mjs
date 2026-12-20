// Browser check: Session B finished last week, nothing advanced the program
// week, and this week's Session B is planned for today. Tapping Start must
// open the warm-up of a fresh session, not "Session B complete" (it is now
// a copy of the saved "Single-leg & core" workout). Run: python3 -m http.server 8123, then node tests/strength-week.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { emptyPlanner, addSession, setStatus } from '../planner/model.js';
import { todayInSydney, weekStartOf, addDays } from '../planner/dates.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';

const today = todayInSydney();
const lastWeek = addDays(weekStartOf(today), -4);
const p = emptyPlanner();
const doneB = addSession(p, { date: lastWeek, type: 'strength', strength: { session: 'B', programWeek: 5 } });
setStatus(p, doneB.id, 'completed', { programWeek: 5, session: 'B' });
const plannedB = addSession(p, { date: today, type: 'strength', strength: { session: 'B', programWeek: 5 } });
const ids = ['reverse-lunge', 'hip-hinge', 'bent-calf', 'step-down', 'side-plank', 'bird-dog', 'pushup-b'];
const strength = {
  week: 5, selectedSession: 'B',
  completed: Object.fromEntries(ids.map((id) => [`5-B-${id}`, Array(6).fill(true)])),
  log: [{ date: `${lastWeek}T08:00:00.000Z`, week: 5, session: 'B' }], setLog: {}, warmups: {},
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Australia/Sydney' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.route(/workers\.dev|proxy\.test/, (r) => r.abort());
await ctx.addInitScript(([pl, st]) => {
  if (sessionStorage.getItem('seeded')) return;
  sessionStorage.setItem('seeded', '1');
  localStorage.clear();
  localStorage.setItem('runner-strength-planner-v1', pl);
  localStorage.setItem('runner-strength-progress-v1', st);
}, [JSON.stringify(p), JSON.stringify(strength)]);

await page.goto(BASE);
await page.waitForSelector(`[data-action="pl-start-strength"][data-id="${plannedB.id}"]`);
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-planner-v1')));
assert.equal(saved.sessions[plannedB.id].strength.programWeek, 6, 'planned B moved to week 6');
assert.equal(saved.sessions[doneB.id].strength.programWeek, 5, 'last week stays week 5');
if (SHOTS) await page.screenshot({ path: `${SHOTS}/home.png` });
await page.click(`[data-action="pl-start-strength"][data-id="${plannedB.id}"]`);
await page.waitForTimeout(300);
const text = await page.locator('body').innerText();
assert.ok(!/Session B complete/.test(text), 'not shown as complete');
// Not started yet, so it became a copy of the saved "Single-leg & core" workout.
assert.ok(/Single-leg & core/.test(text), 'opens the saved workout');
assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-planner-v1')))).sessions[plannedB.id].strength.workoutId, 'w-b');
if (SHOTS) await page.screenshot({ path: `${SHOTS}/start.png` });
// Weights: two 4 kg dumbbells
await page.click('[data-action="begin-workout"]');
await page.waitForSelector('[data-action="log-pair"]');
for (let i = 0; i < 4; i += 1) await page.click('[data-action="log-adjust"][data-field="kg"][data-delta="1"]');
await page.click('[data-action="log-pair"]');
assert.match(await page.locator('.set-logger').innerText(), /2 × 4/);
if (SHOTS) await page.locator('.set-logger').scrollIntoViewIfNeeded();
if (SHOTS) await page.screenshot({ path: `${SHOTS}/pair.png` });
await page.click('[data-action="start-set"]');
await page.click('[data-action="finish-set"]');
const st = await page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-progress-v1')));
assert.deepEqual(Object.values(st.setLog).flat().filter(Boolean)[0].kg, 4);
assert.equal(Object.values(st.setLog).flat().filter(Boolean)[0].pair, true);
assert.deepEqual(errors, []);
await browser.close();
console.log('ok');
