import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { sanitiseEvent, slimStreams, hrDrift, slimZones } from '../worker/src/index.js';

const KEY = 'secret-intervals-key-123';
const env = { INTERVALS_API_KEY: KEY, APP_PASSCODE: 'pass-pass-pass-pass-1', ALLOWED_ORIGINS: 'https://eamondilworth-ctrl.github.io' };
const ORIGIN = 'https://eamondilworth-ctrl.github.io';
const ext = (n) => `strengths:run:${n}`;

// Fake Intervals calendar.
function fakeIntervals() {
  const events = new Map(); let next = 100; const calls = [];
  events.set(1, { id: 1, external_id: null, name: 'My own manual workout', start_date_local: '2026-12-08T00:00:00' });
  global.fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method || 'GET';
    calls.push({ method, path: u.pathname + u.search, auth: init.headers?.Authorization });
    const body = init.body ? JSON.parse(init.body) : null;
    const ok = (data) => new Response(JSON.stringify(data), { status: 200 });
    const p = u.pathname.replace('/api/v1/athlete/0', '');
    if (p === '' && method === 'GET') return ok({ id: 'i123', name: 'Eamon' });
    if (p === '/events/bulk' && method === 'POST') {
      return ok(body.map((e) => {
        const found = [...events.values()].find((x) => x.external_id === e.external_id);
        if (found && u.searchParams.get('upsert') === 'true') { Object.assign(found, e); return found; }
        const ev = { ...e, id: next++ }; events.set(ev.id, ev); return ev;
      }));
    }
    if (p === '/events' && method === 'GET') {
      const o = u.searchParams.get('oldest'); const n = u.searchParams.get('newest');
      return ok([...events.values()].filter((e) => e.start_date_local.slice(0, 10) >= o && e.start_date_local.slice(0, 10) <= n));
    }
    const m = p.match(/^\/events\/(\d+)$/);
    if (m) {
      const e = events.get(Number(m[1]));
      if (!e) return new Response('not found', { status: 404 });
      if (method === 'GET') return ok(e);
      if (method === 'PUT') { Object.assign(e, body); return ok(e); }
      if (method === 'DELETE') { events.delete(e.id); return ok({}); }
    }
    if (p === '/events/bulk-delete' && method === 'PUT') {
      let n = 0;
      for (const { external_id } of body) for (const [id, e] of events) if (e.external_id === external_id) { events.delete(id); n += 1; }
      return ok({ eventsDeleted: n });
    }
    return new Response('?', { status: 400 });
  };
  return { events, calls };
}

const call = (path, body, opts = {}) => worker.fetch(new Request(`https://proxy.example${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { Origin: opts.origin ?? ORIGIN, Authorization: `Bearer ${opts.pass ?? env.APP_PASSCODE}`, 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), env);

const runEvent = (id, date = '2026-12-10', name = 'Garmin integration test') => ({
  category: 'WORKOUT', type: 'Run', name, start_date_local: `${date}T00:00:00`, external_id: ext(id), target: 'PACE',
  description: 'Warmup\n- Easy jog 2m intensity=warmup\n\nMain set 3x\n- Run 1m 6:30-6:00/km Pace intensity=active\n- Rest 1m intensity=rest\n\nCooldown\n- Easy jog 2m intensity=cooldown',
});

test('rejects wrong passcode and other origins', async () => {
  fakeIntervals();
  assert.equal((await call('/test', null, { pass: 'nope' })).status, 401);
  assert.equal((await call('/test', null, { origin: 'https://evil.example' })).status, 403);
});

test('connection test uses Basic API_KEY auth and never returns the key', async () => {
  const { calls } = fakeIntervals();
  const res = await call('/test');
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!text.includes(KEY));
  assert.ok(JSON.parse(text).version >= 3, 'reports its code version so the app can spot an old deploy');
  assert.equal(calls[0].auth, `Basic ${btoa(`API_KEY:${KEY}`)}`);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
});

test('first send creates one event; retry, edit and move update the same one', async () => {
  const { events } = fakeIntervals();
  let r = await (await call('/events', { items: [{ event: runEvent('a') }] })).json();
  assert.equal(r.results[0].status, 'sent');
  const id = r.results[0].id;
  // Retry without an id (e.g. the first response was lost) reconciles, no duplicate.
  r = await (await call('/events', { items: [{ event: runEvent('a') }] })).json();
  assert.equal(r.results[0].id, id);
  // Move + rename with the stored id.
  const sent = runEvent('a');
  r = await (await call('/events', { items: [{ event: runEvent('a', '2026-12-12', 'Moved'), id, expect: sent }] })).json();
  assert.equal(r.results[0].status, 'sent');
  const mine = [...events.values()].filter((e) => e.external_id === ext('a'));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].start_date_local, '2026-12-12T00:00:00');
  assert.equal(mine[0].target, 'PACE');
  assert.match(mine[0].description, /- Rest 1m intensity=rest/);
});

test('duplicate occurrence creates a separate event', async () => {
  const { events } = fakeIntervals();
  await call('/events', { items: [{ event: runEvent('a') }, { event: runEvent('b') }] });
  assert.equal([...events.values()].filter((e) => e.external_id?.startsWith('strengths:run:')).length, 2);
});

test('edits made in Intervals are reported as a conflict, not overwritten', async () => {
  const { events } = fakeIntervals();
  const r1 = await (await call('/events', { items: [{ event: runEvent('a') }] })).json();
  const id = r1.results[0].id;
  events.get(id).name = 'Changed on the website';
  const r2 = await (await call('/events', { items: [{ event: runEvent('a', '2026-12-10', 'App edit'), id, expect: runEvent('a') }] })).json();
  assert.equal(r2.results[0].status, 'conflict');
  assert.equal(events.get(id).name, 'Changed on the website');
  const r3 = await (await call('/events', { items: [{ event: runEvent('a', '2026-12-10', 'App edit'), id, expect: runEvent('a'), force: true }] })).json();
  assert.equal(r3.results[0].status, 'sent');
  assert.equal(events.get(id).name, 'App edit');
});

test('never updates or deletes an event the app does not own', async () => {
  const { events } = fakeIntervals();
  const r = await (await call('/events', { items: [{ event: runEvent('x'), id: 1 }] })).json();
  assert.equal(r.results[0].status, 'error');
  assert.equal(events.get(1).name, 'My own manual workout');
  await call('/events/delete', { items: [{ external_id: ext('x'), id: 1 }] });
  assert.ok(events.has(1), 'manual workout still there');
  assert.equal((await call('/events/delete', { items: [{ external_id: 'something-else' }] })).status, 400);
});

test('delete removes only the exact app event', async () => {
  const { events } = fakeIntervals();
  const r = await (await call('/events', { items: [{ event: runEvent('a') }, { event: runEvent('b') }] })).json();
  const del = await (await call('/events/delete', { items: [{ external_id: ext('a'), id: r.results[0].id }] })).json();
  assert.equal(del.results[0].status, 'deleted');
  assert.deepEqual([...events.values()].map((e) => e.external_id).sort(), [null, ext('b')].sort());
  const gone = await (await call('/events/delete', { items: [{ external_id: ext('b') }] })).json();
  assert.equal(gone.results[0].status, 'deleted');
  assert.ok(events.has(1));
});

test('event allow-list strips unknown fields and refuses other categories', () => {
  const e = sanitiseEvent({ ...runEvent('a'), workout_doc: { evil: true }, athlete_id: 5 });
  assert.deepEqual(Object.keys(e).sort(), ['category', 'description', 'external_id', 'name', 'start_date_local', 'target', 'type'].sort());
  assert.throws(() => sanitiseEvent({ ...runEvent('a'), category: 'NOTE' }));
  assert.throws(() => sanitiseEvent({ ...runEvent('a'), type: 'Ride' }));
  assert.throws(() => sanitiseEvent({ ...runEvent('a'), external_id: 'other:1' }));
});

test('upstream failure gives a clear error without the key', async () => {
  global.fetch = async () => new Response('Unauthorized', { status: 401 });
  const res = await call('/events', { items: [{ event: runEvent('a') }] });
  const text = await res.text();
  assert.ok(!text.includes(KEY));
  assert.match(text, /rejected the API key/);
});

test('activities: read-only, runs, strength and rides only, trimmed, date range checked', async () => {
  const calls = [];
  global.fetch = async (url, init = {}) => {
    const u = new URL(url); calls.push({ method: init.method || 'GET', path: u.pathname + u.search });
    if (u.pathname === '/api/v1/athlete/0/activities') {
      return new Response(JSON.stringify([
        { id: 'i1', type: 'Run', name: 'Morning Run', start_date_local: '2026-12-03T06:10:00', distance: 8020, moving_time: 2580, average_heartrate: 146.4, paired_event_id: 101, device_name: 'Garmin Forerunner 265', latlng: [[1, 2]], athlete_id: 'x' },
        { id: 'i2', type: 'Ride', name: 'Bike', start_date_local: '2026-12-03T17:00:00', distance: 20000, moving_time: 3600, icu_average_watts: 160 },
        { id: 'i5', type: 'Swim', name: 'Pool', start_date_local: '2026-12-03T18:00:00', distance: 1000, moving_time: 1500 },
        { id: 'i3', type: 'Run', name: 'From Strava', start_date_local: '2026-12-02T06:00:00', _note: 'not available via the API' },
        { id: 'i4', type: 'WeightTraining', name: 'Strength', start_date_local: '2026-12-04T07:00:00', moving_time: 1900, average_heartrate: 112, max_heartrate: 141, calories: 210 },
      ]), { status: 200 });
    }
    if (u.pathname === '/api/v1/activity/i1/intervals') {
      return new Response(JSON.stringify({ icu_intervals: [{ type: 'WORK', distance: 1000, moving_time: 300, average_heartrate: 150, start_index: 0 }], icu_groups: [] }), { status: 200 });
    }
    if (u.pathname === '/api/v1/activity/i1/streams.json') {
      return new Response(JSON.stringify([
        { type: 'latlng', data: [-33.9, -33.91], data2: [151.2, 151.21] },
        { type: 'distance', data: [0, 1000] }, { type: 'time', data: [0, 300] },
        { type: 'heartrate', data: [140, 150] }, { type: 'velocity_smooth', data: [3.3, 3.4] },
      ]), { status: 200 });
    }
    return new Response('?', { status: 400 });
  };
  const res = await call('/activities?oldest=2026-11-20&newest=2026-12-04');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.activities.map((a) => a.id), ['i1', 'i2', 'i4']);
  assert.equal(data.activities[2].calories, 210);
  assert.equal(data.activities[1].average_watts, 160);
  assert.equal(data.version, 9);
  assert.equal(data.activities[0].paired_event_id, 101);
  assert.equal(data.activities[0].device_name, 'Garmin Forerunner 265');
  assert.equal(data.activities[0].latlng, undefined, 'no GPS or other fields leave the Worker');
  assert.ok(calls.every((c) => c.method === 'GET'));

  const laps = await (await call('/activities/i1/laps')).json();
  assert.deepEqual(laps.laps[0], { type: 'WORK', label: null, distance: 1000, moving_time: 300, elapsed_time: null, average_speed: null, average_heartrate: 150, max_heartrate: null });

  const st = await (await call('/activities/i1/streams')).json();
  assert.deepEqual(st.points[1], { km: 1, t: 300, hr: 150, v: 3.4, lat: -33.91, lng: 151.21, alt: null, cad: null, w: null, g: null });
  assert.ok(calls.some((c) => c.path.startsWith('/api/v1/activity/i1/streams.json?types=')));

  assert.equal((await call('/activities?oldest=2026-01-01&newest=2026-12-04')).status, 400, 'range too long');
  assert.equal((await call('/activities?oldest=bad&newest=2026-12-04')).status, 400);
  assert.ok((await call('/activities/..%2Fevents/laps')).status >= 400, 'odd ids are refused');
  assert.equal((await call('/activities?oldest=2026-11-20&newest=2026-12-04', null, { pass: 'nope' })).status, 401);
});

test('slimStreams thins long runs and drops bad GPS', () => {
  const n = 3600;
  const pts = slimStreams([
    { type: 'distance', data: Array.from({ length: n }, (_, i) => i * 3) },
    { type: 'time', data: Array.from({ length: n }, (_, i) => i) },
    { type: 'heartrate', data: Array.from({ length: n }, () => 150) },
    { type: 'latlng', data: Array.from({ length: n }, () => [0, 0]) },
  ]);
  assert.equal(pts.length, 200);
  assert.equal(pts[199].km, 10.797);
  assert.equal(pts[0].hr, 150);
  assert.equal(pts[0].lat, null, 'a 0,0 fix is not a real position');
  assert.deepEqual(slimStreams(null), []);
});

test('extra streams: elevation, cadence (per leg doubled), power, grade; drift and zones', () => {
  const n = 600;
  const pts = slimStreams([
    { type: 'distance', data: Array.from({ length: n }, (_, i) => i * 3) },
    { type: 'altitude', data: Array.from({ length: n }, (_, i) => -2 + i / 100) },
    { type: 'cadence', data: Array.from({ length: n }, () => 86) },
    { type: 'watts', data: Array.from({ length: n }, () => 250) },
    { type: 'grade_smooth', data: Array.from({ length: n }, () => -1.5) },
  ], 100);
  assert.equal(pts[0].cad, 172);
  assert.equal(pts[0].w, 250);
  assert.equal(pts[0].g, -1.5);
  assert.ok(pts[0].alt < 0, 'altitude below zero is kept');
  const time = Array.from({ length: n }, (_, i) => i);
  const d = hrDrift([{ type: 'time', data: time }, { type: 'heartrate', data: time.map((i) => (i < 300 ? 140 : 147)) }, { type: 'velocity_smooth', data: time.map(() => 3) }]);
  assert.deepEqual(d.first, { hr: 140, pace: 333 });
  assert.equal(d.second.hr, 147);
  assert.equal(d.pct, 4.8);
  assert.equal(hrDrift([]), null);
  assert.deepEqual(slimZones({ icu_hr_zones: [130, 145, 155, 165, 175], icu_hr_zone_times: [60, 1200, 600, null, 0] }), { tops: [130, 145, 155, 165, 175], secs: [60, 1200, 600, 0, 0] });
  assert.equal(slimZones({}), null);
});

test('wellness: read-only, trimmed to sleep, HRV and resting HR', async () => {
  const calls = [];
  global.fetch = async (url, init = {}) => {
    const u = new URL(url); calls.push({ method: init.method || 'GET', path: u.pathname + u.search });
    if (u.pathname === '/api/v1/athlete/0/wellness') {
      return new Response(JSON.stringify([
        { id: '2026-12-06', sleepSecs: 26400, sleepScore: 81, hrv: 58, hrvSDNN: 70, restingHR: 46, weight: 70, comments: 'private' },
        { id: '2026-12-07', restingHR: 48, BodyBatteryMax: 82, BodyBatteryMin: 21 },
        { id: '2026-12-04', bodyBattery: 64 },
        { id: '2026-12-05', weight: 70 },
      ]), { status: 200 });
    }
    return new Response('?', { status: 400 });
  };
  const res = await call('/wellness?oldest=2026-11-20&newest=2026-12-07');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.version, 9);
  assert.deepEqual(data.wellness, [
    { date: '2026-12-06', sleepSecs: 26400, sleepScore: 81, hrv: 58, restingHR: 46, bodyBattery: null, bodyBatteryLow: null },
    { date: '2026-12-07', sleepSecs: null, sleepScore: null, hrv: null, restingHR: 48, bodyBattery: 82, bodyBatteryLow: 21 }, // high as the headline, low kept too
    { date: '2026-12-04', sleepSecs: null, sleepScore: null, hrv: null, restingHR: null, bodyBattery: 64, bodyBatteryLow: null },
  ]);
  assert.deepEqual(calls.map((c) => c.method), ['GET']);
  assert.equal(calls[0].path, '/api/v1/athlete/0/wellness?oldest=2026-11-20&newest=2026-12-07');
  assert.equal((await call('/wellness?oldest=2026-01-01&newest=2026-12-07')).status, 400, 'range too long');
  assert.equal((await call('/wellness?oldest=2026-11-20&newest=2026-12-07', null, { pass: 'nope' })).status, 401);
});
