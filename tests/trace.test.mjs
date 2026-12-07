import test from 'node:test';
import assert from 'node:assert/strict';
import { enrich, gapFactor, steadyRun, stretchGap, zonesHtml, driftHtml, smooth, routeShape, lineChart, pointAt, readout, routeSvg, chartsHtml, routeLatLngs, paceOf } from '../planner/trace.js';

const pts = Array.from({ length: 50 }, (_, i) => ({ km: i * 0.1, t: i * 30, hr: 130 + i, v: 3 + (i % 5) * 0.1, lat: -33.9 + i * 0.0005, lng: 151.2 + Math.sin(i / 5) * 0.001 }));

test('route fits the box, north up', () => {
  const r = routeShape(pts, 320, 170);
  assert.ok(r.d.startsWith('M'));
  for (const [x, y] of [r.start, r.end]) { assert.ok(x >= 0 && x <= 320); assert.ok(y >= 0 && y <= 170); }
  assert.ok(r.end[1] < r.start[1], 'heading north goes up the map');
  assert.equal(routeShape(pts.map((p) => ({ ...p, lat: null }))), null, 'no GPS, no map');
});

test('charts: pace inverted, gaps for stops, one series each', () => {
  assert.equal(paceOf(0.5), null);
  assert.equal(Math.round(paceOf(4)), 250);
  const c = lineChart(pts, 'pace', { invert: true });
  assert.match(c.svg, /class="line"/);
  assert.equal(lineChart([{ km: 0, hr: null }], 'hr'), null);
  const stopped = lineChart(pts.map((p, i) => ({ ...p, v: i === 10 ? 0 : p.v })), 'pace', { invert: true });
  assert.equal((stopped.svg.match(/M/g) || []).length >= 2, true, 'a stop breaks the line');
});

test('scrub readout picks the nearest point', () => {
  assert.equal(pointAt(pts, 0), pts[0]);
  assert.equal(pointAt(pts, 1.2), pts[49]);
  const p = pointAt(pts, 2.5 / 4.9);
  assert.equal(p, pts[25]);
  assert.match(readout(p), /2\.50 km · \d:\d\d \/km · 155 bpm/);
  assert.equal(chartsHtml([]), '');
  assert.equal(routeSvg([]), '');
  assert.match(routeSvg(pts), /trace-map/);
  assert.match(chartsHtml(pts), /Pace[\s\S]*Heart rate/);
  assert.equal(routeLatLngs(pts).length, 50);
});

test('charts are labelled: gridline values, km markers, average', () => {
  assert.deepEqual(smooth([1, 2, 3, null, 5], 1), [1.5, 2, 2.5, null, 5]);
  const hr = lineChart(pts, 'hr');
  assert.match(hr.svg, />140</); // 10 bpm gridlines
  assert.match(hr.svg, />1<\/text>[\s\S]*>4<\/text>/); // km markers
  assert.match(hr.svg, /avg 15\d/);
  const pace = lineChart(pts, 'pace', { invert: true });
  assert.match(pace.svg, /avg \d:\d\d/);
});

test('GAP, stride and the extra charts appear only with data', () => {
  assert.equal(gapFactor(0), 1);
  assert.ok(gapFactor(0.05) > 1.1 && gapFactor(0.05) < 1.25, 'gentle uphill costs a bit more');
  assert.ok(Math.abs(gapFactor(-0.09) - 0.88) < 0.001 && Math.abs(gapFactor(-0.18) - 1) < 0.001, 'easiest at -9%, flat effort again at -18%');
  assert.ok(gapFactor(-0.05) > 0.9, 'gentle downhill is only a little easier');
  const hill = pts.map((p, i) => ({ ...p, alt: 20 + i * 2, cad: 170, w: 260 }));
  const e = enrich(hill);
  assert.ok(e[10].gap < e[10].pace, 'uphill: grade-adjusted pace is faster');
  assert.equal(e[10].stride, Math.round((hill[10].v / (170 / 60)) * 100) / 100);
  const html = chartsHtml(hill, { zones: { tops: [130, 145, 155, 165, 175], secs: [60, 600, 900, 300, 0] }, drift: { first: { hr: 140, pace: 330 }, second: { hr: 147, pace: 332 }, pct: 4.8 } });
  for (const t of ['Pace', 'Grade-adjusted', 'Heart rate', 'Elevation', 'Cadence', 'Stride length', 'Power', 'Time in heart-rate zones', 'Heart-rate drift']) assert.ok(html.includes(t), t);
  assert.ok(!chartsHtml(pts).includes('Power'), 'no power data, no power chart');
  assert.match(zonesHtml({ tops: [130, 145], secs: [60, 1140] }), /Z2[\s\S]*131–145 bpm[\s\S]*19 min[\s\S]*95%/);
  assert.match(driftHtml({ first: { hr: 140, pace: 330 }, second: { hr: 147, pace: 332 }, pct: 4.8 }), /\+4\.8%/);
  assert.equal(zonesHtml(null), '');
});

test('steady runs get HR drift; interval sessions do not', () => {
  assert.equal(steadyRun({ kind: 'easy' }), true);
  assert.equal(steadyRun({ kind: 'intervals' }), false);
  assert.equal(steadyRun({ kind: 'strides' }), false);
  const even = Array.from({ length: 60 }, (_, i) => ({ km: i * 0.1, v: 3 + (i % 2) * 0.05 }));
  const reps = Array.from({ length: 60 }, (_, i) => ({ km: i * 0.1, v: Math.floor(i / 6) % 2 ? 4.5 : 2.6 }));
  assert.equal(steadyRun({ points: even }), true);
  assert.equal(steadyRun({ points: reps }), false);
  assert.equal(steadyRun({ laps: [{ type: 'WORK' }, { type: 'RECOVERY' }], points: even }), false);
});

test('stretch GAP: flat equals pace, climbing is faster', () => {
  const flat = enrich(Array.from({ length: 20 }, (_, i) => ({ km: i * 0.05, v: 3.33, alt: 10 })));
  assert.equal(Math.round(stretchGap(flat, 300)), 300);
  const up = enrich(Array.from({ length: 20 }, (_, i) => ({ km: i * 0.05, v: 3.33, alt: 10 + i * 2 }))); // 4%
  const g = stretchGap(up, 300);
  assert.ok(g < 290 && g > 255, `4% climb GAP ${g}`);
});
