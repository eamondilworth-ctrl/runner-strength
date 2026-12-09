// Backup and sync of the app's data through the Worker (GET/POST /sync).
// The passcode works as the login: the same passcode on any device or a new
// install brings back the plan, run results and strength progress.
//
// Rules, kept simple for one person on a few devices:
// - A device that has never synced takes the cloud copy if there is one.
// - Otherwise the newer of "my unsent changes" and "the cloud copy" wins.
// - Every save is checked against the cloud revision, so an out-of-date
//   device can't overwrite newer data without comparing first.

import { getPasscode } from './intervals.js';

export const SYNC_KEYS = ['runner-strength-planner-v1', 'runner-strength-progress-v1'];
const META_KEY = 'runner-strength-sync-meta';
const BACKUP_KEY = 'runner-strength-sync-backup';

// Rough amount of real content: planned sessions, strength log and ticks.
export function contentSize(data) {
  let n = 0;
  try { n += Object.keys(JSON.parse(data?.[SYNC_KEYS[0]] || '{}').sessions || {}).length; } catch { /* ignore */ }
  try {
    const s = JSON.parse(data?.[SYNC_KEYS[1]] || '{}');
    n += (Array.isArray(s.log) ? s.log.length : 0) + Object.keys(s.completed || {}).length;
  } catch { /* ignore */ }
  return n;
}

// A sync error worth showing on Home: not just being offline or on a weak
// signal (those fix themselves), but e.g. a refused passcode or a backup the
// Worker won't take.
export function syncProblem(status) {
  if (status?.state !== 'error') return null;
  const e = String(status.error || '');
  return /fetch|network|load failed|offline|abort|timed? ?out/i.test(e) ? null : e || 'unknown error';
}

export function createSync({ endpoint, storage = globalThis.localStorage, fetchImpl = (...a) => fetch(...a), passcode = getPasscode, onRemoteApplied, canApply = () => true, onStatus = () => {} }) {
  let timer = null;
  let busy = null;
  const status = { state: 'idle', at: null, error: null };

  const readMeta = () => { try { return JSON.parse(storage.getItem(META_KEY) || '{}'); } catch { return {}; } };
  const writeMeta = (m) => { try { storage.setItem(META_KEY, JSON.stringify(m)); } catch { /* ignore */ } };
  const set = (state, error = null) => { status.state = state; status.error = error; if (state === 'synced') status.at = new Date().toISOString(); onStatus({ ...status }); };

  function snapshot() {
    const data = {};
    for (const k of SYNC_KEYS) { const v = storage.getItem(k); if (v != null) data[k] = v; }
    return data;
  }
  function apply(data) {
    for (const k of SYNC_KEYS) {
      if (data && typeof data[k] === 'string') storage.setItem(k, data[k]);
    }
  }
  const url = () => `${(typeof endpoint === 'function' ? endpoint() : endpoint).replace(/\/+$/, '')}/sync`;
  const enabled = () => Boolean((typeof endpoint === 'function' ? endpoint() : endpoint) && passcode());

  async function request(method, body) {
    const res = await fetchImpl(url(), {
      method,
      headers: { Authorization: `Bearer ${passcode()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, ok: res.ok, data };
  }

  async function push(force = false) {
    const meta = readMeta();
    const updatedAt = meta.localAt || new Date().toISOString();
    const r = await request('POST', { baseRev: meta.rev || 0, updatedAt, data: snapshot(), force });
    if (r.ok) { writeMeta({ ...meta, rev: r.data.rev, dirty: false, remoteAt: r.data.updatedAt }); return 'pushed'; }
    if (r.status === 409) return resolve(r.data);
    throw new Error(r.status === 401 ? 'Passcode not accepted' : r.data?.error || `Sync failed (${r.status})`);
  }

  async function resolve(remote) {
    const meta = readMeta();
    const neverSynced = !meta.rev;
    const remoteHasData = remote && remote.rev > 0 && remote.data;
    if (!remoteHasData) return push(true);
    // A first sync never swaps a fuller local copy for an emptier cloud one
    // (e.g. another device backed up a blank install first).
    const keepLocal = neverSynced && contentSize(snapshot()) > contentSize(remote.data);
    const remoteNewer = !keepLocal && (!meta.dirty || neverSynced || String(remote.updatedAt || '') > String(meta.localAt || ''));
    if (remoteNewer) {
      if (!canApply()) return 'deferred';
      try { storage.setItem(BACKUP_KEY, JSON.stringify({ at: new Date().toISOString(), data: snapshot() })); } catch { /* ignore */ }
      apply(remote.data);
      writeMeta({ ...meta, rev: remote.rev, dirty: false, remoteAt: remote.updatedAt });
      onRemoteApplied?.();
      return 'pulled';
    }
    // My unsent changes are newer: overwrite the cloud copy.
    writeMeta({ ...meta, rev: remote.rev });
    return push(true);
  }

  // Pull, then push any local changes. Safe to call often.
  async function syncNow() {
    if (!enabled()) { set('off'); return 'off'; }
    if (busy) return busy;
    busy = (async () => {
      set('syncing');
      try {
        const r = await request('GET');
        if (!r.ok) throw new Error(r.status === 401 ? 'Passcode not accepted' : r.status === 501 ? 'Sync storage is not set up on the Worker yet' : r.data?.error || `Sync failed (${r.status})`);
        const meta = readMeta();
        let result;
        if (r.data.rev !== (meta.rev || 0)) result = await resolve(r.data);
        else if (!r.data.rev && Object.keys(snapshot()).length) result = await push(); // first backup from this device
        else if (meta.dirty) result = await push();
        else result = 'unchanged';
        set('synced');
        return result;
      } catch (err) {
        set('error', err.message || 'Offline');
        return 'error';
      } finally { busy = null; }
    })();
    return busy;
  }

  // Call after every local save; pushes shortly afterwards.
  function markDirty() {
    const meta = readMeta();
    writeMeta({ ...meta, dirty: true, localAt: new Date().toISOString() });
    if (!enabled()) return;
    clearTimeout(timer);
    timer = setTimeout(() => { syncNow(); }, 1500);
  }

  return { syncNow, markDirty, status: () => ({ ...status }), meta: readMeta, forget: () => writeMeta({}) };
}
