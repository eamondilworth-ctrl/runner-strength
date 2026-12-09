import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';
import { createSync, SYNC_KEYS, syncProblem } from '../planner/sync.js';

const PASS = 'sync-passcode-123456';
const ORIGIN = 'https://eamondilworth-ctrl.github.io';
const makeKV = () => { const m = new Map(); return { m, get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v); } }; };
const makeEnv = (kv) => ({ APP_PASSCODE: PASS, ALLOWED_ORIGINS: ORIGIN, SYNC_KV: kv });
const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const deviceFetch = (env) => async (url, init) => worker.fetch(new Request(url, { ...init, headers: { ...init.headers, Origin: ORIGIN } }), env);
const device = (env, opts = {}) => {
  const st = storage(); let applied = 0;
  const s = createSync({ endpoint: 'https://proxy.test', storage: st, fetchImpl: deviceFetch(env), passcode: () => opts.pass ?? PASS, onRemoteApplied: () => { applied += 1; }, canApply: opts.canApply });
  return { st, s, applied: () => applied };
};
const PLAN = SYNC_KEYS[0]; const STRENGTH = SYNC_KEYS[1];

test('worker sync needs the passcode and a KV binding', async () => {
  const env = makeEnv(makeKV());
  const r1 = await worker.fetch(new Request('https://p/sync', { headers: { Origin: ORIGIN, Authorization: 'Bearer nope' } }), env);
  assert.equal(r1.status, 401);
  const r2 = await worker.fetch(new Request('https://p/sync', { headers: { Origin: ORIGIN, Authorization: `Bearer ${PASS}` } }), { ...env, SYNC_KV: undefined });
  assert.equal(r2.status, 501);
});

test('worker refuses a stale revision unless forced', async () => {
  const env = makeEnv(makeKV());
  const post = (body) => worker.fetch(new Request('https://p/sync', { method: 'POST', headers: { Origin: ORIGIN, Authorization: `Bearer ${PASS}` }, body: JSON.stringify(body) }), env);
  assert.equal((await post({ baseRev: 0, data: { a: '1' } })).status, 200);
  const stale = await post({ baseRev: 0, data: { a: '2' } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).data.a, '1');
  assert.equal((await post({ baseRev: 0, data: { a: '3' }, force: true })).status, 200);
});

test('existing phone data is backed up, then restored on a fresh install', async () => {
  const env = makeEnv(makeKV());
  const phone = device(env);
  phone.st.setItem(PLAN, '{"sessions":{"x":1}}'); phone.st.setItem(STRENGTH, '{"week":5}');
  assert.equal(await phone.s.syncNow(), 'pushed');
  const reinstall = device(env);
  assert.equal(await reinstall.s.syncNow(), 'pulled');
  assert.equal(reinstall.st.getItem(PLAN), '{"sessions":{"x":1}}');
  assert.equal(reinstall.st.getItem(STRENGTH), '{"week":5}');
  assert.equal(reinstall.applied(), 1);
});

test('a blank device that backed up first does not wipe a fuller phone', async () => {
  const env = makeEnv(makeKV());
  const computer = device(env); computer.st.setItem(PLAN, '{"sessions":{}}');
  assert.equal(await computer.s.syncNow(), 'pushed');
  const phone = device(env); phone.st.setItem(PLAN, '{"sessions":{"a":1,"b":2}}'); phone.st.setItem(STRENGTH, '{"log":[1,2]}');
  assert.equal(await phone.s.syncNow(), 'pushed');
  assert.equal(phone.st.getItem(PLAN), '{"sessions":{"a":1,"b":2}}');
  assert.equal(await computer.s.syncNow(), 'pulled');
  assert.equal(computer.st.getItem(PLAN), '{"sessions":{"a":1,"b":2}}');
});

test('a never-synced device never overwrites the cloud copy', async () => {
  const env = makeEnv(makeKV());
  const phone = device(env);
  phone.st.setItem(PLAN, 'REAL PLAN'); await phone.s.syncNow();
  const fresh = device(env);
  fresh.st.setItem(PLAN, 'empty new install'); fresh.s.markDirty();
  assert.equal(await fresh.s.syncNow(), 'pulled');
  assert.equal(fresh.st.getItem(PLAN), 'REAL PLAN');
});

test('edit on the computer shows up on the phone', async () => {
  const env = makeEnv(makeKV());
  const phone = device(env); phone.st.setItem(PLAN, 'v1'); await phone.s.syncNow();
  const computer = device(env); await computer.s.syncNow();
  computer.st.setItem(PLAN, 'v2 from computer'); computer.s.markDirty();
  assert.equal(await computer.s.syncNow(), 'pushed');
  assert.equal(await phone.s.syncNow(), 'pulled');
  assert.equal(phone.st.getItem(PLAN), 'v2 from computer');
  // and back again
  phone.st.setItem(PLAN, 'v3 from phone'); phone.s.markDirty();
  await phone.s.syncNow(); await computer.s.syncNow();
  assert.equal(computer.st.getItem(PLAN), 'v3 from phone');
});

test('when both changed, the newer save wins', async () => {
  const env = makeEnv(makeKV());
  const a = device(env); a.st.setItem(PLAN, 'base'); await a.s.syncNow();
  const b = device(env); await b.s.syncNow();
  a.st.setItem(PLAN, 'older edit on A'); a.s.markDirty();
  await new Promise((r) => setTimeout(r, 5));
  b.st.setItem(PLAN, 'newer edit on B'); b.s.markDirty();
  await b.s.syncNow();      // B pushes first
  await a.s.syncNow();      // A's edit is older: A takes B's
  assert.equal(a.st.getItem(PLAN), 'newer edit on B');
});

test('no remote data is applied mid-workout; wrong passcode reports an error', async () => {
  const env = makeEnv(makeKV());
  const a = device(env); a.st.setItem(PLAN, 'x'); await a.s.syncNow();
  const busy = device(env, { canApply: () => false });
  assert.equal(await busy.s.syncNow(), 'deferred');
  assert.equal(busy.st.getItem(PLAN), null);
  const wrong = device(env, { pass: 'wrong-passcode-xxxxx' });
  assert.equal(await wrong.s.syncNow(), 'error');
  assert.match(wrong.s.status().error, /Passcode/);
});

test('only real sync problems are flagged, not being offline', () => {
  assert.equal(syncProblem({ state: 'synced' }), null);
  assert.equal(syncProblem({ state: 'error', error: 'Failed to fetch' }), null);
  assert.equal(syncProblem({ state: 'error', error: 'Load failed' }), null);
  assert.equal(syncProblem({ state: 'error', error: 'Backup is too large' }), 'Backup is too large');
  assert.equal(syncProblem({ state: 'error', error: 'Passcode not accepted' }), 'Passcode not accepted');
});
