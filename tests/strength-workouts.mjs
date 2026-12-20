// Browser check of the Strength tab without a fixed program: saved workouts,
// Create with "Build for me", swapping a move (in the editor, and during a
// workout just today or always), and picking a saved workout on the Plan.
// Run: python3 -m http.server 8123, then node tests/strength-workouts.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8123/';
const SHOTS = process.env.SHOTS || '';

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Australia/Sydney' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.route(/workers\.dev|proxy\.test/, (r) => r.abort());
const planner = () => page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-planner-v1')));
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

await page.goto(BASE);
await page.waitForSelector('.strip-day');
await page.click('nav.tabs [data-view="workouts"]');
await page.click('.workouts-switch [data-view="strength"]');
await page.waitForSelector('.sw-list');
const tab = await page.locator('.page').innerText();
assert.ok(!/Foundation|Week 1|Session A/.test(tab), 'no fixed program on the tab');
assert.match(tab, /My workouts[\s\S]*Legs & stability[\s\S]*Single-leg & core[\s\S]*Create workout[\s\S]*Suggested[\s\S]*Quick core/i);
await shot('1-tab');

// A saved workout opens with its moves and Start
await page.locator('[data-action="sw-open"]').first().click();
assert.equal(await page.locator('.sw-sheet .sw-ex').count(), 7);
await shot('2-workout');
await page.click('.sw-sheet .sheet-close');

// A suggestion can be added to My workouts
await page.click('[data-action="sw-starter"][data-key="calves-feet"]');
await page.click('[data-action="sw-starter-save"]:not([data-start])');
assert.equal(await page.locator('[data-action="sw-starter"][data-key="calves-feet"]').count(), 0);
assert.match(await page.locator('.sw-sheet').innerText(), /Start now/, 'opens the saved copy');
await page.click('.sw-sheet .sheet-close');
assert.match(await page.locator('.sw-list').innerText(), /Calves & feet/);

// Create: Build for me
await page.click('[data-action="sw-create"]');
await page.click('[data-action="sw-build-focus"][data-value="core"]'); // off
await page.click('[data-action="sw-build-min"][data-value="15"]');
await shot('3-create');
await page.click('[data-action="sw-build"]');
const built = await page.locator('.sw-edit .sw-ex').count();
assert.ok(built >= 3 && built <= 6, `15 min build has ${built} moves`);
assert.equal(await page.inputValue('[data-sw-name]'), 'Legs & hips');
await shot('4-built');
// Swap the first move from the editor
const firstBefore = await page.locator('.sw-edit .sw-ex b').first().innerText();
await page.locator('.sw-edit [data-action="sw-swap-open"]').first().click();
assert.match(await page.locator('.sw-sheet').last().innerText(), /Similar/);
await shot('5-swap');
await page.locator('.sw-pick').first().click();
assert.notEqual(await page.locator('.sw-edit .sw-ex b').first().innerText(), firstBefore);
// Sets − / +, remove, add a move
const dose0 = await page.locator('.sw-edit .sw-ex-text span').first().innerText();
await page.locator('[data-action="sw-sets"][data-delta="1"]').first().click();
assert.equal(Number((await page.locator('.sw-edit .sw-ex-text span').first().innerText())[0]), Number(dose0[0]) + 1);
await page.locator('[data-action="sw-remove"]').last().click();
assert.equal(await page.locator('.sw-edit .sw-ex').count(), built - 1);
await page.click('[data-action="sw-add-open"]');
await page.click('.lib-chip.lg-calves');
await page.click('.lib-tile[data-id="tibialis-raise"]');
assert.equal(await page.locator('.sw-edit .sw-ex').count(), built);
await page.fill('[data-sw-name]', 'My legs');
await page.click('[data-action="sw-save"]:not([data-start])');
let p = await planner();
const mine = p.strengthWorkouts.find((w) => w.name === 'My legs');
assert.ok(mine && mine.exercises.some((x) => x.lib === 'tibialis-raise'));

// Start now: planned on today, then swap a move during the workout, always
await page.click('[data-action="sw-start"]');
await page.click('[data-action="begin-workout"]');
const name0 = await page.locator('.exercise-title').innerText();
await page.click('.sw-swap-btn');
await page.locator('.sw-pick').nth(1).click();
await shot('6-swap-in-workout');
await page.click('[data-action="sw-swap-do"][data-always]');
const name1 = await page.locator('.exercise-title').innerText();
assert.notEqual(name1, name0);
p = await planner();
const s = Object.values(p.sessions).find((x) => x.strength?.workoutId === mine.id);
assert.equal(s.strength.custom.exercises[0].name, name1, 'today\'s copy swapped');
assert.equal(p.strengthWorkouts.find((w) => w.id === mine.id).exercises[0].name, name1, 'saved workout swapped too');
// Once a set is ticked the move can't be swapped
await page.click('[data-action="toggle-set"][data-set="0"]');
await page.click('[data-action="skip-rest"]').catch(() => {});
await page.click('[data-action="go-exercise"][data-index="0"]');
assert.equal(await page.locator('.sw-swap-btn').count(), 0);
await page.click('[data-action="exit-session"]');
await page.waitForSelector('.sw-next');
assert.match(await page.locator('.sw-next').innerText(), /Planned today[\s\S]*My legs[\s\S]*Resume/i);

// Plan: + offers the saved workouts; Change workout swaps one for another
await page.click('nav.tabs [data-view="week"]');
await page.click('.add-circle');
assert.match(await page.locator('.sheet').innerText(), /Legs & stability[\s\S]*My legs/);
await page.click('.sheet [data-action="pl-new-strength"][data-workout="w-b"]');
p = await planner();
const added = Object.values(p.sessions).find((x) => x.strength?.workoutId === 'w-b');
assert.equal(added.strength.custom.name, 'Single-leg & core');
await page.locator('.workout-card', { hasText: 'Single-leg & core' }).locator('.wc-main').click();
await page.click('.sheet [data-action="pl-menu"]');
await page.click('[data-kind="workout"]');
await shot('7-change');
await page.click('.sheet [data-action="pl-change-workout"][data-workout="w-a"]');
p = await planner();
assert.equal(p.sessions[added.id].strength.custom.name, 'Legs & stability');

assert.deepEqual(errors, []);
console.log('strength-workouts: all checks passed');
await browser.close();
