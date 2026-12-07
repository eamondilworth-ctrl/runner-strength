// Route map and per-run charts for a completed run, drawn as inline SVG from the
// thinned points the Worker returns: [{ km, t, hr, v, lat, lng, alt, cad, w, g }].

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
function range(values, minPad = 1) {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  const lo = v[Math.floor(v.length * 0.03)]; const hi = v[Math.min(v.length - 1, Math.ceil(v.length * 0.97) - 1)];
  const padv = Math.max((hi - lo) * 0.1, minPad);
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

// Grade-adjusted pace: how much harder (>1) or easier (<1) a slope is than flat running.
// Shaped like Strava's data-driven GAP model (strava-engineering "An improved GAP model"):
// easiest at about -9% (0.88), back to flat effort at -18%, steeper both ways costs more.
// Minetti's lab curve, used before, made gentle downhills look about twice as easy as they
// run, which threw GAP well away from the actual pace.
export function gapFactor(grade) {
  const g = Math.max(-0.3, Math.min(0.3, grade));
  return 0.88 + (0.12 / 0.0081) * (g + 0.09) ** 2; // 1 on the flat, 0.88 at -9%, 1 again at -18%
}

// Grade at each point from the (lightly smoothed) elevation over neighbouring points, so it
// agrees with the elevation the run reports. Intervals' grade stream is the fallback.
export function grades(points) {
  const pts = points || [];
  const alt = smooth(pts.map((p) => (p.alt != null ? p.alt : null)), 2);
  return pts.map((p, i) => {
    for (let w = 2; w <= 6; w += 2) {
      const ia = Math.max(0, i - w); const ib = Math.min(pts.length - 1, i + w);
      const dk = (pts[ib].km ?? 0) - (pts[ia].km ?? 0);
      if (alt[ia] != null && alt[ib] != null && dk >= 0.03) return Math.max(-0.3, Math.min(0.3, (alt[ib] - alt[ia]) / (dk * 1000)));
    }
    return p.g != null ? p.g / 100 : null;
  });
}

// Per-point values for every chart.
export function enrich(points) {
  const pts = points || [];
  const gs = grades(pts);
  return pts.map((p, i) => {
    const g = gs[i];
    const pace = paceOf(p.v);
    return {
      ...p,
      pace,
      gap: pace && g != null ? pace / gapFactor(g) : null,
      stride: p.v != null && p.v >= 1 && p.cad ? Math.round((p.v / (p.cad / 60)) * 100) / 100 : null,
      grade: g,
    };
  });
}

// GAP over a stretch: its time over the flat-equivalent distance (each bit of distance
// weighted by how hard its slope is). Flat ground gives exactly the actual pace.
export function stretchGap(pts, pace) {
  let d = 0; let eq = 0;
  for (let i = 1; i < pts.length; i++) {
    const dk = (pts[i].km ?? 0) - (pts[i - 1].km ?? 0);
    const g = pts[i].grade ?? pts[i - 1].grade;
    if (!(dk > 0) || g == null) continue;
    d += dk; eq += dk * gapFactor(g);
  }
  return d > 0 && pace ? pace / (eq / d) : null;
}

// HR drift only means something on a steady aerobic run: easy, recovery and long runs, or an
// unplanned run with no recovery laps and an even pace. Intervals, tempo and strides skew it.
export const STEADY_KINDS = ['easy', 'recovery', 'long'];
export function steadyRun({ kind = null, laps = [], points = null } = {}) {
  if (kind && kind !== 'custom') return STEADY_KINDS.includes(kind);
  if ((laps || []).some((l) => /^(recovery|rest)$/i.test(l?.type || ''))) return false;
  const v = smooth((points || []).map((p) => (p.v != null && p.v >= 1 ? p.v : null)), 2).filter((x) => x != null);
  if (v.length < 20) return !kind; // unplanned with no streams: trust the laps
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return sd / mean < 0.12;
}

// Chart definitions: what to draw, how to label it, and tick steps.
export const METRICS = {
  pace: { title: 'Pace · min/km', fmt: (y) => fmtPace(y), steps: [15, 30, 60, 120], invert: true, cls: 'pace' },
  hr: { title: 'Heart rate · bpm', fmt: (y) => String(Math.round(y)), steps: [5, 10, 20, 40], cls: 'hr' },
  alt: { title: 'Elevation · m', fmt: (y) => String(Math.round(y)), steps: [2, 5, 10, 20, 50, 100, 200], cls: 'alt', area: true, minPad: 3 },
  cad: { title: 'Cadence · steps/min', fmt: (y) => String(Math.round(y)), steps: [2, 5, 10, 20], cls: 'cad' },
  stride: { title: 'Stride length · m', fmt: (y) => y.toFixed(2), steps: [0.02, 0.05, 0.1, 0.2], cls: 'stride', minPad: 0.04 },
  w: { title: 'Power · W', fmt: (y) => String(Math.round(y)), steps: [10, 20, 25, 50, 100], cls: 'power' },
};

// One chart, one axis. `second` draws a dashed companion series in the same units (GAP on pace).
export function lineChart(points, key, { invert, h = 150, second = null } = {}) {
  const m = METRICS[key] || { fmt: (y) => String(Math.round(y)), steps: [5, 10, 20, 40] };
  const inv = invert ?? Boolean(m.invert);
  const pts = (points || []).map((p) => (p.pace === undefined ? enrich([p])[0] : p));
  const xs = pts.map((p, i) => (p.km != null ? p.km : i));
  const raw = pts.map((p) => p[key] ?? null);
  if (raw.filter((y) => y != null).length < 2) return null;
  const ys = smooth(raw);
  const ys2 = second ? smooth(pts.map((p) => p[second] ?? null), 4) : null; // GAP rides on noisy grade, so smooth it more
  const [lo, hi] = range([...ys, ...(ys2 || [])], m.minPad ?? 1);
  const x0 = 38; const x1 = W - 8; const y0 = 8; const y1 = h - 20;
  const maxX = xs[xs.length - 1] || 1;
  const sx = (x) => x0 + (x / maxX) * (x1 - x0);
  const sy = (y) => { const c = Math.min(hi, Math.max(lo, y)); const f = (c - lo) / (hi - lo); return inv ? y0 + f * (y1 - y0) : y1 - f * (y1 - y0); };
  const path = (vals) => { let d = ''; let pen = false; vals.forEach((y, i) => { if (y == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${sx(xs[i]).toFixed(1)} ${sy(y).toFixed(1)}`; pen = true; }); return d; };
  const d = path(ys);
  const yTicks = ticks(lo, hi, m.steps);
  const grid = yTicks.map((v) => `<line class="grid" x1="${x0}" x2="${x1}" y1="${sy(v).toFixed(1)}" y2="${sy(v).toFixed(1)}"/><text x="${x0 - 5}" y="${(sy(v) + 3.5).toFixed(1)}" text-anchor="end">${m.fmt(v)}</text>`).join('');
  const kmStep = maxX > 24 ? 5 : maxX > 12 ? 2 : 1;
  const kms = []; for (let k = kmStep; k < maxX - kmStep * 0.3; k += kmStep) kms.push(k);
  const kmGrid = kms.map((k) => `<line class="grid v" x1="${sx(k).toFixed(1)}" x2="${sx(k).toFixed(1)}" y1="${y0}" y2="${y1}"/><text x="${sx(k).toFixed(1)}" y="${h - 6}" text-anchor="middle">${k}</text>`).join('');
  const valid = raw.filter((y) => y != null);
  // Average pace is distance over time, so average the speeds rather than the paces.
  const speeds = pts.map((p) => p.v).filter((v) => v != null && v >= 1);
  const avg = key === 'pace' ? (speeds.length ? paceOf(speeds.reduce((s2, v) => s2 + v, 0) / speeds.length) : null) : valid.reduce((s2, v) => s2 + v, 0) / valid.length;
  const showAvg = key !== 'alt' && avg != null;
  const avgY = showAvg ? sy(avg).toFixed(1) : null;
  const avgLine = avgY ? `<line class="avg" x1="${x0}" x2="${x1}" y1="${avgY}" y2="${avgY}"/><text class="avg-label" x="${x1 - 2}" y="${(Number(avgY) - 4).toFixed(1)}" text-anchor="end">avg ${m.fmt(avg)}</text>` : '';
  // Elevation is filled down to the axis; the run's total climb goes in the corner.
  let area = '';
  if (m.area) {
    const first = ys.findIndex((y) => y != null); let last = ys.length - 1; while (last > 0 && ys[last] == null) last--;
    area = `<path class="area" d="${d}L${sx(xs[last]).toFixed(1)} ${y1}L${sx(xs[first]).toFixed(1)} ${y1}Z"/>`;
  }
  const d2 = ys2 ? `<path class="line second" d="${path(ys2)}"/>` : '';
  return { h, x0, x1, maxX, avg, svg: `${grid}${kmGrid}<line class="axis" x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}"/>
    <text x="${x0 - 4}" y="${h - 6}" text-anchor="start">0 km</text>
    ${area}${d2}<path class="line" d="${d}"/>${avgLine}` };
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
  const e = p.pace === undefined ? enrich([p])[0] : p;
  return [
    e.km != null ? `${e.km.toFixed(2)} km` : '',
    e.pace ? `${fmtPace(e.pace)} /km` : '',
    e.gap && Math.abs(e.gap - e.pace) >= 3 ? `GAP ${fmtPace(e.gap)}` : '',
    e.hr ? `${e.hr} bpm` : '',
    e.alt != null ? `${Math.round(e.alt)} m` : '',
    e.cad ? `${e.cad} spm` : '',
    e.w ? `${e.w} W` : '',
  ].filter(Boolean).join(' · ');
}

// SVG trace with no background: the offline fallback for the Map tab.
export function routeSvg(points) {
  const route = routeShape(points);
  if (!route) return '';
  return `<svg class="trace-map" viewBox="0 0 ${route.w} ${route.h}" role="img" aria-label="Route map"><path class="route" d="${route.d}"/><circle class="end" cx="${route.end[0]}" cy="${route.end[1]}" r="5"/><circle class="start" cx="${route.start[0]}" cy="${route.start[1]}" r="5"/></svg>`;
}

// GPS points for the street map, [[lat, lng], ...].
export const routeLatLngs = (points) => (points || []).filter((p) => p.lat != null && p.lng != null).map((p) => [p.lat, p.lng]);

const fmtMin = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

// Time in each heart-rate zone as one stacked bar plus a labelled row per zone.
export function zonesHtml(zones) {
  const secs = zones?.secs || [];
  const total = secs.reduce((s2, v) => s2 + v, 0);
  if (!total) return '';
  const tops = zones.tops || [];
  const n = secs.length;
  const bar = secs.map((v, i) => (v ? `<i class="z z${Math.min(i + 1, 7)}" style="width:${((v / total) * 100).toFixed(2)}%"></i>` : '')).join('');
  const rows = secs.map((v, i) => {
    const range = tops[i] != null ? (i === 0 ? `< ${tops[0] + 1}` : `${tops[i - 1] + 1}–${tops[i]}`) : tops[i - 1] != null ? `${tops[i - 1] + 1}+` : '';
    return `<div class="zone-row"><span class="zone-name"><i class="z z${Math.min(i + 1, 7)}"></i>Z${i + 1}</span><span class="zone-bpm">${range ? `${range} bpm` : ''}</span><span class="zone-bar"><i class="z z${Math.min(i + 1, 7)}" style="width:${((v / total) * 100).toFixed(1)}%"></i></span><strong>${fmtMin(v)}</strong><small>${Math.round((v / total) * 100)}%</small></div>`;
  }).slice(0, n).join('');
  return `<figure class="trace-chart zones"><figcaption>Time in heart-rate zones</figcaption><div class="zone-stack" aria-hidden="true">${bar}</div>${rows}</figure>`;
}

// First half against second half: heart rate and pace, and how much heart rate rose for the pace.
export function driftHtml(drift) {
  if (!drift) return '';
  const sign = drift.pct > 0 ? '+' : drift.pct < 0 ? '−' : '';
  return `<figure class="trace-chart drift"><figcaption>Heart-rate drift</figcaption>
    <div class="drift-grid">
      <div><span>First half</span><strong>${drift.first.hr} bpm</strong><small>${fmtPace(drift.first.pace)} /km</small></div>
      <div><span>Second half</span><strong>${drift.second.hr} bpm</strong><small>${fmtPace(drift.second.pace)} /km</small></div>
      <div><span>Drift</span><strong>${sign}${Math.abs(drift.pct).toFixed(1)}%</strong><small>heart rate per pace</small></div>
    </div></figure>`;
}

// Every chart the run has data for, stacked, sharing one scrub line.
export function chartsHtml(points, extra = {}) {
  const pts = enrich(points);
  const hasGap = pts.some((p) => p.gap != null && p.pace != null && Math.abs(p.gap - p.pace) > 2);
  const charts = [
    ['pace', lineChart(pts, 'pace', { second: hasGap ? 'gap' : null }), hasGap ? '<span class="legend"><i class="solid"></i>Pace <i class="dashed"></i>Grade-adjusted (GAP)</span>' : ''],
    ['hr', lineChart(pts, 'hr', { h: 140 })],
    ['alt', lineChart(pts, 'alt', { h: 110 })],
    ['cad', lineChart(pts, 'cad', { h: 120 })],
    ['stride', lineChart(pts, 'stride', { h: 120 })],
    ['w', lineChart(pts, 'w', { h: 120 })],
  ].filter(([, c]) => c);
  const zones = zonesHtml(extra.zones); const drift = driftHtml(extra.drift);
  if (!charts.length && !zones && !drift) return '';
  const first = charts[0]?.[1];
  const chart = ([key, c, legend = '']) => `<figure class="trace-chart ${METRICS[key].cls}"><figcaption>${METRICS[key].title}${legend}</figcaption><svg viewBox="0 0 ${W} ${c.h}" role="img" aria-label="${METRICS[key].title} over the run">${c.svg}<line class="scrub" x1="0" x2="0" y1="6" y2="${c.h - 20}" visibility="hidden"/></svg></figure>`;
  return `<div class="trace-charts" ${first ? `data-x0="${first.x0}" data-x1="${first.x1}" data-w="${W}"` : ''}>
      ${first ? '<p class="trace-readout" aria-live="polite">Touch a chart to see the numbers at that point</p>' : ''}
      ${charts.map(chart).join('')}${zones}${drift}
    </div>`;
}
