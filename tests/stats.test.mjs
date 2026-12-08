import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRunDays, runWeeks, longestRun, strengthWeeks, setsFor, wellnessSeries, seriesSummary } from '../planner/stats.js';
import { barChart, lineChart } from '../planner/minicharts.js';

const today = '2026-12-10'; // a Thursday; week starts Mon 7 Dec

test('run days: refreshed inside the pulled range, kept before it, trimmed after a year', () => {
  const old = { '2025-11-01': { n: 1, km: 5, sec: 1800, load: 30 }, '2026-09-01': { n: 1, km: 8, sec: 2900, load: 50 }, '2026-12-01': { n: 1, km: 99, sec: 1, load: 1 } };
  const acts = [
    { date: '2026-12-01', km: 10, seconds: 3600, load: 60 },
    { date: '2026-12-09', km: 5.25, seconds: 1700, load: 35 },
    { date: '2026-12-09', km: 3, seconds: 1000, load: 20 },
    { date: '2026-12-20', km: 4, seconds: 1, load: 1 }, // future: ignored
  ];
  const d = mergeRunDays(old, acts, '2026-10-15', today);
  assert.equal(d['2025-11-01'], undefined);
  assert.equal(d['2026-09-01'].km, 8);
  assert.deepEqual(d['2026-12-01'], { n: 1, km: 10, sec: 3600, load: 60 });
  assert.deepEqual(d['2026-12-09'], { n: 2, km: 8.25, sec: 2700, load: 55 });
  assert.equal(d['2026-12-20'], undefined);

  const w = runWeeks(d, today, 3);
  assert.deepEqual(w.map((x) => x.start), ['2026-11-23', '2026-11-30', '2026-12-07']);
  assert.deepEqual(w.map((x) => x.km), [0, 10, 8.3]);
  assert.equal(w[2].n, 2);
  assert.equal(longestRun(d, today, 28), 10);
});

test('strength weeks count sessions with their logged sets and reps', () => {
  const log = [
    { date: '2026-12-02T08:00:00.000Z', week: 3, session: 'A' },
    { date: '2026-12-09T08:00:00.000Z', week: 4, session: 'A' },
    { date: '2026-12-10T08:00:00.000Z', week: 4, session: 'B' },
    { date: '2026-01-01T08:00:00.000Z', week: 1, session: 'A' }, // too old
  ];
  const setLog = { '4-A-split-squat': [{ reps: 10 }, { reps: 8 }, null], '4-A-plank': [{ secs: 30 }], '3-A-split-squat': [{ reps: 6 }] };
  assert.deepEqual(setsFor(setLog, 4, 'A'), { sets: 3, reps: 18 });
  const w = strengthWeeks(log, setLog, today, 2);
  assert.deepEqual(w.map((x) => [x.start, x.n, x.sets, x.reps]), [['2026-11-30', 1, 1, 6], ['2026-12-07', 2, 3, 18]]);
});

test('wellness series and averages need 3 nights', () => {
  const wellness = { '2026-12-08': { hrv: 50 }, '2026-12-09': { hrv: 60 }, '2026-12-10': { hrv: 70, rhr: 48 } };
  const s = wellnessSeries(wellness, 'hrv', today, 7);
  assert.equal(s.length, 7);
  assert.equal(s[6].date, today);
  assert.deepEqual(seriesSummary(s), { last: 70, lastDate: today, avg7: 60, avgAll: 60, count: 3 });
  assert.equal(seriesSummary(wellnessSeries(wellness, 'rhr', today, 7)).avg7, null);
});

test('charts draw one bar or point per column with tap targets', () => {
  const bars = barChart({ id: 'runs', values: [0, 10, 5], labels: ['a', 'b', 'c'], sel: 2 });
  assert.equal((bars.match(/class="hit"/g) || []).length, 3);
  assert.equal((bars.match(/class="bar sel"/g) || []).length, 1);
  const line = lineChart({ id: 'hrv', points: [{ v: 50 }, { v: null }, { v: 60 }, { v: 62 }], sel: 3 });
  assert.match(line, /class="ln" d="M[^"]+M[^"]+L/); // gap breaks the line
  assert.match(line, /class="pt"/); // lone night still shows
  assert.equal(lineChart({ id: 'x', points: [{ v: null }], sel: 0 }), '');
});

test('recovery trend: 7-day average, usual range from the 28 nights before, status', async () => {
  const { recoveryTrend, rangeStatus, usualRange } = await import('../planner/stats.js');
  const w = {};
  for (let i = 0; i < 40; i++) { const d = new Date(Date.parse('2026-11-01T00:00:00Z') + i * 864e5).toISOString().slice(0, 10); w[d] = { hrv: i % 2 ? 50 : 60 }; }
  const r = usualRange(w, 'hrv', '2026-12-10');
  assert.equal(r.mean, 55); assert.equal(r.lo, 50); assert.equal(r.hi, 60);
  // Last three nights drop: the 7-day average falls below the range.
  w['2026-12-08'] = { hrv: 30 }; w['2026-12-09'] = { hrv: 30 }; w['2026-12-10'] = { hrv: 30 };
  const pts = recoveryTrend(w, 'hrv', '2026-12-10', 28);
  assert.equal(pts.length, 28);
  assert.equal(pts[27].v, 30);
  assert.equal(rangeStatus(pts[27]), 'below');
  assert.equal(rangeStatus(pts[0]), 'usual');
  assert.equal(usualRange({}, 'hrv', '2026-12-10'), null);
});
