// Turn the watch's laps into Garmin-style interval rows: Warm Up, Run 1..N,
// Recovery, Cool Down, each with time, distance, pace and HR. Laps are matched
// to the planned workout steps when they line up; otherwise Intervals' own
// WORK/RECOVERY lap types are used. Easy runs with no structure stay as plain
// numbered laps.

const LABELS = { warmup: 'Warm Up', cooldown: 'Cool Down', recovery: 'Recovery', rest: 'Recovery', run: 'Run', lap: 'Lap' };

// Planned steps with repeats unrolled, in order.
export function expandSteps(run) {
  const out = [];
  for (const st of run?.steps || []) {
    if (st.type === 'repeat') {
      for (let r = 0; r < (st.reps || 1); r++) for (const c of st.steps || []) out.push({ type: c.type, measure: c.measure, inRepeat: true });
    } else out.push({ type: st.type, measure: st.measure, inRepeat: false });
  }
  return out;
}

// Sum laps into one row: time, km, pace and time-weighted HR.
export function sumLaps(laps) {
  let seconds = 0; let km = 0; let hrSec = 0; let hrSum = 0; let hasKm = false;
  for (const l of laps) {
    seconds += l.seconds || 0;
    if (l.km != null) { km += l.km; hasKm = true; }
    if (l.avgHr && l.seconds) { hrSum += l.avgHr * l.seconds; hrSec += l.seconds; }
  }
  km = hasKm ? Math.round(km * 100) / 100 : null;
  return { seconds: seconds || null, km, pace: km && seconds ? Math.round(seconds / km) : null, avgHr: hrSec ? Math.round(hrSum / hrSec) : null };
}

const kindOf = (type) => (type === 'warmup' || type === 'cooldown' || type === 'rest' || type === 'recovery' ? type : 'run');
const amountOf = (lap, by) => (by === 'time' ? lap.seconds || 0 : lap.km || 0);
const targetOf = (m) => (m?.by === 'time' ? m.seconds : m?.by === 'distance' ? m.km : null);

// Match laps to planned steps by walking both lists: each step takes laps
// until their time (or distance) reaches the step's target. The last step
// (usually the cool down) takes whatever is left. Returns null when the laps
// don't fit the plan well enough to trust.
function byPlan(laps, steps) {
  if (steps.length < 2 || laps.length < steps.length) return null;
  const groups = []; let i = 0;
  for (let s = 0; s < steps.length; s++) {
    const st = steps[s]; const last = s === steps.length - 1;
    const left = steps.length - s - 1; // steps still needing at least one lap
    const target = targetOf(st.measure); const by = st.measure?.by;
    const take = [laps[i++]];
    if (last) while (i < laps.length) take.push(laps[i++]);
    else if (target) {
      const slack = by === 'time' ? Math.max(15, target * 0.05) : Math.max(0.05, target * 0.05);
      let got = amountOf(take[0], by);
      while (got < target - slack && laps.length - i > left) { got += amountOf(laps[i], by); take.push(laps[i++]); }
      // Trust the match only when the step came out near its planned size.
      if (Math.abs(got - target) > Math.max(slack * 2, target * 0.2)) return null;
    }
    groups.push({ kind: kindOf(st.type), laps: take, inRepeat: st.inRepeat });
  }
  return groups;
}

// Without a usable plan: Intervals marks laps WORK or RECOVERY. Hard laps just
// before a recovery are the reps; anything before the first rep is the warm
// up, and slower laps after the last recovery are the cool down.
function byType(laps) {
  const isRec = (l) => String(l.type || '').toUpperCase() === 'RECOVERY';
  const recIdx = laps.map((l, i) => (isRec(l) ? i : -1)).filter((i) => i >= 0);
  if (!recIdx.length || recIdx.length === laps.length) return null;
  const reps = recIdx.map((i) => i - 1).filter((i) => i >= 0 && !isRec(laps[i]));
  if (!reps.length) return null;
  const paces = reps.map((i) => laps[i].pace).filter(Boolean).sort((a, b) => a - b);
  const ref = paces.length ? paces[Math.floor(paces.length / 2)] : null;
  const slowish = (l) => ref && l.pace && l.pace > ref * 1.15;
  const first = reps[0]; const lastRec = recIdx[recIdx.length - 1];
  let coolFrom = laps.length;
  if (lastRec < laps.length - 1) {
    // Trailing laps after the final recovery: reps if near rep pace, else cool down.
    let j = lastRec + 1;
    while (j < laps.length && !slowish(laps[j])) j++;
    coolFrom = j;
  }
  const groups = [];
  if (first > 0) groups.push({ kind: 'warmup', laps: laps.slice(0, first) });
  for (let i = first; i < coolFrom; i++) groups.push({ kind: isRec(laps[i]) ? 'recovery' : 'run', laps: [laps[i]] });
  if (coolFrom < laps.length) groups.push({ kind: 'cooldown', laps: laps.slice(coolFrom) });
  return groups;
}

// The rows to show. structured is false for plain lap-by-lap runs.
export function intervalRows(laps, run) {
  const list = (laps || []).filter(Boolean);
  if (!list.length) return { structured: false, rows: [], total: null };
  const total = sumLaps(list);
  const groups = byPlan(list, expandSteps(run)) || byType(list);
  if (!groups) {
    return { structured: false, total, rows: list.map((l, i) => ({ kind: 'lap', label: `${LABELS.lap} ${i + 1}`, n: i + 1, laps: [l], ...sumLaps([l]) })) };
  }
  let runN = 0;
  const reps = groups.filter((g) => g.kind === 'run').length;
  const rows = groups.map((g) => {
    const n = g.kind === 'run' && reps > 1 ? ++runN : null;
    return { kind: g.kind, label: LABELS[g.kind], n, laps: g.laps, ...sumLaps(g.laps) };
  });
  return { structured: true, total, rows };
}

// Filter chips: which kinds each one keeps.
export const LAP_FILTERS = {
  all: null,
  run: ['run'],
  recovery: ['recovery', 'rest'],
  warmcool: ['warmup', 'cooldown'],
};
