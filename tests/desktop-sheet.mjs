// Run with the app served on :8123 (python3 -m http.server 8123). Checks the full-screen run pop-up
// fits the window at desktop and phone sizes, scrolls with the mouse wheel, and closes with Escape or the backdrop.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const b = await chromium.launch();
for (const [w, h] of [[1440, 900], [1280, 620], [390, 800]]) {
  const page = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, timezoneId: 'Australia/Sydney' });
  await page.goto('http://localhost:8123/');
  await page.evaluate(() => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
    const pts = []; for (let i = 0; i < 200; i++) pts.push({ km: i * 0.03, t: i * 10, hr: 130 + (i % 20), v: 3, lat: -33.98 + i * 0.0002, lng: 151.14, alt: 10 + (i % 30), cad: 172, w: 250 });
    const run = { name: 'Easy Aerobic 35 min', kind: 'easy', notes: '', steps: [{ id: 'e1', type: 'run', label: 'Run', measure: { by: 'time', seconds: 2100 }, pace: null }] };
    const sessions = { a: { id: 'a', date: today, time: '', type: 'run', status: 'completed', order: 1, run, result: { km: 6.1, minutes: 39, activity: { id: 'x1', km: 6.1, seconds: 2327, pace: 381, avgHr: 134, device: 'Garmin Forerunner 265', start: `${today}T07:09:00`, laps: Array.from({ length: 40 }, () => ({ km: 1, seconds: 380, pace: 380, avgHr: 130 })) } }, sync: null } };
    localStorage.setItem('runner-strength-planner-v1', JSON.stringify({ sessions }));
  });
  await page.reload();
  await page.locator('.workout-card .wc-main').first().click();
  await page.waitForSelector('.sheet.full');
  const box = await page.locator('.sheet.full').boundingBox();
  const head = await page.locator('.sheet.full .sheet-close').boundingBox();
  console.log(w, h, JSON.stringify(box), 'close at', Math.round(head.y));
  assert.ok(box.y >= 0 && box.y + box.height <= h + 1, 'sheet inside the window');
  assert.ok(head.y >= 0 && head.y < h, 'close button visible');
  // wheel scroll inside sheet
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.click('[data-action="pl-act-tab"][data-tab="charts"]'); await page.waitForTimeout(200);
  await page.locator('.sheet.full .sheet-body').evaluate((el) => { const d = document.createElement('div'); d.style.height = '2000px'; el.append(d); });
  console.log('heights', await page.locator('.sheet.full').evaluate((el) => [el.scrollHeight, el.clientHeight]));
  const before = await page.locator('.sheet.full').evaluate((el) => el.scrollTop);
  await page.mouse.wheel(0, 600); await page.waitForTimeout(300);
  const after = await page.locator('.sheet.full').evaluate((el) => el.scrollTop);
  assert.ok(after > before, 'mouse wheel scrolls inside the pop-up');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.sheet').count(), 0, 'Escape closes');
  await page.locator('.workout-card .wc-main').first().click();
  if (w > 760) { await page.mouse.click(5, h / 2);
  assert.equal(await page.locator('.sheet').count(), 0, 'backdrop click closes'); }
  await page.close();
}
await b.close();
console.log('desktop sheet: all checks passed');
