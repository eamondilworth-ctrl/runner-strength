import test from 'node:test';
import assert from 'node:assert/strict';
import { smooth, routeShape, lineChart, pointAt, readout, routeSvg, chartsHtml, routeLatLngs, paceOf } from '../planner/trace.js';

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
