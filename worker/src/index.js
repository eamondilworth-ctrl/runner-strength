// Runner Strength → Intervals.icu proxy (Cloudflare Worker).
//
// Holds the Intervals.icu API key as a secret so it never reaches the browser,
// Git or logs. The app calls this Worker with a separate passcode.
//
// Secrets (set with `wrangler secret put`):
//   INTERVALS_API_KEY   your personal Intervals.icu API key
//   APP_PASSCODE        a long random passcode you also paste into the app
// Vars (wrangler.toml):
//   ALLOWED_ORIGINS     comma-separated origins allowed to call the Worker
//   SYNC_KV             (binding) a KV namespace for backing up and syncing app data
//
// The Worker only ever:
//   GET  /test           checks the key (GET /api/v1/athlete/0) and returns id + name
//   POST /events         creates/updates planned runs (category WORKOUT, type Run)
//                        whose external_id starts with "strengths:run:": PUT by stored id
//                        (after an ownership + conflict check), otherwise
//                        reconcile by external_id, then events/bulk?upsert=true
//   GET/POST /sync       backs up and restores the app data (plan, results, strength progress)
//   POST /events/delete  deletes only "strengths:run:" events: by id after checking its
//                        external_id, or by external_id via events/bulk-delete
//   GET  /activities     read-only: completed runs, strength workouts and rides between two dates (max 62 days),
//                        trimmed to the summary fields the app shows
//   GET  /activities/:id/laps   read-only: that run's splits (Intervals' intervals)
//   GET  /activities/:id/streams read-only: a thinned GPS trace plus pace, heart rate,
//                        elevation, cadence and power (at most 200 points), HR drift and
//                        HR zone times, for the run's map and charts
//   GET  /wellness       read-only: daily sleep, HRV (rMSSD) and resting HR between two
//                        dates (max 62 days), e.g. from Garmin via Intervals' wellness sync
// It never lists or clears the calendar and never touches other events or activities.

// Bump when routes the app relies on are added, so the app can tell an out-of-date deploy.
export const WORKER_VERSION = 9; // 9: bike rides in /activities; 8: watch strength workouts in /activities; 7: Body Battery low; 6: Body Battery in /wellness; 5: /wellness; 3: /activities/:id/streams and icu_ctl / icu_atl; 4: elevation, cadence, power, HR zones and drift
const ROOT = 'https://intervals.icu/api/v1';
const API = `${ROOT}/athlete/0`;
const PREFIX = 'strengths:run:';
const MAX_EVENTS = 21;
const ALLOWED_TARGETS = ['PACE', 'HR', 'AUTO'];

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allowed.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return { headers, originAllowed: !origin || allowed.includes(origin) };
}

const json = (data, status, cors) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors } });

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(a); const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

function authorised(request, env) {
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return Boolean(env.APP_PASSCODE) && env.APP_PASSCODE.length >= 16 && token.length > 0 && timingSafeEqual(token, env.APP_PASSCODE);
}

const intervalsAuth = (env) => `Basic ${btoa(`API_KEY:${env.INTERVALS_API_KEY}`)}`;

async function intervals(env, path, init = {}, base = API) {
  return fetch(`${base}${path}`, {
    ...init,
    headers: { Authorization: intervalsAuth(env), Accept: 'application/json', 'User-Agent': 'runner-strength-proxy/1.0', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  });
}

// Short, safe error text from Intervals (never echoes request headers).
async function upstreamError(res) {
  let text = '';
  try { text = (await res.text()).slice(0, 200); } catch { /* ignore */ }
  let detail = text;
  try { const j = JSON.parse(text); detail = j.error || j.message || text; } catch { /* plain text */ }
  if (res.status === 401 || res.status === 403) return 'Intervals.icu rejected the API key. Check INTERVALS_API_KEY on the proxy.';
  if (res.status === 429) return 'Intervals.icu rate limit reached. Try again in a few minutes.';
  return `Intervals.icu returned ${res.status}${detail ? `: ${String(detail).replace(/\s+/g, ' ').slice(0, 160)}` : ''}`;
}

const isStr = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

function validExternalId(id) {
  if (!isStr(id, 80) || !id.startsWith(PREFIX) || !/^[A-Za-z0-9:_-]+$/.test(id)) throw new Error(`external_id must start with ${PREFIX}`);
  return id;
}
function validEventId(id) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('Event id is not valid');
  return n;
}

const norm = (v) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim();
// Did someone change this event in Intervals since the app last sent it?
function remoteChanged(remote, expect) {
  if (!expect) return false;
  return ['name', 'description'].some((k) => k in expect && norm(remote[k]) !== norm(expect[k]))
    || ('start_date_local' in expect && String(remote.start_date_local || '').slice(0, 10) !== String(expect.start_date_local).slice(0, 10));
}
const remoteSummary = (r) => ({ name: r.name, start_date_local: r.start_date_local, description: r.description });

// Upsert planned runs. Events with a stored Intervals id are checked (owned by
// this app, not edited elsewhere) and updated by id. Events without an id are
// first reconciled by external_id against the calendar for their dates, so an
// earlier request that timed out never leads to a second copy. The remainder
// go through events/bulk?upsert=true, which also matches on external_id.
async function upsertEvents(env, items) {
  const results = [];
  const fresh = [];
  for (const it of items) {
    const ext = it.event.external_id;
    if (!it.id) { fresh.push(it); continue; }
    const got = await intervals(env, `/events/${it.id}`);
    if (got.status === 404) { fresh.push(it); continue; }
    if (!got.ok) { results.push({ external_id: ext, status: 'error', error: await upstreamError(got) }); continue; }
    const remote = await got.json();
    if (remote.external_id !== ext) { results.push({ external_id: ext, status: 'error', error: 'That Intervals event was not created for this session, so it was left alone.' }); continue; }
    if (!it.force && remoteChanged(remote, it.expect)) { results.push({ external_id: ext, status: 'conflict', id: remote.id, remote: remoteSummary(remote) }); continue; }
    const put = await intervals(env, `/events/${it.id}`, { method: 'PUT', body: JSON.stringify(it.event) });
    if (!put.ok) { results.push({ external_id: ext, status: 'error', error: await upstreamError(put) }); continue; }
    const saved = await put.json().catch(() => ({}));
    results.push({ external_id: ext, status: 'sent', id: saved.id ?? it.id });
  }

  if (fresh.length) {
    // Reconcile: look for events with these external_ids on the dates being sent.
    const dates = fresh.map((it) => it.event.start_date_local.slice(0, 10)).sort();
    const list = await intervals(env, `/events?oldest=${dates[0]}&newest=${dates[dates.length - 1]}`);
    const existing = new Map();
    if (list.ok) {
      const all = await list.json().catch(() => []);
      for (const e of Array.isArray(all) ? all : []) if (typeof e.external_id === 'string' && e.external_id.startsWith(PREFIX)) existing.set(e.external_id, e);
    }
    const bulk = [];
    for (const it of fresh) {
      const match = existing.get(it.event.external_id);
      if (!match) { bulk.push(it); continue; }
      const put = await intervals(env, `/events/${match.id}`, { method: 'PUT', body: JSON.stringify(it.event) });
      if (put.ok) results.push({ external_id: it.event.external_id, status: 'sent', id: match.id, reconciled: true });
      else results.push({ external_id: it.event.external_id, status: 'error', error: await upstreamError(put) });
    }
    if (bulk.length) {
      const res = await intervals(env, '/events/bulk?upsert=true', { method: 'POST', body: JSON.stringify(bulk.map((it) => it.event)) });
      if (!res.ok) {
        const error = await upstreamError(res);
        bulk.forEach((it) => results.push({ external_id: it.event.external_id, status: 'error', error }));
      } else {
        const created = await res.json().catch(() => []);
        const byExt = new Map((Array.isArray(created) ? created : []).map((e) => [e.external_id, e]));
        bulk.forEach((it, k) => {
          const e = byExt.get(it.event.external_id) || (Array.isArray(created) && created.length === bulk.length ? created[k] : null);
          // A success without a returned id is "uncertain": the next send reconciles by external_id.
          results.push({ external_id: it.event.external_id, status: 'sent', id: e?.id ?? null, uncertain: !e?.id });
        });
      }
    }
  }
  return results;
}

// Delete only this app's events: by stored id after checking its external_id,
// otherwise by external_id through bulk-delete.
async function deleteEvents(env, items) {
  const results = [];
  const byExternal = [];
  for (const it of items) {
    if (!it.id) { byExternal.push(it); continue; }
    const got = await intervals(env, `/events/${it.id}`);
    if (got.status === 404) { results.push({ external_id: it.external_id, status: 'deleted', alreadyGone: true }); continue; }
    if (!got.ok) { results.push({ external_id: it.external_id, status: 'error', error: await upstreamError(got) }); continue; }
    const remote = await got.json();
    if (remote.external_id !== it.external_id) { byExternal.push(it); continue; }
    const del = await intervals(env, `/events/${it.id}`, { method: 'DELETE' });
    if (del.ok || del.status === 404) results.push({ external_id: it.external_id, status: 'deleted' });
    else results.push({ external_id: it.external_id, status: 'error', error: await upstreamError(del) });
  }
  if (byExternal.length) {
    const res = await intervals(env, '/events/bulk-delete', { method: 'PUT', body: JSON.stringify(byExternal.map((it) => ({ external_id: it.external_id }))) });
    if (res.ok) byExternal.forEach((it) => results.push({ external_id: it.external_id, status: 'deleted' }));
    else { const error = await upstreamError(res); byExternal.forEach((it) => results.push({ external_id: it.external_id, status: 'error', error })); }
  }
  return results;
}

// Rebuild each event from an allow-list of fields so nothing else can be sent.
export function sanitiseEvent(e) {
  if (!e || typeof e !== 'object') throw new Error('Event must be an object');
  if (e.category !== 'WORKOUT') throw new Error('Only WORKOUT events are allowed');
  if (e.type !== 'Run') throw new Error('Only Run workouts are allowed');
  validExternalId(e.external_id);
  if (!isStr(e.name, 120)) throw new Error('name is required');
  if (!isStr(e.start_date_local, 19) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(e.start_date_local)) throw new Error('start_date_local must be YYYY-MM-DDTHH:MM:SS');
  if (!isStr(e.description, 8000)) throw new Error('description is required');
  const out = { category: 'WORKOUT', type: 'Run', name: e.name, start_date_local: e.start_date_local, description: e.description, external_id: e.external_id };
  if (e.target !== undefined) {
    if (!ALLOWED_TARGETS.includes(e.target)) throw new Error('target not allowed');
    out.target = e.target;
  }
  if (e.moving_time !== undefined) {
    const t = Number(e.moving_time);
    if (!Number.isInteger(t) || t < 0 || t > 86400) throw new Error('moving_time not valid');
    out.moving_time = t;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Completed runs, watch strength workouts and bike rides (read-only). Only summary numbers leave the Worker: no GPS
// tracks, streams or other activity types.
// ---------------------------------------------------------------------------
const MAX_ACTIVITY_DAYS = 62;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
export const isRunType = (t) => typeof t === 'string' && /run$/i.test(t);
// Garmin strength workouts arrive in Intervals as WeightTraining.
export const isStrengthType = (t) => typeof t === 'string' && /weight|strength/i.test(t);
// Bike rides: Ride, VirtualRide, GravelRide, MountainBikeRide, EBikeRide...
export const isRideType = (t) => typeof t === 'string' && /ride$/i.test(t);

export function slimActivity(a) {
  return {
    id: str(String(a.id ?? ''), 40), name: str(a.name, 120), type: str(a.type, 30), start_date_local: str(a.start_date_local, 19),
    distance: num(a.distance), moving_time: num(a.moving_time), elapsed_time: num(a.elapsed_time),
    average_speed: num(a.average_speed), average_heartrate: num(a.average_heartrate), max_heartrate: num(a.max_heartrate),
    total_elevation_gain: num(a.total_elevation_gain), average_cadence: num(a.average_cadence),
    icu_training_load: num(a.icu_training_load), paired_event_id: num(a.paired_event_id),
    device_name: str(a.device_name, 60), icu_ctl: num(a.icu_ctl), icu_atl: num(a.icu_atl), calories: num(a.calories),
    average_watts: num(a.icu_average_watts ?? a.average_watts), max_speed: num(a.max_speed),
  };
}

export function slimLap(l) {
  return {
    type: str(l.type, 20), label: str(l.label, 40), distance: num(l.distance), moving_time: num(l.moving_time), elapsed_time: num(l.elapsed_time),
    average_speed: num(l.average_speed), average_heartrate: num(l.average_heartrate), max_heartrate: num(l.max_heartrate),
  };
}

const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

async function listActivities(env, url, cors) {
  const oldest = url.searchParams.get('oldest'); const newest = url.searchParams.get('newest');
  if (!isoDate(oldest) || !isoDate(newest) || oldest > newest) return json({ error: 'oldest and newest must be YYYY-MM-DD' }, 400, cors);
  if ((Date.parse(newest) - Date.parse(oldest)) / 86400000 > MAX_ACTIVITY_DAYS) return json({ error: `At most ${MAX_ACTIVITY_DAYS} days at a time` }, 400, cors);
  const res = await intervals(env, `/activities?oldest=${oldest}&newest=${newest}`);
  if (!res.ok) return json({ error: await upstreamError(res) }, 502, cors);
  const all = await res.json().catch(() => []);
  // Activities Intervals can't share over the API (for example Strava imports) come back without numbers; leave them out.
  // Strength workouts from the watch come too (time and heart rate only, no distance), and bike rides.
  const runs = (Array.isArray(all) ? all : []).filter((a) => (isRunType(a?.type) && num(a.distance) && num(a.moving_time))
    || ((isStrengthType(a?.type) || isRideType(a?.type)) && num(a.moving_time))).slice(0, 150).map(slimActivity);
  return json({ ok: true, version: WORKER_VERSION, activities: runs }, 200, cors);
}

// One day's wellness record. Intervals keys it by date (id = YYYY-MM-DD); Garmin's
// sleep goes on the morning you woke up, so the run's date has the night before.
export function slimWellness(w) {
  return {
    date: str(w?.id, 10), sleepSecs: num(w?.sleepSecs), sleepScore: num(w?.sleepScore),
    hrv: num(w?.hrv), restingHR: num(w?.restingHR), bodyBattery: bodyBattery(w), bodyBatteryLow: bodyBatteryLow(w),
  };
}

// Garmin's Body Battery has no built-in Intervals field: the Garmin sync and bridge tools
// store it as a custom field (e.g. "BodyBatteryMax"). Take the morning high if there is one.
export function bodyBattery(w) {
  if (!w || typeof w !== 'object') return null;
  const keys = Object.keys(w).filter((k) => /body_?battery/i.test(k) && num(w[k]) != null && num(w[k]) <= 100);
  const pick = keys.find((k) => /max|high|charged|morning/i.test(k)) || keys.find((k) => !/min|low|drain/i.test(k));
  return pick ? num(w[pick]) : null;
}

// The day's low so far (Garmin's "Body Battery Min"): roughly where it is now, until the watch next syncs.
export function bodyBatteryLow(w) {
  if (!w || typeof w !== 'object') return null;
  const k = Object.keys(w).find((key) => /body_?battery/i.test(key) && /min|low/i.test(key) && num(w[key]) != null && num(w[key]) <= 100);
  return k ? num(w[k]) : null;
}

async function listWellness(env, url, cors) {
  const oldest = url.searchParams.get('oldest'); const newest = url.searchParams.get('newest');
  if (!isoDate(oldest) || !isoDate(newest) || oldest > newest) return json({ error: 'oldest and newest must be YYYY-MM-DD' }, 400, cors);
  if ((Date.parse(newest) - Date.parse(oldest)) / 86400000 > MAX_ACTIVITY_DAYS) return json({ error: `At most ${MAX_ACTIVITY_DAYS} days at a time` }, 400, cors);
  const res = await intervals(env, `/wellness?oldest=${oldest}&newest=${newest}`);
  if (!res.ok) return json({ error: await upstreamError(res) }, 502, cors);
  const all = await res.json().catch(() => []);
  const days = (Array.isArray(all) ? all : []).filter((w) => isoDate(w?.id)).slice(0, 70).map(slimWellness)
    .filter((w) => w.sleepSecs != null || w.hrv != null || w.restingHR != null || w.bodyBattery != null);
  return json({ ok: true, version: WORKER_VERSION, wellness: days }, 200, cors);
}

async function activityLaps(env, id, cors) {
  const res = await intervals(env, `/activity/${encodeURIComponent(id)}/intervals`, {}, ROOT);
  if (!res.ok) return json({ error: await upstreamError(res) }, 502, cors);
  const data = await res.json().catch(() => ({}));
  const laps = (Array.isArray(data?.icu_intervals) ? data.icu_intervals : []).slice(0, 60).map(slimLap);
  return json({ ok: true, laps }, 200, cors);
}

// Thin Intervals' per-second streams to at most `max` points. Heart rate and speed are
// averaged over each slice so the charts stay smooth; GPS takes the slice's middle point.
export const MAX_STREAM_POINTS = 200;
export function slimStreams(streams, max = MAX_STREAM_POINTS) {
  const list = Array.isArray(streams) ? streams : [];
  const get = (type) => list.find((x) => x && x.type === type) || null;
  const arr = (x) => (Array.isArray(x) ? x : []);
  const dist = arr(get('distance')?.data); const time = arr(get('time')?.data);
  const hr = arr(get('heartrate')?.data); const vel = arr(get('velocity_smooth')?.data);
  const alt = arr(get('altitude')?.data); const cad = arr(get('cadence')?.data);
  const watts = arr(get('watts')?.data); const grade = arr(get('grade_smooth')?.data);
  const ll = get('latlng');
  // latlng comes as data = latitudes, data2 = longitudes; older shapes put [lat, lng] pairs in data.
  const lat = arr(ll?.data2).length ? arr(ll.data) : arr(ll?.data).map((p) => (Array.isArray(p) ? p[0] : null));
  const lng = arr(ll?.data2).length ? arr(ll.data2) : arr(ll?.data).map((p) => (Array.isArray(p) ? p[1] : null));
  const n = Math.max(dist.length, time.length, hr.length, vel.length, lat.length, alt.length);
  if (!n) return [];
  // Garmin running cadence often arrives per leg (rpm); double it to steps per minute.
  const cadPos = cad.map(num).filter((v) => v != null && v > 0).sort((x, y) => x - y);
  const cadScale = cadPos.length && cadPos[Math.floor(cadPos.length / 2)] < 120 ? 2 : 1;
  const step = Math.max(1, n / max);
  const mean = (a, from, to, positive = true) => { let sum = 0; let c = 0; for (let i = from; i < to; i++) { const v = num(a[i]); if (v != null && (!positive || v > 0)) { sum += v; c++; } } return c ? sum / c : null; };
  const round = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
  const out = [];
  for (let k = 0; k * step < n && out.length < max; k++) {
    const from = Math.floor(k * step); const to = Math.min(n, Math.max(from + 1, Math.floor((k + 1) * step))); const mid = Math.floor((from + to - 1) / 2);
    const la = num(lat[mid]); const lo = num(lng[mid]);
    const okGps = la != null && lo != null && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0);
    const c = mean(cad, from, to);
    out.push({
      km: round(num(dist[to - 1]) != null ? dist[to - 1] / 1000 : null, 3),
      t: num(time[to - 1]),
      hr: round(mean(hr, from, to), 0),
      v: round(mean(vel, from, to), 2),
      lat: okGps ? round(la, 5) : null, lng: okGps ? round(lo, 5) : null,
      alt: round(mean(alt, from, to, false), 1),
      cad: c == null ? null : Math.round(c * cadScale),
      w: round(mean(watts, from, to), 0),
      g: round(mean(grade, from, to, false), 1),
    });
  }
  return out;
}

// HR drift from the full-resolution streams: average HR and speed while moving in the
// first and second halves of the run (by time). Plain numbers, no rating.
export function hrDrift(streams) {
  const list = Array.isArray(streams) ? streams : [];
  const get = (type) => (list.find((x) => x && x.type === type)?.data) || [];
  const hr = get('heartrate'); const vel = get('velocity_smooth'); const time = get('time');
  const n = Math.min(hr.length, vel.length, time.length);
  if (n < 120) return null;
  const end = num(time[n - 1]) || n; const half = end / 2;
  const acc = [{ hr: 0, v: 0, c: 0 }, { hr: 0, v: 0, c: 0 }];
  for (let i = 0; i < n; i++) {
    const h = num(hr[i]); const v = num(vel[i]); const t = num(time[i]) ?? i;
    if (h == null || h <= 0 || v == null || v < 1) continue;
    const a = acc[t < half ? 0 : 1]; a.hr += h; a.v += v; a.c++;
  }
  if (acc[0].c < 30 || acc[1].c < 30) return null;
  const [f, s] = acc.map((a) => ({ hr: a.hr / a.c, v: a.v / a.c }));
  const ef1 = f.v / f.hr; const ef2 = s.v / s.hr;
  const r = (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d;
  return { first: { hr: r(f.hr), pace: r(1000 / f.v) }, second: { hr: r(s.hr), pace: r(1000 / s.v) }, pct: r(((ef1 - ef2) / ef1) * 100, 1) };
}

// HR zones from the activity: Intervals' zone tops (bpm) and seconds in each zone.
export function slimZones(a) {
  const tops = Array.isArray(a?.icu_hr_zones) ? a.icu_hr_zones.map(num).filter((v) => v != null).slice(0, 10) : [];
  const secs = Array.isArray(a?.icu_hr_zone_times) ? a.icu_hr_zone_times.map(num).map((v) => (v == null ? 0 : v)).slice(0, 10) : [];
  return tops.length || secs.length ? { tops, secs } : null;
}

async function activityStreams(env, id, cors) {
  const path = `/activity/${encodeURIComponent(id)}`;
  const [res, act] = await Promise.all([
    intervals(env, `${path}/streams.json?types=latlng,distance,time,heartrate,velocity_smooth,altitude,cadence,watts,grade_smooth`, {}, ROOT),
    intervals(env, path, {}, ROOT).catch(() => null),
  ]);
  if (!res.ok) return json({ error: await upstreamError(res) }, 502, cors);
  const data = await res.json().catch(() => []);
  const detail = act && act.ok ? await act.json().catch(() => null) : null;
  return json({ ok: true, version: WORKER_VERSION, points: slimStreams(data), drift: hrDrift(data), zones: slimZones(detail) }, 200, cors);
}

// ---------------------------------------------------------------------------
// Backup and sync of the app's data (plan, run results, strength progress)
// in a Cloudflare KV namespace bound as SYNC_KV. One record, with a revision
// number so two devices can't silently overwrite each other.
// ---------------------------------------------------------------------------
const SYNC_KEY = 'app-state';
const MAX_SYNC_BYTES = 1_000_000;

async function handleSync(request, env, cors) {
  if (!env.SYNC_KV) return json({ error: 'Sync storage is not set up on the proxy (add a KV binding named SYNC_KV).' }, 501, cors);
  const stored = (await env.SYNC_KV.get(SYNC_KEY, 'json')) || { rev: 0, updatedAt: null, data: null };
  if (request.method === 'GET') return json(stored, 200, cors);
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404, cors);
  const text = await request.text();
  if (text.length > MAX_SYNC_BYTES) return json({ error: 'Backup is too large' }, 413, cors);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'Body must be JSON' }, 400, cors); }
  if (!body || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) return json({ error: 'data must be an object' }, 400, cors);
  if (!Number.isInteger(body.baseRev) || body.baseRev < 0) return json({ error: 'baseRev is required' }, 400, cors);
  if (body.baseRev !== stored.rev && body.force !== true) return json({ error: 'conflict', ...stored }, 409, cors);
  const record = { rev: stored.rev + 1, updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt.slice(0, 40) : new Date().toISOString(), data: body.data };
  await env.SYNC_KV.put(SYNC_KEY, JSON.stringify(record));
  return json({ rev: record.rev, updatedAt: record.updatedAt }, 200, cors);
}

async function handle(request, env) {
  const { headers: cors, originAllowed } = corsHeaders(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: originAllowed ? 204 : 403, headers: cors });
  if (!originAllowed) return json({ error: 'Origin not allowed' }, 403, cors);

  const url = new URL(request.url);
  if (url.pathname === '/health') return json({ ok: true, sync: Boolean(env.SYNC_KV), version: WORKER_VERSION }, 200, cors);
  if (!authorised(request, env)) return json({ error: 'Unauthorised' }, 401, cors);
  if (url.pathname === '/sync') return handleSync(request, env, cors);
  if (!env.INTERVALS_API_KEY) return json({ error: 'Proxy is missing INTERVALS_API_KEY' }, 500, cors);

  if (url.pathname === '/test' && request.method === 'GET') {
    const res = await intervals(env, '');
    if (!res.ok) return json({ error: await upstreamError(res) }, 502, cors);
    const a = await res.json();
    return json({ ok: true, version: WORKER_VERSION, athlete: { id: a.id, name: a.name || a.firstname || '' } }, 200, cors);
  }

  if (url.pathname === '/activities' && request.method === 'GET') return listActivities(env, url, cors);
  if (url.pathname === '/wellness' && request.method === 'GET') return listWellness(env, url, cors);
  const lapPath = url.pathname.match(/^\/activities\/([A-Za-z0-9_-]{1,40})\/laps$/);
  if (lapPath && request.method === 'GET') return activityLaps(env, lapPath[1], cors);
  const streamPath = url.pathname.match(/^\/activities\/([A-Za-z0-9_-]{1,40})\/streams$/);
  if (streamPath && request.method === 'GET') return activityStreams(env, streamPath[1], cors);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Body must be JSON' }, 400, cors); }

  if (url.pathname === '/events' && request.method === 'POST') {
    const list = Array.isArray(body?.items) ? body.items : null;
    if (!list || !list.length || list.length > MAX_EVENTS) return json({ error: `Send 1-${MAX_EVENTS} events` }, 400, cors);
    let items;
    try {
      items = list.map((it) => ({
        event: sanitiseEvent(it?.event),
        id: it?.id == null ? null : validEventId(it.id),
        expect: it?.expect && typeof it.expect === 'object' ? it.expect : null,
        force: it?.force === true,
      }));
    } catch (err) { return json({ error: err.message }, 400, cors); }
    if (new Set(items.map((i) => i.event.external_id)).size !== items.length) return json({ error: 'Duplicate external_id in request' }, 400, cors);
    return json({ ok: true, results: await upsertEvents(env, items) }, 200, cors);
  }

  if (url.pathname === '/events/delete' && request.method === 'POST') {
    const list = Array.isArray(body?.items) ? body.items : null;
    if (!list || !list.length || list.length > 50) return json({ error: 'Send 1-50 items' }, 400, cors);
    let items;
    try { items = list.map((it) => ({ external_id: validExternalId(it?.external_id), id: it?.id == null ? null : validEventId(it.id) })); } catch (err) { return json({ error: err.message }, 400, cors); }
    return json({ ok: true, results: await deleteEvents(env, items) }, 200, cors);
  }

  return json({ error: 'Not found' }, 404, cors);
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); } catch {
      // Deliberately no details: never log or return the key or headers.
      return json({ error: 'Proxy error' }, 500, corsHeaders(request, env).headers);
    }
  },
};
