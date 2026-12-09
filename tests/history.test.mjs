import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyHistory, readHistory, mergeHistory, nextBackfillWindow, backfillProgress, monthGroups, WINDOW_DAYS } from '../planner/history.js';
import { mergeRunDays, runMonths } from '../planner/stats.js';
import { addDays } from '../planner/dates.js';

const today = '2026-12-09';
const run = (id, date, km = 5, extra = {}) => ({ id: String(id), name: `Run ${id}`, type: 'Run', date, start: `${date}T07:00:00`, km, seconds: km * 330, pace: 330, avgHr: 140, eventId: 9, ctl: 40, ...extra });

test('routine window sets coverage; backfill walks back a year in windows, then stops', () => {
  let h = mergeHistory(emptyHistory(), [run(1, '2026-12-01'), run(2, '2026-11-20')], addDays(today, -56), today, today);
  assert.equal(h.from, addDays(today, -56));
  assert.equal(h.to, today);
  assert.deepEqual(Object.keys(h.runs).sort(), ['1', '2']);
  assert.equal(h.runs['1'].ctl, undefined); // compact: no load-model or plan fields
  assert.equal(h.runs['1'].eventId, undefined);

  const calls = [];
  for (let w = nextBackfillWindow(h, today); w; w = nextBackfillWindow(h, today)) {
    calls.push(w);
    assert.ok((Date.parse(w.to) - Date.parse(w.from)) / 86400000 <= WINDOW_DAYS - 1);
    h = mergeHistory(h, [run(`b${calls.length}`, w.from)], w.from, w.to, today);
    assert.ok(calls.length < 20);
  }
  assert.equal(calls.length, 6);
  assert.equal(h.from, addDays(today, -365));
  assert.equal(h.to, today);
  assert.equal(calls[0].to, addDays(today, -57));
  assert.equal(backfillProgress(h, today), 1);
  assert.equal(Object.keys(h.runs).length, 8);
});

test('no backfill before the routine check has run', () => {
  assert.equal(nextBackfillWindow(emptyHistory(), today), null);
  assert.equal(backfillProgress(emptyHistory(), today), 0);
});

test('a refreshed window drops deleted runs and keeps others; over a year old is trimmed', () => {
  let h = mergeHistory(emptyHistory(), [run(1, '2026-12-01'), run(2, '2026-10-01'), run(3, '2025-11-01')], '2025-10-01', today, today);
  assert.equal(h.runs['3'], undefined);
  h = mergeHistory(h, [run(4, '2026-12-05')], '2026-11-15', today, today);
  assert.deepEqual(Object.keys(h.runs).sort(), ['2', '4']);
  assert.equal(h.from, addDays(today, -371));
});

test('a long gap restarts coverage from the new window, keeping older runs', () => {
  let h = mergeHistory(emptyHistory(), [run(1, '2026-05-01')], '2026-04-01', '2026-05-20', '2026-05-20');
  h = mergeHistory(h, [run(2, '2026-12-01')], '2026-10-14', today, today);
  assert.equal(h.from, '2026-10-14');
  assert.ok(h.runs['1'] && h.runs['2']);
  const w = nextBackfillWindow(h, today);
  assert.equal(w.to, '2026-10-13');
});

test('month groups: newest first, with totals', () => {
  const h = mergeHistory(emptyHistory(), [run(1, '2026-12-01', 10), run(2, '2026-12-05', 5.25), run(3, '2026-11-02', 8)], '2026-10-01', today, today);
  const g = monthGroups(h);
  assert.deepEqual(g.map((x) => x.label), ['December 2026', 'November 2026']);
  assert.equal(g[0].n, 2);
  assert.equal(g[0].km, 15.3);
  assert.deepEqual(g[0].runs.map((r) => r.id), ['2', '1']);
});

test('readHistory tolerates junk', () => {
  assert.deepEqual(readHistory('nope'), emptyHistory());
  assert.deepEqual(readHistory(null), emptyHistory());
});

test('run days: an older window is refreshed without touching newer days', () => {
  const old = { '2026-12-01': { n: 1, km: 7, sec: 2000, load: 40 }, '2026-06-10': { n: 1, km: 99, sec: 1, load: 1 } };
  const d = mergeRunDays(old, [{ date: '2026-06-02', km: 6, seconds: 2000, load: 30 }], '2026-05-15', today, '2026-07-13');
  assert.equal(d['2026-12-01'].km, 7);
  assert.equal(d['2026-06-10'], undefined);
  assert.equal(d['2026-06-02'].km, 6);
});

test('run months: twelve calendar months ending this month', () => {
  const m = runMonths({ '2026-12-02': { n: 1, km: 10, sec: 3600, load: 50 }, '2026-12-04': { n: 2, km: 12, sec: 4000, load: 60 }, '2026-01-15': { n: 1, km: 21.1, sec: 7000, load: 120 }, '2025-12-20': { n: 1, km: 5, sec: 1, load: 1 } }, today, 12);
  assert.equal(m.length, 12);
  assert.equal(m[0].key, '2026-01');
  assert.equal(m[11].key, '2026-12');
  assert.equal(m[11].km, 22);
  assert.equal(m[11].n, 3);
  assert.equal(m[11].longest, 10);
  assert.equal(m[0].longest, 21.1);
});
