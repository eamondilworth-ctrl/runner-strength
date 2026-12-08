// Browser client for the Intervals.icu proxy (see worker/). The Intervals API
// key never reaches the browser: the app only knows the proxy URL and a
// separate app passcode that the proxy checks. The passcode can be changed at
// any time on the proxy, and only lets the app manage its own run workouts.

const TOKEN_KEY = 'runner-strength-proxy-passcode';

export function getPasscode() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
export function setPasscode(value) {
  try { if (value) localStorage.setItem(TOKEN_KEY, value); else localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

export class ProxyError extends Error {}

async function call(endpoint, path, { method = 'GET', body, fetchImpl = fetch, passcode = getPasscode(), timeoutMs = 20000 } = {}) {
  if (!endpoint) throw new ProxyError('Add the proxy URL in Intervals settings first.');
  if (!passcode) throw new ProxyError('Add the app passcode in Intervals settings first.');
  const url = `${endpoint.replace(/\/+$/, '')}${path}`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${passcode}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller?.signal,
    });
  } catch (err) {
    throw new ProxyError(err?.name === 'AbortError' ? 'The request timed out. Check your connection and try again.' : 'Could not reach the proxy. Check your connection and the proxy URL.');
  } finally { if (timer) clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = data?.error || `Proxy returned ${res.status}`;
    throw new ProxyError(res.status === 401 ? 'The app passcode was not accepted.' : msg);
  }
  return data;
}

export const testConnection = (endpoint, opts) => call(endpoint, '/test', opts);

// items: [{ event, id?, expect?, force? }].
// Returns { results: [{ external_id, status: 'sent' | 'conflict' | 'error', id, error, remote }] }.
export const sendEvents = (endpoint, items, opts) => call(endpoint, '/events', { ...opts, method: 'POST', body: { items } });

// items: [{ external_id, id? }]. Removes only this app's events.
export const deleteEvents = (endpoint, items, opts) => call(endpoint, '/events/delete', { ...opts, method: 'POST', body: { items } });

// Read-only: completed runs between two dates (YYYY-MM-DD), and one run's splits.
export const fetchActivities = (endpoint, oldest, newest, opts) => call(endpoint, `/activities?oldest=${oldest}&newest=${newest}`, opts);
export const fetchStreams = (endpoint, id, opts) => call(endpoint, `/activities/${encodeURIComponent(id)}/streams`, opts);
// Read-only: daily sleep, HRV and resting HR (Intervals wellness) between two dates.
export const fetchWellness = (endpoint, oldest, newest, opts) => call(endpoint, `/wellness?oldest=${oldest}&newest=${newest}`, opts);
export const fetchLaps = (endpoint, id, opts) => call(endpoint, `/activities/${encodeURIComponent(id)}/laps`, opts);
