// Plain-text summary of one completed run, for sharing to any chat app or email
// (Claude, ChatGPT, Mail…).
// No AI calls happen in the app: this only builds text from data already pulled
// from Intervals.icu. It is about this one run only: no other workouts, weekly load, recovery
// or upcoming runs, because chat apps then talk about the week instead of the run.
// Kept to short lines and simple tables so it pastes well on iPhone.

import { formatDay, secondsText } from './dates.js';
import { formatPace, normalisePace, workoutTotals, STEP_TYPE_NAMES } from './runs.js';
import { enrich, stretchGap, steadyRun } from './trace.js';
import { intervalRows } from './laps.js';

const pace = (sec) => (sec ? `${formatPace(sec)}/km` : '–');
const clock = (sec) => {
  if (!sec) return '–';
  const s = Math.round(sec); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`;
};
const mins = secondsText;

// One readable line per planned step (no Garmin syntax).
function stepText(step) {
  const amount = step.measure?.by === 'distance' ? `${Math.round(step.measure.km * 100) / 100} km` : mins(step.measure?.seconds || 0);
  const p = normalisePace(step.pace);
  const target = p && step.type !== 'rest' ? ` @ ${p.slow === p.fast ? pace(p.slow) : `${formatPace(p.slow)}-${formatPace(p.fast)}/km`}` : '';
  const label = String(step.label || '').trim();
  return `${STEP_TYPE_NAMES[step.type]?.replace(' (work)', '') || step.type} ${amount}${target}${label && !/^(warm ?up|cool ?down|run|rest|recovery)$/i.test(label) ? ` (${label})` : ''}`;
}

export function plannedLines(workout, easyPace = 420) {
  const out = [];
  for (const step of workout?.steps || []) {
    if (step.type === 'repeat') out.push(`- ${step.reps}x [ ${step.steps.map(stepText).join(' + ')} ]${step.skipLastRest ? ' (no rest after last rep)' : ''}`);
    else out.push(`- ${stepText(step)}`);
  }
  const t = workoutTotals(workout || {}, easyPace);
  if (out.length) out.push(`- Total about ${mins(t.seconds)}, ${Math.round(t.km * 10) / 10} km`);
  return out;
}

// Per-km splits from the (thinned) stream points: pace, grade-adjusted pace,
// average HR, power, cadence and elevation change. The last part-km is kept if over 200 m.
export function kmSplits(points) {
  const pts = enrich(points || []).filter((p) => p.km != null && p.t != null);
  if (pts.length < 4) return [];
  const last = pts[pts.length - 1].km;
  const out = [];
  for (let k = 0; k < last; k++) {
    const seg = pts.filter((p) => p.km >= k && p.km <= k + 1);
    if (seg.length < 2) continue;
    const a = seg[0]; const b = seg[seg.length - 1];
    const dk = b.km - a.km;
    if (dk < 0.2) continue;
    const avg = (key) => { const v = seg.map((p) => p[key]).filter((x) => x != null && x > 0); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
    const pc = (b.t - a.t) / dk; const gap = stretchGap(seg, pc);
    out.push({
      km: k + 1, dist: Math.round(dk * 100) / 100, pace: Math.round(pc),
      gap: gap && Math.abs(gap - pc) > 3 ? Math.round(gap) : null,
      hr: avg('hr') ? Math.round(avg('hr')) : null,
      cad: avg('cad') ? Math.round(avg('cad') * (avg('cad') < 120 ? 2 : 1)) : null,
      w: avg('w') ? Math.round(avg('w')) : null,
      elev: a.alt != null && b.alt != null ? Math.round(b.alt - a.alt) : null,
    });
  }
  return out;
}

// Simple fixed-width table; ChatGPT reads it fine and it stays tidy in Notes too.
function table(head, rows) {
  const all = [head, ...rows].map((r) => r.map((c) => String(c ?? '–')));
  const w = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  const line = (r) => r.map((c, i) => c.padEnd(w[i])).join(' | ').trimEnd();
  return [line(all[0]), w.map((n) => '-'.repeat(n)).join('-|-'), ...all.slice(1).map(line)].join('\n');
}

// Average power over the run, each point weighted by the time it covers.
function avgPower(points) {
  let sum = 0; let secs = 0;
  (Array.isArray(points) ? points : []).forEach((p, i, all) => {
    const dt = i ? p.t - all[i - 1].t : p.t;
    if (p.w > 0 && dt > 0) { sum += p.w * dt; secs += dt; }
  });
  return secs ? Math.round(sum / secs) : null;
}

// The session's own goal: the first paragraph of its notes. Longer coaching notes
// often go on to talk about the rest of the week.
function sessionGoal(notes) {
  const first = String(notes || '').trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
  return first.length > 300 ? `${first.slice(0, 300).replace(/\s\S*$/, '')}…` : first;
}

// input: { session, act, points?, extra?: { zones, drift }, planner }
export function runReport({ session: s, act, points = null, extra = {}, planner = {} }) {
  const L = [];
  const km = Array.isArray(points) ? kmSplits(points) : [];
  const power = avgPower(points);
  const climbs = km.some((r) => r.elev != null) || act.elev != null;
  const reads = ['heart rate', power ? 'power' : '', climbs ? 'elevation' : ''].filter(Boolean);
  const readText = reads.length > 1 ? `${reads.slice(0, -1).join(', ')} and ${reads.at(-1)}` : reads[0];
  L.push(`As my running coach, give me feedback on the run below: two short paragraphs in plain words, no tables or bullet lists. First, how I ran it: how the pace held from start to finish${s.unplanned ? '' : ', and whether I did what this session asked for'}. Then what the ${readText} say about the effort, where in the run things changed, and one thing to take from it.`);
  L.push("Look at this run on its own. Don't bring in my other workouts, weekly training, recovery or upcoming runs, even if we've talked about them in this chat. I'll ask if I want more.", '');
  const fb = s.result || {};
  const when = act.start ? new Date(act.start).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '';
  L.push(`RUN: ${act.name || s.run?.name || 'Run'}`);
  L.push(`Date: ${formatDay(act.date || s.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${when ? `, started ${when}` : ''}${act.device ? ` (${act.device})` : ''}`);

  L.push('', 'PLANNED');
  if (s.unplanned) L.push('- Nothing planned (unplanned run)');
  else {
    L.push(`- ${s.run?.name || 'Run'}${s.run?.kind ? ` (type: ${s.run.kind})` : ''}`);
    L.push(...plannedLines(s.run, planner.paces?.easy?.slow));
    const goal = sessionGoal(s.run?.notes);
    if (goal) L.push(`- Goal: ${goal}`);
  }

  L.push('', 'ACTUAL (from watch via Intervals.icu)');
  const stats = [
    ['Distance', act.km != null ? `${Number(act.km).toFixed(2)} km` : null],
    ['Moving time', act.seconds ? clock(act.seconds) : null],
    ['Elapsed time', act.elapsed && act.elapsed - (act.seconds || 0) > 30 ? clock(act.elapsed) : null],
    ['Avg pace', act.pace ? pace(act.pace) : null],
    ['Avg HR', act.avgHr ? `${act.avgHr} bpm` : null],
    ['Max HR', act.maxHr ? `${act.maxHr} bpm` : null],
    ['Avg power', power ? `${power} W` : null],
    ['Elevation gain', act.elev != null ? `${act.elev} m` : null],
    ['Avg cadence', act.cadence ? `${act.cadence} spm` : null],
    ['Training load (this run only)', act.load != null ? String(act.load) : null],
  ].filter(([, v]) => v);
  L.push(...stats.map(([k, v]) => `- ${k}: ${v}`));
  if (fb.effort || fb.feel || fb.note) {
    const feel = { easier: 'easier than expected', expected: 'as expected', harder: 'harder than expected' }[fb.feel];
    L.push(`- How it felt: ${[fb.effort ? `effort ${fb.effort}/10` : '', feel].filter(Boolean).join(', ') || '–'}${fb.note ? `. Note: ${String(fb.note).replace(/\s+/g, ' ').trim()}` : ''}`);
  }

  const laps = act.laps || [];
  if (laps.length) {
    // Each lap is labelled with the workout step it belongs to (warm up, run N,
    // recovery, cool down), matched to the plan or to Intervals' lap types.
    const { structured, rows, total } = intervalRows(laps, s.unplanned ? null : s.run);
    const name = (r) => (r.n ? `${r.label} ${r.n}` : r.label);
    const fmt = (x) => [x.km != null ? x.km.toFixed(2) : '–', clock(x.seconds), x.pace ? formatPace(x.pace) : '–', x.avgHr || '–'];
    if (structured) {
      L.push('', 'INTERVALS (watch laps grouped by workout step)');
      L.push(table(['Step', 'Km', 'Time', 'Pace/km', 'HR'], [...rows.map((r) => [name(r), ...fmt(r)]), ['Total', ...fmt(total)]]));
    }
    const step = new Map(); rows.forEach((r) => r.laps.forEach((l) => step.set(l, structured ? name(r) : 'lap')));
    L.push('', 'WATCH LAPS');
    L.push(table(['Lap', 'Km', 'Time', 'Pace/km', 'HR', ...(structured ? ['Step'] : [])], laps.map((l, i) => [i + 1, ...fmt(l), ...(structured ? [step.get(l) || '–'] : [])])));
  }

  if (km.length) {
    const hasGap = km.some((r) => r.gap); const hasCad = km.some((r) => r.cad); const hasW = km.some((r) => r.w); const hasElev = km.some((r) => r.elev != null);
    const head = ['Km', 'Pace/km', ...(hasGap ? ['GAP/km'] : []), 'HR', ...(hasW ? ['Power W'] : []), ...(hasCad ? ['Cad'] : []), ...(hasElev ? ['Elev m'] : [])];
    const rows = km.map((r) => [r.dist < 0.95 ? `${r.km} (${r.dist})` : r.km, formatPace(r.pace), ...(hasGap ? [r.gap ? formatPace(r.gap) : '–'] : []), r.hr || '–', ...(hasW ? [r.w || '–'] : []), ...(hasCad ? [r.cad || '–'] : []), ...(hasElev ? [r.elev != null ? (r.elev > 0 ? `+${r.elev}` : r.elev) : '–'] : [])]);
    L.push('', `PER KM (from GPS/HR streams${hasGap ? '; GAP = grade-adjusted pace' : ''})`, table(head, rows));
  }

  const z = extra?.zones;
  const secs = z?.secs || []; const total = secs.reduce((a, b) => a + b, 0);
  if (total) {
    L.push('', 'TIME IN HR ZONES');
    secs.forEach((v, i) => {
      const tops = z.tops || [];
      const range = tops[i] != null ? (i === 0 ? `<${tops[0] + 1}` : `${tops[i - 1] + 1}-${tops[i]}`) : tops[i - 1] != null ? `${tops[i - 1] + 1}+` : '';
      L.push(`- Z${i + 1}${range ? ` (${range} bpm)` : ''}: ${mins(v)} (${Math.round((v / total) * 100)}%)`);
    });
  }
  const d = steadyRun({ kind: s.unplanned ? null : s.run?.kind, laps: act.laps, points }) ? extra?.drift : null;
  if (d) L.push('', 'HR DRIFT (first half vs second half)', `- First half: ${d.first.hr} bpm at ${pace(d.first.pace)}`, `- Second half: ${d.second.hr} bpm at ${pace(d.second.pace)}`, `- Drift: ${d.pct > 0 ? '+' : ''}${d.pct}% heart rate per pace`);

  return L.join('\n');
}
