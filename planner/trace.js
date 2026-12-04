// Route map and pace / heart-rate charts for a completed run, drawn as inline SVG
// from the thinned points the Worker returns: [{ km, t, hr, v, lat, lng }].

const W = 320;
const fmtPace = (sec) => { const s = Math.round(sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const paceOf = (v) => (v != null && v >= 1 ? 1000 / v : null); // m/s → s/km; slower than 16:40/km counts as stopped

// GPS trace scaled into a box, north up. Returns null when there's no usable GPS.
export function routeShape(points, w = W, h = 170, pad = 10) {
  const gps = (points || []).filter((p) => p.lat != null && p.lng != null);
  if (gps.length < 2) return null;
  const midLat = gps.reduce((s, p) => s + p.lat, 0) / gps.length;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const xs = gps.map((p) => p.lng * kx); const ys = gps.map((p) => p.lat);
  const minX = Math.min(...xs); const maxX = Math.max(...xs); const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY) || 1e-6;
  const scale = Math.min((w - pad * 2) / Math.max(maxX - minX, span * 0.02), (h - pad * 2) / Math.max(maxY - minY, span * 0.02));
  const ox = (w - (maxX - minX) * scale) / 2; const oy = (h - (maxY - minY) * scale) / 2;
  const pts = gps.map((p, i) => [Math.round((ox + (xs[i] - minX) * scale) * 10) / 10, Math.round((oy + (maxY - ys[i]) * scale) * 10) / 10]);
  return { w, h, d: `M${pts.map((q) => q.join(' ')).join('L')}`, start: pts[0], end: pts[pts.length - 1] };
}

// Robust range: ignore the odd spike so one GPS glitch doesn't flatten the line.
function range(values) {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  const lo = v[Math.floor(v.length * 0.03)]; const hi = v[Math.min(v.length - 1, Math.ceil(v.length * 0.97) - 1)];
  const padv = Math.max((hi - lo) * 0.1, 1);
  return [lo - padv, hi + padv];
}

// Light smoothing: a centred moving average that keeps gaps (stops) as gaps.
export function smooth(values, half = 2) {
  return values.map((v, i) => {
    if (v == null) return null;
    let sum = 0; let n = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(values.length - 1, i + half); j++) if (values[j] != null) { sum += values[j]; n++; }
    return sum / n;
  });
}

// Round tick steps: pace in 15 s / 30 s / 1 min, heart rate in 5 / 10 / 20 bpm.
function ticks(lo, hi, steps, target = 6) {
  const step = steps.find((st) => (hi - lo) / st <= target) || steps[steps.length - 1];
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

// One line chart (single series, one axis). invert: smaller values plot higher (pace).
export function lineChart(points, key, { invert = false, h = 150 } = {}) {
  const xs = (points || []).map((p, i) => (p.km != null ? p.km : i));
  const raw = (points || []).map((p) => (key === 'pace' ? paceOf(p.v) : p[key] ?? null));
  if (raw.filter((y) => y != null).length < 2) return null;
  const ys = smooth(raw);
  const [lo, hi] = range(ys);
  const x0 = 38; const x1 = W - 8; const y0 = 8; const y1 = h - 20;
  const maxX = xs[xs.length - 1] || 1;
  const sx = (x) => x0 + (x / maxX) * (x1 - x0);
  const sy = (y) => { const c = Math.min(hi, Math.max(lo, y)); const f = (c - lo) / (hi - lo); return invert ? y0 + f * (y1 - y0) : y1 - f * (y1 - y0); };
  let d = ''; let pen = false;
  ys.forEach((y, i) => { if (y == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${sx(xs[i]).toFixed(1)} ${sy(y).toFixed(1)}`; pen = true; });
  const label = (y) => (key === 'pace' ? fmtPace(y) : String(Math.round(y)));
  const yTicks = ticks(lo, hi, key === 'pace' ? [15, 30, 60, 120] : [5, 10, 20, 40]);
  const grid = yTicks.map((v) => `<line class="grid" x1="${x0}" x2="${x1}" y1="${sy(v).toFixed(1)}" y2="${sy(v).toFixed(1)}"/><text x="${x0 - 5}" y="${(sy(v) + 3.5).toFixed(1)}" text-anchor="end">${label(v)}</text>`).join('');
  const kmStep = maxX > 24 ? 5 : maxX > 12 ? 2 : 1;
  const kms = []; for (let k = kmStep; k < maxX - kmStep * 0.3; k += kmStep) kms.push(k);
  const kmGrid = kms.map((k) => `<line class="grid v" x1="${sx(k).toFixed(1)}" x2="${sx(k).toFixed(1)}" y1="${y0}" y2="${y1}"/><text x="${sx(k).toFixed(1)}" y="${h - 6}" text-anchor="middle">${k}</text>`).join('');
  const valid = raw.filter((y) => y != null);
  // Average pace is distance over time, so average the speeds rather than the paces.
  const avg = key === 'pace' ? paceOf(points.map((p) => p.v).filter((v) => v != null && v >= 1).reduce((s, v, _, arr) => s + v / arr.length, 0)) : valid.reduce((s, v) => s + v, 0) / valid.length;
  const avgY = avg != null ? sy(avg).toFixed(1) : null;
  const avgLine = avgY ? `<line class="avg" x1="${x0}" x2="${x1}" y1="${avgY}" y2="${avgY}"/><text class="avg-label" x="${x1 - 2}" y="${(Number(avgY) - 4).toFixed(1)}" text-anchor="end">avg ${label(avg)}</text>` : '';
  return { h, x0, x1, maxX, avg, svg: `${grid}${kmGrid}<line class="axis" x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}"/>
    <text x="${x0 - 4}" y="${h - 6}" text-anchor="start">0 km</text>
    <path class="line" d="${d}"/>${avgLine}` };
}

// The point nearest a fraction (0..1) along the run, for the scrub readout.
export function pointAt(points, frac) {
  if (!points?.length) return null;
  const maxX = points[points.length - 1].km || points.length - 1;
  const target = Math.min(1, Math.max(0, frac)) * maxX;
  let best = points[0]; let bestD = Infinity;
  points.forEach((p, i) => { const x = p.km != null ? p.km : i; const dd = Math.abs(x - target); if (dd < bestD) { bestD = dd; best = p; } });
  return best;
}

export function readout(p) {
  if (!p) return '';
  const pace = paceOf(p.v);
  return [p.km != null ? `${p.km.toFixed(2)} km` : '', pace ? `${fmtPace(pace)} /km` : '', p.hr ? `${p.hr} bpm` : ''].filter(Boolean).join(' · ');
}

// SVG trace with no background: the offline fallback for the Map tab.
export function routeSvg(points) {
  const route = routeShape(points);
  if (!route) return '';
  return `<svg class="trace-map" viewBox="0 0 ${route.w} ${route.h}" role="img" aria-label="Route map"><path class="route" d="${route.d}"/><circle class="end" cx="${route.end[0]}" cy="${route.end[1]}" r="5"/><circle class="start" cx="${route.start[0]}" cy="${route.start[1]}" r="5"/></svg>`;
}

// GPS points for the street map, [[lat, lng], ...].
export const routeLatLngs = (points) => (points || []).filter((p) => p.lat != null && p.lng != null).map((p) => [p.lat, p.lng]);

// Pace and heart rate charts that share one scrub line.
export function chartsHtml(points) {
  const pace = lineChart(points, 'pace', { invert: true });
  const hr = lineChart(points, 'hr');
  const first = pace || hr;
  if (!first) return '';
  const chart = (c, title, cls) => (c ? `<figure class="trace-chart ${cls}"><figcaption>${title}</figcaption><svg viewBox="0 0 ${W} ${c.h}" role="img" aria-label="${title} over the run">${c.svg}<line class="scrub" x1="0" x2="0" y1="6" y2="${c.h - 20}" visibility="hidden"/></svg></figure>` : '');
  return `<div class="trace-charts" data-x0="${first.x0}" data-x1="${first.x1}" data-w="${W}">
      <p class="trace-readout" aria-live="polite">Touch a chart to see pace and heart rate at that point</p>
      ${chart(pace, 'Pace · min/km', 'pace')}${chart(hr, 'Heart rate · bpm', 'hr')}
    </div>`;
}
