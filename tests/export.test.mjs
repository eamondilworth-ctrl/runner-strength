import test from 'node:test';
import assert from 'node:assert/strict';
import { runReport, kmSplits, plannedLines } from '../planner/export.js';
import { makeTemplate } from '../planner/runs.js';

// 5.3 km at ~5:00/km with a hill in km 3, HR rising.
const pts = Array.from({ length: 107 }, (_, i) => ({ km: i * 0.05, t: i * 15, hr: 140 + Math.round(i / 5), v: 1000 / 300, alt: 20 + (i > 40 && i < 60 ? (i - 40) : i >= 60 ? 20 : 0), cad: 84 }));

export const sample = () => {
  const run = makeTemplate('intervals');
  const s = {
    id: 's1', type: 'run', date: '2026-12-06', status: 'completed', run,
    result: {
      effort: 7, feel: 'harder', note: 'Windy on the way back',
      activity: {
        id: 'i123', name: 'Morning Run', date: '2026-12-06', start: '2026-12-06T06:12:00', device: 'Forerunner 265',
        km: 5.3, seconds: 1605, elapsed: 1700, pace: 303, avgHr: 150, maxHr: 171, elev: 22, cadence: 168, load: 61,
        laps: [{ type: 'WARMUP', km: 1.5, seconds: 540, pace: 360, avgHr: 132 }, { type: 'ACTIVE', km: 1, seconds: 250, pace: 250, avgHr: 165 }, { type: 'RECOVERY', km: 0.25, seconds: 90, pace: 360, avgHr: 150 }],
      },
    },
  };
  const planner = {
    paces: { easy: { slow: 400, fast: 380 } },
    sessions: {
      s1: s,
      s0: { id: 's0', type: 'run', date: '2026-12-03', status: 'completed', run: { name: 'Easy run', steps: [] }, result: { activity: { km: 8, seconds: 3000, pace: 375, avgHr: 138 } } },
      st: { id: 'st', type: 'strength', date: '2026-12-04', status: 'completed' },
      n1: { id: 'n1', type: 'run', date: '2026-12-09', status: 'planned', run: makeTemplate('easy') },
    },
    load: { at: '2026-12-06', week: 240, avg: 210, fitness: 38, fatigue: 45, form: -7 },
  };
  return { session: s, act: s.result.activity, points: pts, extra: { zones: { tops: [130, 145, 160, 172, 190], secs: [300, 600, 500, 200, 5] }, drift: { first: { hr: 145, pace: 300 }, second: { hr: 152, pace: 302 }, pct: 4.3 } }, planner, today: '2026-12-07' };
};

test('per-km splits from streams', () => {
  const km = kmSplits(pts);
  assert.equal(km.length, 6);
  assert.equal(km[0].pace, 300);
  assert.ok(km[2].elev > 0 && km[2].gap < km[2].pace, 'uphill km has faster GAP');
  assert.equal(km[0].cad, 168, 'half cadence doubled to steps per minute');
  assert.equal(km[5].dist, 0.3);
  assert.deepEqual(kmSplits([]), []);
});

test('report has plan, actual, laps, per km, zones, context and a prompt', () => {
  const text = runReport(sample());
  for (const want of ['PLANNED', 'ACTUAL', '- Distance: 5.30 km', 'Avg pace: 5:03/km', 'WATCH LAPS', 'PER KM', 'GAP', 'TIME IN HR ZONES', 'Z2 (131-145 bpm)', 'PREVIOUS 14 DAYS', 'Strength sessions', 'Fitness (CTL) 38', 'NEXT PLANNED RUNS', 'effort 7/10', 'Windy', 'two short paragraphs']) assert.ok(text.includes(want), want);
  assert.ok(text.startsWith('As my running coach'), 'the short-analysis request comes first');
  assert.ok(!text.includes('HR DRIFT'), 'no drift for an interval session');
  assert.ok(plannedLines(makeTemplate('intervals')).some((l) => /x \[/.test(l)), 'repeat shown as Nx [ ... ]');
});

test('works with only the summary (no laps, streams or context)', () => {
  const { session, act } = sample();
  const text = runReport({ session: { ...session, unplanned: true }, act: { ...act, laps: [] } });
  assert.match(text, /unplanned run/);
  assert.ok(!text.includes('PER KM'));
});

test('HR drift only for steady runs; GAP equals pace on the flat', () => {
  const x = sample();
  const easy = { ...x.session, run: makeTemplate('easy') };
  assert.ok(runReport({ ...x, session: easy }).includes('HR DRIFT'));
  const flat = kmSplits(pts.map((p) => ({ ...p, alt: 20 })));
  assert.ok(flat.every((r) => r.gap == null), 'flat km: GAP is not shown as different');
});

test('fitness left out with short Intervals history', () => {
  const x = sample();
  x.planner.load = { at: '2026-12-06', week: 240, avg: 60, ratio: null, since: '2026-12-01', settled: false, fitness: null, fatigue: null, form: null };
  const text = runReport(x);
  assert.ok(!text.includes('Fitness (CTL)'));
  assert.match(text, /only has runs from .*need about 6 weeks/);
});
