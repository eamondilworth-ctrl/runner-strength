// Browser check of the planner at iPhone size, with the Intervals proxy
// served by the real Worker code against a fake Intervals calendar.
// Run: python3 -m http.server 8123 (in repo root), then node tests/e2e.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:8123/';
const PROXY = 'https://proxy.test';
const env = { INTERVALS_API_KEY: 'k-secret-123', APP_PASSCODE: 'passcode-for-tests-1', ALLOWED_ORIGINS: new URL(BASE).origin };

// Fake Intervals behind the Worker.
const events = new Map(); let next = 500; let failNext = false; const realFetch = globalThis.fetch;
const activities = []; // completed runs, as Intervals lists them
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); const method = init.method || 'GET'; const p = u.pathname.replace('/api/v1/athlete/0', '');
  const ok = (d) => new Response(JSON.stringify(d), { status: 200 });
  if (failNext) { failNext = false; return new Response('busy', { status: 503 }); }
  const body = init.body ? JSON.parse(init.body) : null;
  if (p === '' ) return ok({ id: 'i1', name: 'Test Athlete' });
  if (p === '/events/bulk') return ok(body.map((e) => { const f = [...events.values()].find((x) => x.external_id === e.external_id); if (f) return Object.assign(f, e); const ev = { ...e, id: next++ }; events.set(ev.id, ev); return ev; }));
  if (p === '/events' && method === 'GET') return ok([...events.values()]);
  const m = p.match(/^\/events\/(\d+)$/);
  if (m) { const e = events.get(Number(m[1])); if (!e) return new Response('', { status: 404 }); if (method === 'PUT') Object.assign(e, body); if (method === 'DELETE') events.delete(e.id); return ok(e); }
  if (p === '/activities' && method === 'GET') { const lo = u.searchParams.get('oldest'); const hi = u.searchParams.get('newest'); return ok(activities.filter((a) => { const d = String(a.start_date_local).slice(0, 10); return (!lo || d >= lo) && (!hi || d <= hi); })); }
  if (p === '/wellness' && method === 'GET') {
    // A week of steady nights, then a short night before today's run (dates keyed like Intervals: id = YYYY-MM-DD).
    const end = Date.parse(`${u.searchParams.get('newest')}T00:00:00Z`);
    return ok(Array.from({ length: 8 }, (_, i) => ({ id: new Date(end - (7 - i) * 86400000).toISOString().slice(0, 10), ...(i === 7 ? { sleepSecs: 21900, sleepScore: 71, hrv: 52, restingHR: 51, BodyBatteryMax: 58, BodyBatteryMin: 30 } : { sleepSecs: 25200 + i * 60, sleepScore: 80, hrv: 60 + (i % 3), restingHR: 47 + (i % 2), BodyBatteryMax: 80 }) })));
  }
  if (/^\/api\/v1\/activity\/[^/]+\/intervals$/.test(p)) return ok({ icu_intervals: [1, 2, 3].map((k) => ({ type: 'WORK', distance: 1000, moving_time: 300 - k * 5, average_heartrate: 140 + k })) });
  if (/^\/api\/v1\/activity\/[^/]+\/streams\.json$/.test(p)) {
    const n = 1980; const idx = Array.from({ length: n }, (_, i) => i);
    const ang = (i) => (i / n) * 2 * Math.PI;
    return ok([
      { type: 'latlng', data: idx.map((i) => -33.89 + 0.008 * Math.sin(ang(i)) + 0.002 * Math.sin(3 * ang(i))), data2: idx.map((i) => 151.27 + 0.012 * (1 - Math.cos(ang(i)))) },
      { type: 'distance', data: idx.map((i) => i * 3.24) }, { type: 'time', data: idx },
      { type: 'heartrate', data: idx.map((i) => Math.round(128 + 30 * (i / n) + 6 * Math.sin(i / 90))) },
      { type: 'velocity_smooth', data: idx.map((i) => 3.24 + 0.35 * Math.sin(i / 140)) },
      { type: 'altitude', data: idx.map((i) => 22 + 14 * Math.sin(ang(i) * 2) + 6 * Math.sin(ang(i) * 5)) },
      { type: 'cadence', data: idx.map((i) => 84 + 2 * Math.sin(i / 140)) },
      { type: 'watts', data: idx.map((i) => Math.round(255 + 25 * Math.sin(i / 140))) },
    ]);
  }
  if (/^\/api\/v1\/activity\/i777$/.test(p)) return ok({ id: 'i777', icu_hr_zones: [128, 142, 152, 163, 172, 180, 190], icu_hr_zone_times: [140, 610, 820, 360, 50, 0, 0] });
  if (p === '/events/bulk-delete') { for (const { external_id } of body) for (const [id, e] of events) if (e.external_id === external_id) events.delete(id); return ok({}); }
  return realFetch(url, init);
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Australia/Sydney', colorScheme: process.env.SCHEME || 'light' });
const page = await ctx.newPage();
// Runs and Strength share the Workouts tab, with a switch at the top.
const openWorkouts = async (sub) => {
  await page.click('nav.tabs [data-view="workouts"]');
  await page.click(`.workouts-switch [data-view="${sub}"]`);
  await page.waitForSelector(sub === 'strength' ? '.sw-list' : '.tile');
};
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// Street map tiles can't be fetched in tests: serve a plain stand-in tile.
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#eef0ea"/><path d="M0 70H256M0 190H256M60 0V256M180 0V256" stroke="#fff" stroke-width="10"/><rect x="80" y="90" width="80" height="80" fill="#d8ead2"/></svg>';
await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: TILE }));
await page.route(`${PROXY}/**`, async (route) => {
  const req = route.request();
  const res = await worker.fetch(new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.method() === 'POST' ? req.postData() : undefined }), env);
  route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
});

const sheet = (sel) => page.locator(`.sheet ${sel}`);
await page.goto(BASE);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForSelector('.strip-day');

// 1. No usual week: Suggest asks for this week's time per day
const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date()));
const day = page.locator('.week-page');
const pick = async (d) => { if (!(await page.locator(`.strip-day[data-date="${d}"]`).count())) await page.click('[data-action="pl-week"][data-delta="7"]'); await page.click(`.strip-day[data-date="${d}"]`); };
await pick(today);
assert.equal(await day.locator('.avail-chip').count(), 0, 'no per-day time chip');
await page.click('[data-action="pl-week-menu"]');
assert.equal(await page.locator('.menu-item', { hasText: 'Availability' }).count(), 0);
await page.click('[data-action="pl-suggest-open"]');
await sheet(`[data-wt-date="${today}"]`).selectOption('30');
await sheet('[data-sg="runs"]').selectOption('1');
await sheet('[data-sg="strength"]').selectOption('0');
await sheet('[data-action="pl-times-go"]').click();
assert.match(await page.locator('.time-summary').innerText(), /30 min/);
assert.ok(await page.locator('.proposal').count() >= 1, 'suggestion shown straight away');
await page.click('[data-action="pl-tab"][data-view="week"]');
await pick(today);

// 2. Add the Garmin test run and a strength session; refresh persists both
await page.click('.add-circle');
await sheet('[data-kind="custom"]').click();
await page.selectOption('[data-builder="template"]', 'garmin-test');
assert.match(await page.locator('.preview-totals').innerText(), /10 min/);
await page.click('[data-action="pl-builder-save"]');
await page.click('.add-circle');
await sheet('[data-workout="w-a"]').click();
await page.reload(); await page.waitForSelector('.strip-day');
await pick(today);
assert.equal(await day.locator('.workout-card').count(), 2);

// 3. Connect the proxy and send one workout
await page.click('[data-view="intervals"]');
await page.click('details.advanced summary');
await page.fill('[data-int="endpoint"]', PROXY);
await page.fill('[data-int="passcode"]', env.APP_PASSCODE);
await page.click('[data-action="pl-test-conn"]');
await page.waitForSelector('.conn.ok >> text=Connected');
assert.match(await page.locator('.conn').innerText(), /Proxy code is up to date/);
const stored = await page.evaluate(() => JSON.stringify(localStorage));
assert.ok(!stored.includes(env.INTERVALS_API_KEY), 'API key is never in browser storage');
await page.click('[data-view="week"]');
await pick(today);
await day.locator('.workout-card.kind-custom .wc-main').click();
await sheet('[data-action="pl-send-one"]').click();
await page.waitForSelector('.workout-card.kind-custom .sync-sent');
assert.match(await page.locator('.sheet').innerText(), /Sent to Intervals[\s\S]*confirm before the run/);
await sheet('.sheet-close').click();
assert.equal(events.size, 1);
const [ev] = [...events.values()];
assert.equal(ev.target, 'PACE'); assert.match(ev.description, /- Rest 1m intensity=rest/);
assert.equal(ev.start_date_local, `${today}T00:00:00`);

// 4. Move to tomorrow → Intervals is updated straight away; a failed update
// keeps the plan, and sending the week again fixes it without duplicates
await day.locator('.workout-card.kind-custom .wc-main').click();
await sheet('[data-action="pl-menu"]').click();
await sheet('[data-kind="move"]').click();
const tomorrow = await page.evaluate((d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }, today);
failNext = true;
await page.locator(`.sheet [data-action="pl-move-to"][data-date="${tomorrow}"]`).first().click();
await page.waitForFunction(() => /failed/.test(document.querySelector('.notice')?.innerText || ''));
await page.goto(BASE); await page.waitForSelector('.strip-day');
await pick(tomorrow);
const tmr = day;
await tmr.locator('.sync-failed').waitFor();
assert.equal(await tmr.locator('.workout-card.kind-custom').count(), 1);
await page.click('[data-action="pl-send-week"]');
await sheet('[data-action="pl-send-week-confirm"]').click();
await tmr.locator('.sync-sent').waitFor();
// click send again: nothing new created
assert.equal(events.size, 1);
assert.equal([...events.values()][0].start_date_local, `${tomorrow}T00:00:00`);

// 5. Duplicate → separate event; remove → only that one deleted
await tmr.locator('.workout-card.kind-custom .wc-main').click();
assert.equal(await sheet('[data-kind="duplicate"]').count(), 0); // hidden until ⋯ is opened
await sheet('[data-action="pl-menu"]').click();
await sheet('[data-kind="duplicate"]').click();
await page.locator(`.sheet [data-action="pl-duplicate-to"][data-date="${tomorrow}"]`).first().click();
const copy = tmr.locator('.workout-card.kind-custom').nth(1);
await copy.locator('.wc-main').click(); await sheet('[data-action="pl-send-one"]').click();
await tmr.locator('.workout-card.kind-custom .sync-sent').nth(1).waitFor();
await sheet('.sheet-close').click();
assert.equal(events.size, 2);
await tmr.locator('.workout-card.kind-custom .wc-main').nth(1).click();
await sheet('[data-action="pl-menu"]').click();
await sheet('[data-action="pl-remove"]').click();
await sheet('[data-action="pl-remove"]').click();
await page.waitForSelector('.notice >> text=Removed from your plan and from Intervals');
assert.equal(events.size, 1);

// 5b. Rename from the ⋯ menu (Enter saves) → the same Intervals event is renamed
await tmr.locator('.workout-card.kind-custom .wc-main').first().click();
await sheet('[data-action="pl-menu"]').click();
await sheet('[data-kind="rename"]').click();
await page.fill('[data-rename-input]', 'Harbour loop');
await page.press('[data-rename-input]', 'Enter');
await page.waitForFunction(() => /Harbour loop sent to Intervals/.test(document.querySelector('.notice')?.innerText || ''));
assert.match(await page.locator('.sheet h2, .sheet .sheet-title').first().innerText(), /Harbour loop/);
assert.equal(events.size, 1);
assert.equal([...events.values()][0].name, 'Harbour loop');
await sheet('.sheet-close').click();

// 6. Strength from the calendar uses the existing flow and logs completion
if (await page.locator('[data-action="pl-week"][data-delta="0"]').count()) await page.click('[data-action="pl-week"][data-delta="0"]');
await page.evaluate(() => {
  const key = 'runner-strength-progress-v1';
  const s = JSON.parse(localStorage.getItem(key) || '{}');
  const ids = ['split-squat', 'glute-bridge', 'straight-calf', 'side-leg-raise', 'pushup-a', 'dead-bug', 'front-plank'];
  const sid = Object.values(JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions).find((x) => x.type === 'strength').id;
  s.week = 1; s.completed = Object.fromEntries(ids.map((id) => [`1-C.${sid}-${id}`, id === 'front-plank' ? [true, true, false] : [true, true, true]]));
  localStorage.setItem(key, JSON.stringify(s));
});
await page.reload(); await page.waitForSelector('.strip-day');
await pick(today);
await day.locator('.workout-card.kind-strength .wc-main').click();
await sheet('[data-action="pl-start-strength"]').click();
await page.waitForSelector('.exercise-title >> text=Front plank');
// Front plank: hold length can be changed before the hold
assert.match(await page.locator('.hold-logger').innerText(), /Hold seconds/);
const holdBefore = Number(await page.locator('.hold-logger strong').innerText());
await page.click('[data-action="hold-adjust"][data-delta="5"]');
assert.equal(Number(await page.locator('.hold-logger strong').innerText()), holdBefore + 5);
assert.match(await page.locator('[data-action="start-hold"]').innerText(), new RegExp(`Start ${holdBefore + 5} sec`));
// Ticking the last set does not end the workout; Finish workout does
await page.click('[data-action="toggle-set"][data-set="2"]');
assert.equal(await page.locator('.completion-panel').count(), 0, 'last set tap does not finish');
await page.click('[data-action="finish-workout"]');
await page.waitForSelector('.completion-panel');
await page.click('.completion-panel [data-action="exit-session"]');
await pick(today);
await day.locator('.workout-card.kind-strength.completed').waitFor();
const log = await page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-progress-v1')).log);
assert.equal(log.length, 1); assert.match(log[0].session, /^C\./); assert.equal(log[0].name, 'Legs & stability');
// Tapping the finished session lists what was done
await day.locator('.workout-card.kind-strength.completed .wc-main').click();
assert.equal(await sheet('.str-done li').count(), 7);
assert.match(await sheet('.str-done').innerText(), /Split squat\s+3 sets/);
await sheet('.sheet-close').click();
// Strength tab still works
await openWorkouts('strength');
await page.waitForSelector('.sw-list');
assert.match(await page.locator('.history').innerText(), /Legs & stability/);

// 7. Quick create from Runs: pick distance, add and send in one tap
await openWorkouts('runs');
assert.equal(await page.locator('.tile small').count(), 0); // tiles show only the name
await page.click('.tile.kind-easy');
await sheet('[data-action="pl-quick-by"][data-by="distance"]').click();
await sheet('[data-quick="distance"]').selectOption('8');
await sheet('[data-action="pl-quick-step"][data-delta="0.5"]').click();
assert.equal(await sheet('[data-quick="distance"]').inputValue(), '8.5');
assert.match(await sheet('.quick-total').innerText(), /About \d+ min/);
const before = events.size;
await sheet('[data-action="pl-quick-add"]').click();
await page.waitForSelector('.week-page .workout-card.kind-easy .sync-sent');
assert.equal(events.size, before + 1);
assert.match([...events.values()].at(-1).description, /8\.\d+km/);

// 8. Long run with "No pace target": sent without any pace
await openWorkouts('runs');
await page.click('.tile.kind-long');
await sheet('[data-quick-nopace]').setChecked(true, { force: true });
assert.doesNotMatch(await sheet('.steps-preview').innerText(), /@/);
const before2 = events.size;
await sheet('[data-action="pl-quick-add"]').click();
await page.waitForSelector('.week-page .workout-card.kind-long .sync-sent');
assert.equal(events.size, before2 + 1);
const longEvent = [...events.values()].at(-1);
assert.doesNotMatch(longEvent.description, /Pace/);
assert.notEqual(longEvent.target, 'PACE');

// 9. Paste a plan from ChatGPT: check, preview with a flagged row, add and send
await page.click('[data-view="week"]');
await page.click('[data-action="pl-week-menu"]');
await page.click('[data-action="pl-import-open"]');
assert.match(await sheet('.imp-prompt pre').textContent(), /give me the workout\(s\) you just suggested in the exact format below/);
assert.doesNotMatch(await sheet('.imp-prompt pre').textContent(), /Time I have each day/);
await sheet('[data-import-text]').fill(`Sure, here's your week:
\`\`\`json
{ "runs": [
  { "day": "Tue", "name": "Easy run", "kind": "easy", "steps": [{ "type": "run", "duration": "40m" }] },
  { "day": "Thu", "name": "Intervals 5 x 3 min", "kind": "intervals", "steps": [
    { "type": "warmup", "duration": "12m" },
    { "type": "repeat", "reps": 5, "steps": [{ "type": "run", "duration": "3m", "pace": "5:15-5:00" }, { "type": "rest", "duration": "2m" }] },
    { "type": "cooldown", "duration": "10m" } ] },
  { "week": 2, "day": "Sat", "strength": "B" },
  { "day": "Sun", "name": "Broken", "steps": [{ "type": "sprint" }] },
] }
\`\`\`
Good luck!`);
await sheet('[data-action="pl-import-check"]').click();
assert.equal(await sheet('.imp-row').count(), 4);
assert.equal(await sheet('.imp-row.bad').count(), 1);
assert.equal(await sheet('.imp-week').count(), 2, 'a two-week plan shows a header per week');
assert.equal((await sheet('[data-action="pl-import-add"]').innerText()).trim(), 'Add 3 to calendar');
await sheet('[data-action="pl-import-toggle"]').first().click();
assert.equal((await sheet('[data-action="pl-import-add"]').innerText()).trim(), 'Add 2 to calendar');
await sheet('[data-action="pl-import-toggle"]').first().click();
const before3 = events.size;
await sheet('[data-action="pl-import-add"]').click();
await page.waitForFunction((n) => document.querySelectorAll('.workout-card .sync-sent').length >= 1 && !document.querySelector('.sheet'), before3);
await page.waitForFunction(() => /2 runs sent to Intervals/.test(document.body.innerText));
assert.equal(events.size, before3 + 2);
assert.ok([...events.values()].some((e) => /5x/.test(e.description) && /5:15-5:00\/km Pace/.test(e.description)));

// 9b. Paste a changed plan over the same weeks: replace what's planned (Intervals too)
await page.click('[data-view="week"]');
await page.click('[data-action="pl-week-menu"]');
await page.click('[data-action="pl-import-open"]');
const longNotes = ['Goal: hold threshold without straining.', 'Hold it smooth. '.repeat(200).trim(), 'Last paragraph: easy cool down.'].join('\n\n');
await sheet('[data-import-text]').fill(JSON.stringify({ runs: [{ day: 'Wed', name: 'Tempo 20 min', kind: 'tempo', notes: longNotes, steps: [{ type: 'run', duration: '20m', pace: '5:00-4:50' }] }] }));
await sheet('[data-action="pl-import-check"]').click();
assert.equal(await sheet('[data-import-replace]').isChecked(), true, 'replace is on by default when weeks overlap');
assert.match(await sheet('.imp-replace').innerText(), /removes 2 planned workouts, from Intervals too/);
assert.equal((await sheet('[data-action="pl-import-add"]').innerText()).trim(), 'Replace 2 with 1');
await sheet('.imp-replace i').click();
assert.equal((await sheet('[data-action="pl-import-add"]').innerText()).trim(), 'Add 1 to calendar');
await sheet('.imp-replace i').click();
const before9b = events.size;
await sheet('[data-action="pl-import-add"]').click();
await page.waitForFunction(() => /1 session added, 2 replaced\. 1 run sent to Intervals/.test(document.body.innerText));
assert.equal(events.size, before9b - 1, 'two old runs removed, one new run sent');
assert.ok([...events.values()].some((e) => e.name === 'Tempo 20 min'));
assert.ok(![...events.values()].some((e) => /5:15-5:00\/km Pace/.test(e.description)), 'old intervals run gone from Intervals');
const tempoEvent = [...events.values()].find((e) => e.name === 'Tempo 20 min');
assert.match(tempoEvent.description, /full notes in Run Studio\)/, 'Intervals gets a shorter copy');
assert.ok(tempoEvent.description.length < 1300);
await page.locator('.workout-card', { hasText: 'Tempo 20 min' }).locator('.wc-main').click();
assert.equal(await sheet('.run-goal.folded').count(), 1, 'long notes start folded');
assert.equal((await sheet('.notes-toggle').innerText()).trim(), 'Read more');
await sheet('.notes-toggle').click();
assert.equal(await sheet('.run-goal.folded').count(), 0);
assert.equal((await sheet('.notes-text').textContent()), longNotes, 'full notes shown with paragraph breaks');
assert.equal((await sheet('.notes-toggle').innerText()).trim(), 'Read less');
await page.keyboard.press('Escape');

// 10. Bottom tabs and Overview; press-and-hold drag moves a run and updates Intervals
assert.equal(await page.locator('nav.tabs .tab').count(), 4);
assert.equal(await page.locator('nav.tabs').evaluate((n) => getComputedStyle(n).position), 'fixed');
await page.click('nav.tabs [data-view="plan"]');
await page.waitForSelector('.overview-page');
assert.equal(await page.locator('.ov-week').count(), 6);
await page.click('[data-action="pl-more-weeks"]');
assert.equal(await page.locator('.ov-week').count(), 10);
assert.match(await page.locator('.ov-week .glance-chip.kind-long small').first().innerText(), /\d+ (h|min).* · ~?\d+(\.\d)? km/);
const longChip = page.locator('.ov-week .glance-chip.kind-long').first();
const longId = await longChip.getAttribute('data-drag-id');
const longDate = await page.evaluate((id) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].date, longId);
const dropDate = await page.evaluate((d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }, longDate);
await longChip.scrollIntoViewIfNeeded();
const from = await longChip.boundingBox();
const to = await page.locator(`.ov-week li[data-drop-date="${dropDate}"]`).boundingBox();
const cdp = await ctx.newCDPSession(page);
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const fx = from.x + from.width / 2; const fy = from.y + from.height / 2;
const tx = to.x + to.width - 30; const ty = to.y + to.height / 2;
const before4 = events.size;
await touch('touchStart', fx, fy);
await page.waitForTimeout(500);
for (let i = 1; i <= 6; i++) await touch('touchMove', fx + ((tx - fx) * i) / 6, fy + ((ty - fy) * i) / 6);
assert.equal(await page.locator('.drag-ghost').count(), 1);
await touch('touchEnd', tx, ty);
assert.equal(await page.locator('.sheet').count(), 0, 'a drag does not open the session');
await page.waitForFunction(([id, d]) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[id].date === d, [longId, dropDate]);
await page.waitForFunction(() => /sent to Intervals|Intervals updated/.test(document.querySelector('.notice')?.innerText || ''));
assert.equal(events.size, before4, 'the same Intervals workout is updated, not duplicated');
assert.ok([...events.values()].some((e) => e.start_date_local === `${dropDate}T00:00:00` && !/Pace/.test(e.description)));
// a quick swipe still scrolls instead of dragging
await touch('touchStart', fx, fy); await touch('touchMove', fx, fy - 60); await touch('touchEnd', fx, fy - 60);
assert.equal(await page.locator('.drag-ghost').count(), 0);
// tapping a day opens it on Home
await page.locator(`.ov-week li[data-drop-date="${dropDate}"] .glance-day`).click();
await page.waitForSelector('.week-page .workout-card.kind-long');

// 11. Tap a step in the workout pop-up: small editor, save updates Intervals in place
await page.click('nav.tabs [data-view="plan"]');
await page.locator('.ov-week .glance-chip.kind-easy').first().click();
const runStep = sheet('.steps-preview.editable .step-tap').filter({ has: page.locator('.chip.step-run') }).first();
await runStep.click();
await page.waitForSelector('.sheet.step-sheet');
assert.equal(await sheet('[data-se="km"]').count(), 1, 'distance step edits distance');
assert.equal(await sheet('[data-se="min"]').count(), 0);
await sheet('[data-se="km"]').selectOption('6');
await sheet('[data-se="slow"]').selectOption('6:40');
await sheet('[data-se="fast"]').selectOption('6:20');
const before5 = events.size;
await sheet('[data-action="pl-se-save"]').click();
await page.waitForSelector('.sheet:not(.step-sheet) .steps-preview');
assert.match(await sheet('.steps-preview').innerText(), /6 km @ 6:40–6:20/);
await page.waitForFunction(() => /sent to Intervals|Intervals updated/.test(document.querySelector('.notice')?.innerText || ''));
assert.equal(events.size, before5);
assert.ok([...events.values()].some((e) => /6km 6:40-6:20\/km Pace/.test(e.description)));
await sheet('[data-action="pl-close-sheet"]').first().click();

// 12. Closing a nested pop-up goes back to the one underneath
await page.click('nav.tabs [data-view="plan"]');
await page.locator('.ov-week .glance-chip.kind-easy').first().click();
await sheet('.step-tap').first().click();
await page.waitForSelector('.sheet.step-sheet');
await sheet('.sheet-close').click();
await page.waitForSelector('.sheet .steps-preview.editable'); // back on the workout
await sheet('[data-action="pl-menu"]').click();
await sheet('[data-kind="move"]').click();
await page.waitForSelector('.sheet [data-action="pl-move-to"]');
await page.locator('.sheet-backdrop').click({ position: { x: 20, y: 20 } });
await page.waitForSelector('.sheet .steps-preview.editable');
assert.equal(await sheet('.sheet-menu').count(), 0, 'menu closed when coming back');
await sheet('[data-action="pl-menu"]').click();
await sheet('.sheet-close').click(); // closes just the ⋯ menu
assert.equal(await sheet('.sheet-menu').count(), 0);
assert.equal(await page.locator('.sheet').count(), 1);
await sheet('[data-action="pl-menu"]').click();
await sheet('[data-action="pl-edit-run"]').click();
await page.waitForSelector('.builder');
await page.locator('[data-action="pl-builder-cancel"]').first().click();
await page.waitForSelector('.sheet .steps-preview.editable'); // full editor → back to the workout
assert.equal(await page.locator('.overview-page').count(), 1);
await sheet('.sheet-close').click();
assert.equal(await page.locator('.sheet').count(), 0);
// Add → run tile → close returns to Add
await page.click('nav.tabs [data-view="week"]');
await page.click('[data-action="pl-add"]');
await sheet('.tile.kind-tempo').click();
await page.waitForSelector('.sheet [data-action="pl-quick-add"]');
await sheet('.sheet-close').click();
await page.waitForSelector('.sheet .import-entry');
await sheet('.sheet-close').click();
assert.equal(await page.locator('.sheet').count(), 0);

// 13. Swipe a pill left on Overview → Delete, with Undo before Intervals is touched
await page.click('nav.tabs [data-view="plan"]');
const swipeChip = async () => {
  const chip = page.locator('.ov-week .glance-chip.kind-easy').first();
  await chip.scrollIntoViewIfNeeded();
  const bx = await chip.boundingBox();
  const sx = bx.x + bx.width - 10; const sy = bx.y + bx.height / 2;
  await touch('touchStart', sx, sy);
  for (let i = 1; i <= 5; i++) await touch('touchMove', sx - i * 18, sy + 1);
  await touch('touchEnd', sx - 90, sy + 1);
  return chip.getAttribute('data-drag-id');
};
const delId = await swipeChip();
await page.waitForSelector('.chip-del');
assert.equal(await page.locator('.drag-ghost').count(), 0, 'swipe is not a drag');
assert.equal(await page.locator('.sheet').count(), 0, 'swipe does not open the session');
const before6 = events.size;
await page.click('.chip-del');
await page.waitForSelector('.undo-toast');
assert.equal(await page.locator(`[data-drag-id="${delId}"]`).count(), 0);
await page.click('[data-action="pl-undo-delete"]');
await page.waitForSelector(`[data-drag-id="${delId}"]`);
await page.waitForTimeout(5500);
assert.equal(events.size, before6, 'undo: Intervals untouched');
await swipeChip();
await page.click('.chip-del');
await page.waitForFunction(() => /removed from Intervals/.test(document.querySelector('.notice')?.innerText || ''), null, { timeout: 9000 });
assert.equal(events.size, before6 - 1, 'delete: only that event removed from Intervals');

// 14. "No pace target" in the step editor (easy, recovery, long only)
await page.click('nav.tabs [data-view="plan"]');
await page.locator('.ov-week .glance-chip.kind-long').first().click();
assert.match(await sheet('.no-pace-note').innerText(), /No pace target/);
assert.doesNotMatch(await sheet('.steps-preview').innerText(), /@/);
await sheet('.step-tap').filter({ has: page.locator('.chip.step-run') }).first().click();
await page.waitForSelector('.sheet.step-sheet');
assert.equal(await sheet('[data-se-nopace]').isChecked(), true);
assert.equal(await sheet('.se-pace.off').count(), 1, 'pace wheels faded out');
assert.equal(await sheet('[data-se="slow"]').isDisabled(), true);
await sheet('[data-se-nopace]').setChecked(false, { force: true });
await page.waitForFunction(() => !document.querySelector('.se-pace.off'));
assert.equal(await sheet('[data-se="slow"]').isDisabled(), false);
await sheet('[data-action="pl-se-save"]').click();
await page.waitForSelector('.sheet:not(.step-sheet) .steps-preview');
assert.match(await sheet('.steps-preview').innerText(), /@ \d:\d\d–\d:\d\d/);
await page.waitForFunction(() => /sent to Intervals|Intervals updated/.test(document.querySelector('.notice')?.innerText || ''));
const longEv = () => [...events.values()].filter((e) => /Long run/.test(e.name || '') || /Long run/.test(e.description || ''));
assert.ok(longEv().some((e) => /Pace/.test(e.description)), 'pace back on in Intervals');
await sheet('.step-tap').filter({ has: page.locator('.chip.step-run') }).first().click();
await sheet('[data-se-nopace]').setChecked(true, { force: true });
await page.waitForSelector('.se-pace.off');
await sheet('[data-action="pl-se-save"]').click();
await page.waitForSelector('.sheet .no-pace-note');
await page.waitForFunction(() => /sent to Intervals|Intervals updated/.test(document.querySelector('.notice')?.innerText || ''));
assert.ok(longEv().every((e) => !/Pace/.test(e.description)), 'no pace sent to Intervals');
// intervals runs don't get the switch
await sheet('.sheet-close').click();
await openWorkouts('runs'); await page.click('.tile.kind-intervals');
await sheet('[data-action="pl-quick-add"]').click();
await page.waitForSelector('.week-page .workout-card.kind-intervals');
await page.locator('.week-page .workout-card.kind-intervals .wc-main').first().click();
await sheet('.step-tap').nth(1).click();
assert.equal(await sheet('[data-se-nopace]').count(), 0, 'no switch on the repeats');
await sheet('.sheet-close').click();
// warm-up on an intervals run: its own switch, faded while on; off adds an easy pace
await sheet('.step-tap').first().click();
assert.equal(await sheet('[data-se-nopace]').isChecked(), true);
assert.equal(await sheet('.se-pace.off').count(), 1);
await sheet('[data-se-nopace]').setChecked(false, { force: true });
await page.waitForFunction(() => !document.querySelector('.se-pace.off'));
await sheet('[data-action="pl-se-save"]').click();
await page.waitForSelector('.sheet:not(.step-sheet) .steps-preview');
assert.match((await sheet('.steps-preview li').first().innerText()), /@ \d:\d\d/);
await page.waitForFunction(() => /sent to Intervals|Intervals updated/.test(document.querySelector('.notice')?.innerText || ''));
assert.ok([...events.values()].some((e) => /Pace intensity=warmup/.test(e.description)), 'warm-up pace sent');
await sheet('.sheet-close').click();

// 15. Swipe the week strip on Home to change weeks; a tap still selects a day
await page.click('nav.tabs [data-view="week"]');
if (await page.locator('[data-action="pl-week"][data-delta="0"]').count()) await page.click('[data-action="pl-week"][data-delta="0"]');
const weekLabel = () => page.locator('.week-nav-label').innerText();
const thisWeek = await weekLabel();
const sb = await page.locator('.week-head .strip').boundingBox();
const swipe = async (from, to) => { const y = sb.y + sb.height / 2; await touch('touchStart', from, y); for (let i = 1; i <= 5; i++) await touch('touchMove', from + ((to - from) * i) / 5, y + 2); await touch('touchEnd', to, y + 2); };
await swipe(sb.x + sb.width - 30, sb.x + 30);
await page.waitForFunction((l) => document.querySelector('.week-nav-label').innerText !== l, thisWeek);
assert.match(await weekLabel(), /Back to this week/);
const nextWeek = await weekLabel();
await swipe(sb.x + 30, sb.x + sb.width - 30);
await page.waitForFunction((l) => document.querySelector('.week-nav-label').innerText !== l, nextWeek);
assert.equal(await weekLabel(), thisWeek);
await swipe(sb.x + 30, sb.x + 50); // too short: no change
assert.equal(await weekLabel(), thisWeek);

// Home order: week strip, then the day, then the overview card with a Week / Month switch
await page.click('nav.tabs [data-view="week"]');
assert.ok(await page.evaluate(() => {
  const y = (sel) => document.querySelector(sel).getBoundingClientRect().top;
  return y('.week-head') < y('.day-heading') && y('.day-heading') < y('.home-overview .overview');
}), 'This week, then today, then overview');
assert.match(await page.locator('.home-overview').innerText(), /Week[\s\S]*Month[\s\S]*km[\s\S]*Runs[\s\S]*Strength[\s\S]*Time/);
await page.click('[data-action="pl-tot-mode"][data-mode="month"]');
assert.equal(await page.locator('[data-action="pl-tot-mode"][data-mode="month"]').getAttribute('aria-selected'), 'true', 'Month switch shows the month');
await page.click('[data-action="pl-tot-mode"][data-mode="week"]');

// 16. Completed runs come in from Intervals, tick off the plan and show the watch numbers
const todayStr = await page.evaluate(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' }));
activities.push({ id: 'i777', type: 'Run', name: 'Morning Run', start_date_local: `${todayStr}T06:05:00`, distance: 6420, moving_time: 1980, elapsed_time: 2010, average_heartrate: 148.6, max_heartrate: 171, total_elevation_gain: 38, average_cadence: 84, device_name: 'Garmin Forerunner 265', icu_training_load: 52, icu_ctl: 38.2, icu_atl: 47.9 });
const oldDay = new Date(Date.parse(`${todayStr}T00:00:00Z`) - 20 * 86400000).toISOString().slice(0, 10);
activities.push({ id: 'i700', type: 'Run', name: 'Older Run', start_date_local: `${oldDay}T06:00:00`, distance: 8000, moving_time: 2600, icu_training_load: 60 });
// Over 6 weeks back, so Intervals has enough history for fitness and form to show.
activities.push({ id: 'i600', type: 'Run', name: 'Old Run', start_date_local: `${new Date(Date.parse(`${todayStr}T00:00:00Z`) - 50 * 86400000).toISOString().slice(0, 10)}T06:00:00`, distance: 5000, moving_time: 1600, icu_training_load: 40 });
// Older runs (backfilled into Intervals from Garmin): only the one-off history backfill reaches these.
for (const [k, back] of [[1, 120], [2, 125], [3, 300], [4, 360], [5, 400]]) activities.push({ id: `h${k}`, type: 'Run', name: `Backfilled Run ${k}`, start_date_local: `${new Date(Date.parse(`${todayStr}T00:00:00Z`) - back * 86400000).toISOString().slice(0, 10)}T07:00:00`, distance: 10000 + k * 1000, moving_time: 3300 + k * 300, average_heartrate: 145, icu_training_load: 70 });
activities.push({ id: 'i779', type: 'WeightTraining', name: 'Strength', start_date_local: `${todayStr}T07:30:00`, moving_time: 1920, average_heartrate: 112.4, max_heartrate: 139, calories: 210 });
activities.push({ id: 'i778', type: 'Ride', name: 'Evening Ride', start_date_local: `${todayStr}T17:00:00`, distance: 24310, moving_time: 3540, average_heartrate: 131.2, max_heartrate: 158, average_watts: 168, total_elevation_gain: 212, calories: 640, device_name: 'Garmin Forerunner 265' });
activities.push({ id: 'i780', type: 'VirtualRide', name: 'Zwift Ride', start_date_local: `${new Date(Date.parse(`${todayStr}T00:00:00Z`) - 3 * 86400000).toISOString().slice(0, 10)}T18:00:00`, distance: 18000, moving_time: 2700, average_heartrate: 138, average_watts: 182 });
// As on the first open after the update: no run history on this device yet.
await page.evaluate(() => localStorage.removeItem('rs.runHistory.v1'));
await page.click('.cog-button[data-view="intervals"]');
await page.click('[data-action="pl-pull-runs"]');
await page.waitForFunction(() => /Pulled in 1 run/.test(document.querySelector('.notice')?.innerText || ''));
await page.click('nav.tabs [data-view="week"]');
if (await page.locator('[data-action="pl-week"][data-delta="0"]').count()) await page.click('[data-action="pl-week"][data-delta="0"]');
await page.click(`.strip-day[data-date="${todayStr}"]`);
// The watch strength workout shows on the app's finished strength session
assert.match(await page.locator('.workout-card.kind-strength.completed').first().innerText(), /7\/7 exercises[\s\S]*✓ 32 min · avg 112 bpm · 210 kcal/);
await page.locator('.workout-card.kind-strength.completed .wc-main').click();
assert.match(await sheet('.result-box').innerText(), /32 min · avg 112 bpm · max 139 · 210 kcal/);
await sheet('.sheet-close').click();
const doneCard = page.locator('.workout-card', { hasText: '6.42 km · 33 min' });
// Bike rides are tracked on the day they happened, with no plan and no grading
const rideCard = page.locator('.workout-card.kind-ride');
assert.equal(await rideCard.count(), 1);
assert.match(await rideCard.innerText(), /Evening Ride\s+17:00 · 59 min · 24\.31 km\s+✓ 24\.7 km\/h · 131 bpm · 168 W/);
assert.match(await page.locator('.tot-ride').innerText(), /[12] rides? · \d/);
if (process.env.RIDE_HOME_SHOT) await page.screenshot({ path: process.env.RIDE_HOME_SHOT });
await rideCard.locator('.wc-main').click();
await page.waitForSelector('.sheet .ride-box');
assert.match(await sheet('.act-grid').innerText(), /24\.31 km[\s\S]*59:00[\s\S]*24\.7 km\/h[\s\S]*131 bpm[\s\S]*158 bpm[\s\S]*168 W[\s\S]*212 m[\s\S]*640 kcal/);
await page.waitForSelector('.sheet .run-map.leaflet-container');
if (process.env.RIDE_SHEET_SHOT) await page.screenshot({ path: process.env.RIDE_SHEET_SHOT });
await page.keyboard.press('Escape');
await page.click('nav.tabs [data-view="workouts"]');
await page.click('.workouts-switch [data-view="rides"]');
await page.waitForFunction(() => document.querySelectorAll('.ride-row').length >= 2 && !/Bringing in/.test(document.body.innerText));
assert.match(await page.locator('.hist-total').innerText(), /2 rides · 42\.3 km/);
if (process.env.RIDES_SHOT) await page.screenshot({ path: process.env.RIDES_SHOT });
await page.click('nav.tabs [data-view="overview"]');
await page.click('[data-action="pl-stat-tab"][data-tab="summary"]');
assert.match(await page.locator('.stat-table:not(.sw-table)').innerText(), /CYCLING[\s\S]*Distance[\s\S]*Rides/i);
if (process.env.RIDE_SUMMARY_SHOT) await page.screenshot({ path: process.env.RIDE_SUMMARY_SHOT, fullPage: true });
if (process.env.RIDE_PLAN_SHOT) { await page.click('nav.tabs [data-view="plan"]'); await page.waitForTimeout(200); await page.screenshot({ path: process.env.RIDE_PLAN_SHOT }); }
await page.click('nav.tabs [data-view="week"]');
await doneCard.locator('.wc-main').click();
await page.waitForSelector('.sheet .act-box');
assert.match(await sheet('.act-head').innerText(), /Garmin Forerunner 265 · 6:05/);
assert.match(await sheet('.act-grid').innerText(), /6\.42 km[\s\S]*33:00[\s\S]*5:08 \/km[\s\S]*149 bpm[\s\S]*171 bpm[\s\S]*168 spm/);
// Overview (stats + street map) is the first tab; Splits and Charts sit beside it
assert.match(await sheet('.act-tabs').innerText(), /Overview\s+Splits\s+Charts/);
const sheetH = async () => Math.round((await page.locator('.sheet').boundingBox()).height);
const fullH = await sheetH();
assert.ok(fullH > (page.viewportSize().height * 0.9), 'completed run opens full screen');
assert.match(await sheet('.act-grid').innerText(), /6\.42 km/);
await page.waitForSelector('.sheet .run-map.leaflet-container path.leaflet-interactive');
assert.match(await sheet('.leaflet-control-attribution').innerText(), /OpenStreetMap/);
assert.equal(await page.locator('.sheet .act-laps').count(), 0);
// Last night's sleep, HRV and resting HR, with the 7-day average as plain numbers
assert.match((await sheet('.well-strip').innerText()).replace(/\s+/g, ' '), /Sleep · score 71 6 h 5 min 7d avg 7 h( \d+ min)? HRV 52 ms 7d avg 61 Resting HR 51 bpm 7d avg 4\d/);
await page.keyboard.press('Escape');
assert.match(await page.locator('.night-card').innerText(), /Last night[\s\S]*Sleep\s+6\s?h 5\s?min\s+Score 71[\s\S]*HRV\s+52\s*ms[\s\S]*RHR\s+51\s*bpm[\s\S]*Charged\s+58/);
// A past day keeps the card, with that day's night; a future day hides it
{
  const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(d);
  const yday = ymd(new Date(Date.parse(`${today}T12:00:00Z`) - 86400000));
  const tmrw = ymd(new Date(Date.parse(`${today}T12:00:00Z`) + 86400000));
  if (await page.locator(`.strip-day[data-date="${yday}"]`).count()) {
    await page.click(`.strip-day[data-date="${yday}"]`);
    assert.match(await page.locator('.night-card').innerText(), /Night before[\s\S]*Sleep/);
    if (process.env.PAST_SHOT) await page.screenshot({ path: process.env.PAST_SHOT });
  }
  if (await page.locator(`.strip-day[data-date="${tmrw}"]`).count()) {
    await page.click(`.strip-day[data-date="${tmrw}"]`);
    assert.equal(await page.locator('.night-card').count(), 0, 'no night card on a future day');
  }
  if (await page.locator(`.strip-day[data-date="${today}"]`).count()) await page.click(`.strip-day[data-date="${today}"]`);
  else await page.click('[data-action="pl-week"][data-delta="0"]');
  assert.match(await page.locator('.night-card').innerText(), /Last night/);
}
// Tapping a tile opens Recovery on that metric
await page.click('.night-tile.sleep');
await page.waitForSelector('.stat-card.rc.sleep');
await page.click('nav.tabs [data-view="week"]');
await page.click('.night-tile.rhr');
await page.waitForSelector('.stat-card.rc.rhr');
await page.click('nav.tabs [data-view="week"]');
if (process.env.HOME_SHOT) await page.screenshot({ path: process.env.HOME_SHOT });
if (process.env.CARD_SHOT) { await doneCard.evaluate((el) => el.scrollIntoView({ block: 'center' })); await page.waitForTimeout(150); await page.screenshot({ path: process.env.CARD_SHOT }); }
await doneCard.locator('.wc-main').click();
await page.waitForSelector('.sheet .act-box .well-strip');
if (process.env.ACT_SHOT0) { await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(300); await page.screenshot({ path: process.env.ACT_SHOT0 }); await page.setViewportSize({ width: 390, height: 664 }); }
await sheet('[data-action="pl-act-tab"][data-tab="splits"]').click();
await page.waitForSelector('.sheet .act-laps tbody tr:nth-child(3)');
assert.equal(await sheetH(), fullH, 'same height on Splits');
assert.match(await sheet('.act-laps tbody tr').first().innerText(), /1\s+4:55\s+1\.00\s+4:55\s+141/);
assert.equal(await page.locator('.sheet .run-map').count(), 0);
if (process.env.ACT_SHOT) await page.screenshot({ path: process.env.ACT_SHOT });
await sheet('[data-action="pl-act-tab"][data-tab="charts"]').click();
assert.ok(await page.locator('.sheet .trace-chart').count() >= 2, 'pace and heart rate charts');
assert.equal(await sheetH(), fullH, 'same height on Charts');
const paceSvg = page.locator('.sheet .trace-chart.pace svg');
await paceSvg.scrollIntoViewIfNeeded();
const pb = await paceSvg.boundingBox();
await paceSvg.dispatchEvent('pointerdown', { clientX: pb.x + pb.width * 0.6, clientY: pb.y + 20, bubbles: true });
assert.match(await sheet('.trace-readout').innerText(), /\d\.\d\d km · \d:\d\d \/km · (GAP \d:\d\d · )?\d+ bpm · \d+ m · \d+ spm · \d+ W/);
assert.match(await sheet('.trace-chart.hr').innerText(), /avg \d+/);
if (process.env.ACT_LONG) { await page.setViewportSize({ width: 390, height: 2300 }); await page.evaluate(() => document.querySelectorAll('.sheet, .sheet *').forEach((el) => { el.scrollTop = 0; })); await page.waitForTimeout(200); await page.screenshot({ path: process.env.ACT_LONG }); await page.setViewportSize({ width: 390, height: 664 }); }
const linkedKind = await page.evaluate(() => { const p = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /planner/i.test(k)) || '{}') || '{}'); const s = Object.values(p.sessions || {}).find((x) => x?.result?.activity?.id === 'i777'); return s?.unplanned ? 'unplanned' : s?.run?.kind; });
assert.equal(await page.locator('.sheet .trace-chart.drift').count(), ['easy', 'long', 'recovery', 'unplanned'].includes(linkedKind) ? 1 : 0, `HR drift only on steady runs (${linkedKind})`);
for (const cls of ['alt', 'cad', 'stride', 'power', 'zones']) assert.equal(await page.locator(`.sheet .trace-chart.${cls}`).count(), 1, cls);
assert.match(await sheet('.trace-chart.zones').innerText(), /Z3[\s\S]*14 min/);
if (process.env.ACT_SHOT2) {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => { document.querySelector('.sheet .sheet-body, .sheet')?.scrollTo?.(0, 0); document.querySelectorAll('.sheet *').forEach((el) => { if (el.scrollTop) el.scrollTop = 0; }); });
  await page.screenshot({ path: process.env.ACT_SHOT2 });
}
// Export run: opens the share sheet with a plain-text summary (stubbed here)
await page.evaluate(() => { window.__shared = null; navigator.share = async (d) => { window.__shared = d; }; });
await sheet('[data-action="pl-export-run"]').click();
await page.waitForFunction(() => window.__shared);
const exported = await page.evaluate(() => window.__shared.text);
for (const want of ['ACTUAL', '- Distance: 6.42 km', 'WATCH LAPS', 'PER KM', 'Power W', 'TIME IN HR ZONES', 'two short paragraphs']) assert.ok(exported.includes(want), `export has ${want}`);
assert.equal(exported.includes('HR DRIFT'), ['easy', 'long', 'recovery', 'unplanned'].includes(linkedKind), 'export drift matches the charts');
if (process.env.EXPORT_TEXT) (await import('node:fs')).writeFileSync(process.env.EXPORT_TEXT, exported);
// unlinking puts the plan back and keeps the run as an unplanned run; removing that forgets it for good
if (linkedKind !== 'unplanned') {
  await sheet('.sheet-more').click();
  await sheet('[data-action="pl-unlink"]').click();
  await page.waitForSelector('.sheet .link-chip');
}
await sheet('.sheet-more').click();
await sheet('[data-action="pl-remove"]').click();
await sheet('[data-action="pl-remove"]').click();
await page.waitForFunction(() => !document.querySelector('.sheet .act-box'));
assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).ignoredActivities.includes('i777')));

// 18. Swipe right marks a workout done, with Undo (Overview pill and Home card)
await page.click('nav.tabs [data-view="plan"]');
const plannedChip = page.locator('.ov-week .glance-chip.planned').first();
await plannedChip.scrollIntoViewIfNeeded();
const doneId = await plannedChip.getAttribute('data-drag-id');
const swipeRight = async (loc) => {
  const bx = await loc.boundingBox();
  const sx = bx.x + 12; const sy = bx.y + bx.height / 2;
  await touch('touchStart', sx, sy);
  for (let i = 1; i <= 5; i++) await touch('touchMove', sx + i * 18, sy + 1);
  await touch('touchEnd', sx + 90, sy + 1);
};
await swipeRight(plannedChip);
await page.waitForSelector('.done-toast');
const status = (id) => page.evaluate((i) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[i]?.status, id);
assert.equal(await status(doneId), 'completed');
assert.equal(await page.locator('.sheet').count(), 0, 'swipe does not open the session');
await page.click('[data-action="pl-undo-done"]');
assert.equal(await status(doneId), 'planned');
await page.click('nav.tabs [data-view="week"]');
await page.click(`.strip-day[data-date="${await page.evaluate((i) => JSON.parse(localStorage.getItem('runner-strength-planner-v1')).sessions[i].date, doneId)}"]`);
await swipeRight(page.locator(`.workout-card[data-drag-id="${doneId}"]`));
await page.waitForSelector('.done-toast');
assert.equal(await status(doneId), 'completed');
await page.click('[data-action="pl-undo-done"]');

// 17. Strength rest timer: full screen, +15 s, next exercise, skip
await openWorkouts('strength');
await page.locator('[data-action="sw-open"]').nth(1).click();
await page.click('[data-action="sw-start"]');
if (await page.locator('[data-action="begin-workout"]').count()) await page.locator('[data-action="begin-workout"]').first().click();
await page.click('[data-action="start-set"], [data-action="start-hold"]');
if (await page.locator('[data-action="finish-set"]').count()) {
  await page.click('[data-action="finish-set"]');
  await page.waitForSelector('.rest-overlay');
  const before = await page.locator('.rest-digits').innerText();
  await page.click('[data-action="rest-adjust"][data-delta="15"]');
  assert.notEqual(await page.locator('.rest-digits').innerText(), before);
  assert.match(await page.locator('.next-card').innerText(), /Up next[\s\S]*Set \d of \d/i);
  await page.click('[data-action="skip-rest"]');
  assert.equal(await page.locator('.rest-overlay').count(), 0);
  // When the rest runs out, the next set's screen shows by itself, ready for Start.
  await page.click('[data-action="start-set"], [data-action="start-hold"]');
  if (await page.locator('[data-action="finish-set"]').count()) {
    await page.click('[data-action="finish-set"]');
    await page.waitForSelector('.rest-overlay');
    for (let i = 0; i < 10 && await page.locator('[data-action="rest-adjust"][data-delta="-15"]').count(); i += 1) await page.click('[data-action="rest-adjust"][data-delta="-15"]');
    await page.waitForSelector('.rest-overlay', { state: 'detached', timeout: 5000 });
    assert.equal(await page.locator('[data-action="start-set"], [data-action="start-hold"]').count(), 1, 'next set screen with Start');
  }
}
await page.click('[data-action="exit-session"]');

// 19. Overview month calendar: dots per session, month arrows, tap a day opens it
await page.click('nav.tabs [data-view="plan"]');
assert.equal(await page.locator('.load-card').count(), 0, 'load card lives on Overview now');
assert.equal(await page.locator(`.glance-chip:has-text("Older Run")`).count(), 0, 'runs older than two weeks only count for load');
await page.click('[data-action="pl-ov-mode"][data-mode="month"]');
await page.waitForSelector('.month-cal');
assert.ok(await page.locator('.cal-day .dot').count() > 0, 'calendar shows session dots');
const calTitle = await page.locator('.cal-head h2').innerText();
await page.click('[data-action="pl-cal-month"][data-step="1"]');
assert.notEqual(await page.locator('.cal-head h2').innerText(), calTitle);
await page.click('[data-action="pl-cal-month"][data-step="-1"]');
assert.equal(await page.locator('.cal-head h2').innerText(), calTitle);
await page.locator('.cal-day.today').click();
await page.waitForSelector('.week-head');
await page.click('nav.tabs [data-view="plan"]');
await page.click('[data-action="pl-ov-mode"][data-mode="weeks"]');

// 20. Overview tab: summary table, running chart + load card, recovery trends, strength
await page.click('nav.tabs [data-view="overview"]');
await page.click('[data-action="pl-stat-tab"][data-tab="summary"]');
await page.waitForSelector('.stats-page .stat-table');
assert.match(await page.locator('.stat-table:not(.sw-table)').innerText(), /This week[\s\S]*Last week[\s\S]*4 weeks[\s\S]*Distance[\s\S]*km[\s\S]*Sessions/);
assert.match(await page.locator('.sw-table').innerText(), /Sleep\s+HRV\s+RHR\s+BB[\s\S]*Last night\s+6 h 5 min\s+52\s+51\s+58(\s|$)/);
assert.equal(await page.locator('.sw-table tbody tr').count(), 7);
await page.click('[data-action="pl-stat-tab"][data-tab="running"]');
assert.equal(await page.locator('.mini-chart.bars .hit').count(), 8);
assert.match(await page.locator('.stat-readout').innerText(), /This week · [\d.]+ km/);
await page.locator('.mini-chart.bars .hit').nth(6).click();
assert.match(await page.locator('.stat-readout').innerText(), /Week of/);
await page.click('[data-action="pl-stat-metric"][data-metric="load"]');
assert.match(await page.locator('.stat-readout').innerText(), /load/);
// Running load card: 7 days vs 4-week average, fitness / fatigue / form
assert.match(await page.locator('.load-card').innerText(), /Last 7 days\s+52[\s\S]*4-week avg\s+28[\s\S]*Fitness\s+38[\s\S]*Fatigue\s+48[\s\S]*Form\s+−10/);
await page.click('[data-action="pl-stat-tab"][data-tab="recovery"]');
await page.click('[data-action="pl-rec-key"][data-key="hrv"]');
assert.equal(await page.locator('.stat-card .mini-chart.trend').count(), 1);
assert.match(await page.locator('.stat-card.hrv .rc-day').innerText(), /Last night\s+52 ms/);
await page.locator('.stat-card.hrv .hit').nth(20).click();
assert.doesNotMatch(await page.locator('.stat-card.hrv .rc-day').innerText(), /Last night/);
await page.click('[data-action="pl-rec-days"][data-days="84"]');
assert.equal(await page.locator('.stat-card.hrv .hit').count(), 84);
assert.match(await page.locator('.stat-card.hrv .rc-day').innerText(), /Last night/, 'switching range goes back to last night');
// Last 7 days list under the chart, newest first; tapping a day marks it on the chart
assert.equal(await page.locator('.sw-list .sw-row').count(), 7);
assert.match(await page.locator('.sw-list .sw-row').first().innerText(), /Last night[\s\S]*52 ms/);
await page.locator('.sw-list .sw-row').nth(2).click();
assert.doesNotMatch(await page.locator('.stat-card.hrv .rc-day').innerText(), /Last night/);
assert.equal(await page.locator('.sw-list .sw-row.sel').count(), 1);
await page.click('[data-action="pl-rec-key"][data-key="sleep"]');
assert.match(await page.locator('.stat-card.sleep .rc-day').innerText(), /Last night\s+6 h 5 min/);
assert.match(await page.locator('.rc-sentence').innerText(), /usual range|two weeks/);
await page.click('[data-action="pl-stat-tab"][data-tab="strength"]');
assert.match(await page.locator('.stat-tiles').innerText(), /All sessions\s+\d+/);
// Workouts > Runs > History: the past year, grouped by month, older months folded
await openWorkouts('runs');
await page.click('[data-action="pl-runs-mode"][data-mode="history"]');
// Total covers the same 12 calendar months as Overview > Running > 12 mo (last December is listed but not counted).
await page.waitForFunction(() => /6 runs · [\d.]+ km in the last 12 months/.test(document.querySelector('.hist-total')?.innerText || ''));
assert.doesNotMatch(await page.locator('.hist-month').allInnerTexts().then((t) => t.join(' ')), /Backfilled Run 5/, 'over a year old is left out');
assert.ok(await page.locator('.hist-month').count() >= 4, 'grouped by month');
assert.equal(await page.locator('.hist-month.open').count() <= 2, true, 'older months start folded');
if (process.env.HIST_SHOT) await page.screenshot({ path: process.env.HIST_SHOT });
const lastMonth = page.locator('.hist-month').last();
await lastMonth.locator('.hist-mhead').click();
await lastMonth.locator('.hist-row').first().click();
await page.waitForSelector('.sheet .act-box');
assert.match(await sheet('.act-grid').innerText(), /14.00 km/);
await page.click('.sheet [data-action="pl-act-tab"][data-tab="splits"]');
await page.waitForSelector('.sheet .act-laps');
if (process.env.HIST_RUN_SHOT) await page.screenshot({ path: process.env.HIST_RUN_SHOT });
await page.keyboard.press('Escape');
// Morning Run was unlinked above, so it opens as a plain history run (no plan, no ⋯ menu)
await page.locator('.hist-row', { hasText: 'Morning Run' }).click();
await page.waitForSelector('.sheet .act-box');
assert.equal(await page.locator('.sheet .sheet-more').count(), 0);
await page.keyboard.press('Escape');
const histRuns = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('rs.runHistory.v1')).runs).length);
assert.equal(histRuns, 7);
// Overview > Running: 12 months from the same year of daily totals
await page.click('nav.tabs [data-view="overview"]');
await page.click('[data-action="pl-stat-tab"][data-tab="running"]');
await page.click('[data-action="pl-stat-metric"][data-chart="runSpan"][data-metric="months"]');
// The numbers under the chart follow the chosen measure (an earlier check left Load picked)
assert.match(await page.locator('.stat-tiles').innerText(), /12 months\s+\d+ load[\s\S]*Runs\s+6/);
await page.click('[data-action="pl-stat-metric"][data-chart="runs"][data-metric="sec"]');
assert.match(await page.locator('.stat-tiles').innerText(), /12 months\s+\d+ h \d+ min/);
await page.click('[data-action="pl-stat-metric"][data-chart="runs"][data-metric="km"]');
assert.match(await page.locator('.stat-tiles').innerText(), /12 months\s+\d+(\.\d)? km[\s\S]*Runs\s+6/); // calendar months: last December is outside
if (process.env.MONTHS_SHOT) await page.screenshot({ path: process.env.MONTHS_SHOT });
// Workouts tab remembers Runs / Strength
await openWorkouts('strength');
await page.click('nav.tabs [data-view="week"]');
await page.click('nav.tabs [data-view="workouts"]');
await page.waitForSelector('.sw-list');

// Checking for runs when nothing changed doesn't count as a change to back up
// (it used to upload the backup on every open and reload other devices).
await page.evaluate(() => { const k = 'runner-strength-sync-meta'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), dirty: false })); });
await page.click('nav.tabs [data-view="week"]');
await page.click('[data-action="pl-tab"][data-view="intervals"]');
await page.click('[data-action="pl-pull-runs"]');
await page.waitForSelector('[data-action="pl-pull-runs"]:not([disabled])');
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('runner-strength-sync-meta')).dirty), false, 'an unchanged check leaves the backup alone');
await page.click('nav.tabs [data-view="workouts"]');

if (process.env.STRENGTH_SHOT) { await page.screenshot({ path: process.env.STRENGTH_SHOT }); }
if (process.env.PLAN_SHOT) { await page.click('nav.tabs [data-view="plan"]'); await page.waitForTimeout(200); await page.screenshot({ path: process.env.PLAN_SHOT }); }
await page.click('[data-view="week"]');
await page.screenshot({ path: process.env.SHOT || '/tmp/planner-e2e.png' });
assert.deepEqual(errors, []);
// 9c. A strength session written by ChatGPT: custom exercises, demo where the app has one
await page.click('nav.tabs [data-view="week"]');
await page.click('[data-action="pl-week-menu"]');
await page.click('[data-action="pl-import-open"]');
await sheet('[data-import-text]').fill(JSON.stringify({ runs: [{ date: today, strength: { name: 'Hips and calves', notes: 'Goal: stronger hips.', exercises: [
  { name: 'Split squats', sets: 1, reps: '8', eachSide: true, rest: 0 },
  { name: 'Goblet squat', sets: 1, reps: 10, rest: 0, notes: 'Dumbbell at your chest.' },
  { name: 'Hip airplane', sets: 1, reps: 5 },
] } }] }));
await sheet('[data-action="pl-import-check"]').click();
assert.match(await sheet('.imp-row').first().innerText(), /Hips and calves[\s\S]*3 exercises: Split squats, Goblet squat, Hip airplane/);
await sheet('[data-action="pl-import-add"]').click();
await page.locator('.workout-card', { hasText: 'Hips and calves' }).locator('.wc-main').click();
assert.match(await sheet('.str-plan').innerText(), /Split squats\s+1 × 8 each side/);
await sheet('[data-action="pl-start-strength"]').click();
await page.click('[data-action="begin-workout"] >> nth=0');
assert.equal(await page.locator('.exercise-title').innerText(), 'Split squats');
assert.equal(await page.locator('#demo svg').count(), 1, 'known exercise keeps its animated demo');
await page.click('[data-action="start-set"]'); await page.click('[data-action="finish-set"]');
assert.equal(await page.locator('.exercise-title').innerText(), 'Goblet squat', 'no rest: straight to the next exercise');
assert.equal(await page.locator('.rest-overlay').count(), 0);
await page.click('[data-action="start-set"]');
assert.equal(await page.locator('#demo svg').count(), 1, 'library exercise gets its animated demo');
assert.match(await page.locator('.exercise-cue').innerText(), /Dumbbell at your chest/);
if (process.env.LIB_SHOT) { await page.waitForTimeout(900); await page.screenshot({ path: process.env.LIB_SHOT }); }
await page.click('[data-action="finish-set"]');
assert.equal(await page.locator('.exercise-title').innerText(), 'Hip airplane');
assert.equal(await page.locator('.no-demo').count(), 1, 'unknown exercise: no demo, still guided');
await page.click('[data-action="start-set"]'); await page.click('[data-action="finish-set"]');
await page.click('[data-action="finish-workout"]');
assert.equal(await page.locator('.completion-panel h2').innerText(), 'Hips and calves complete.');
await page.click('[data-action="exit-session"]');
assert.match(await page.locator('.workout-card.completed', { hasText: 'Hips and calves' }).innerText(), /3\/3 exercises/);

// 9d. Exercise library: browse by group, open one for its cues
await openWorkouts('strength');
await page.click('.lib-card');
assert.ok(await page.locator('.lib-tile').count() >= 40, 'whole library listed');
await page.click('.lib-chip.lg-calves');
assert.match(await page.locator('.lib-grid').innerText(), /Tibialis raise[\s\S]*Pogo hops/);
await page.click('.lib-tile[data-id="tibialis-raise"]');
assert.match(await page.locator('.lib-sheet').innerText(), /lift your toes[\s\S]*For runners/);
await page.click('.lib-sheet .sheet-close');
assert.equal(await page.locator('.lib-sheet').count(), 0);
await page.click('[data-action="close-library"]');
await page.waitForSelector('.sw-list');
assert.deepEqual(errors, []);

console.log('e2e: all checks passed');
await browser.close();
