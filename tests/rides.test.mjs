import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyRides, readRides, mergeRides, removeRide, nextRideWindow, ridesOn, ridesBetween, rideTotals, rideWeeks, rideMonths, isRideType, slimRide, indoorRide } from '../planner/rides.js';
import { addDays } from '../planner/dates.js';

const today = '2026-12-11';
const ride = (id, date, km = 30, extra = {}) => ({ id, type: 'Ride', name: `Ride ${id}`, start_date_local: `${date}T07:00:00`, distance: km * 1000, moving_time: km * 120, average_heartrate: 131.6, average_watts: 171.2, ...extra });

test('ride types', () => {
  for (const t of ['Ride', 'VirtualRide', 'GravelRide', 'MountainBikeRide', 'EBikeRide']) assert.ok(isRideType(t), t);
  for (const t of ['Run', 'TrailRun', 'WeightTraining', 'Swim', null]) assert.ok(!isRideType(t), String(t));
  assert.ok(indoorRide({ type: 'VirtualRide' }));
});

test('slimRide keeps a compact summary with speed and power', () => {
  const r = slimRide(ride('i1', '2026-12-10', 30));
  assert.equal(r.km, 30);
  assert.equal(r.seconds, 3600);
  assert.equal(r.speed, 30);
  assert.equal(r.avgHr, 132);
  assert.equal(r.watts, 171);
  assert.equal(r.date, '2026-12-10');
  assert.equal(r.maxHr, undefined);
});

test('merge keeps rides only, replaces the window, respects hidden rides, backfills a year', () => {
  const acts = [ride('i1', '2026-12-10'), ride('i2', '2026-12-01', 20, { type: 'VirtualRide', distance: null }), { id: 'r1', type: 'Run', start_date_local: '2026-12-09T06:00:00', distance: 5000, moving_time: 1500 }, ride('i3', '2026-12-05'), ride('i9', '2026-12-12')];
  let h = mergeRides(emptyRides(), acts, addDays(today, -56), today, today, ['i3']);
  assert.deepEqual(Object.keys(h.rides).sort(), ['i1', 'i2']);
  assert.equal(h.rides.i2.km, null);
  assert.equal(h.from, addDays(today, -56));
  // Deleted in Intervals: gone after the next check of that window.
  h = mergeRides(h, [ride('i1', '2026-12-10')], addDays(today, -56), today, today);
  assert.deepEqual(Object.keys(h.rides), ['i1']);
  let n = 0;
  for (let w = nextRideWindow(h, today); w; w = nextRideWindow(h, today)) {
    n += 1; assert.ok(n < 20);
    h = mergeRides(h, [ride(`b${n}`, w.from)], w.from, w.to, today);
  }
  assert.equal(n, 6);
  assert.equal(h.from, addDays(today, -365));
  assert.equal(readRides(JSON.stringify(h)).rides.i1.km, 30);
  assert.equal(Object.keys(removeRide(h, 'i1').rides).includes('i1'), false);
});

test('per day, per week and per month totals', () => {
  const h = mergeRides(emptyRides(), [ride('a', '2026-12-10', 30), ride('b', '2026-12-10', 10, { start_date_local: '2026-12-10T17:00:00' }), ride('c', '2026-12-02', 20), ride('d', '2026-11-20', 40)], addDays(today, -56), today, today);
  assert.deepEqual(ridesOn(h, '2026-12-10').map((r) => r.id), ['a', 'b']);
  assert.deepEqual(rideTotals(ridesBetween(h, '2026-12-01', '2026-12-31')), { n: 3, km: 60, sec: 7200 });
  const w = rideWeeks(h, today, 8);
  assert.equal(w.length, 8);
  assert.equal(w[7].start, '2026-12-07');
  assert.equal(w[7].n, 2);
  assert.equal(w[6].km, 20);
  const m = rideMonths(h);
  assert.deepEqual(m.map((g) => [g.key, g.n]), [['2026-12', 3], ['2026-11', 1]]);
  assert.equal(m[0].rides[0].id, 'b');
  assert.equal(readRides('nonsense').from, null);
});
