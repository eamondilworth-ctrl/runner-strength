// Running load from Intervals.icu: last 7 days against the 4-week weekly average,
// plus Intervals' own fitness (CTL) and fatigue (ATL) as of the latest run.
import { addDays } from './dates.js';

export const LOAD_DAYS = 28;
// Fitness (CTL) is a 42-day average, so it reads far too low until Intervals has about
// six weeks of runs. The pull looks back 8 weeks to tell whether that history is there.
export const HISTORY_DAYS = 56;
export const SETTLE_DAYS = 42;
export const RAMP_HIGH = 1.3; // a week 30 % above the 4-week average is a fast build

export function loadSummary(activities, today) {
  const seen = (activities || []).filter((a) => a && a.date && a.date <= today);
  const runs = seen.filter((a) => a.date > addDays(today, -LOAD_DAYS));
  if (!runs.length) return null;
  const since = seen.map((a) => a.date).sort()[0];
  const settled = since <= addDays(today, -SETTLE_DAYS);
  const sum = (list) => Math.round(list.reduce((s, a) => s + (Number(a.load) || 0), 0));
  const week = sum(runs.filter((a) => a.date > addDays(today, -7)));
  const avg = Math.round(sum(runs) / 4);
  const latest = [...runs].filter((a) => a.ctl != null && a.atl != null).sort((a, b) => String(b.start || b.date).localeCompare(String(a.start || a.date)))[0];
  const fit = settled ? latest : null;
  return {
    at: today,
    week, avg,
    // With under 3 weeks of runs the "4-week average" is mostly empty weeks, so no ramp warning.
    ratio: avg && since <= addDays(today, -21) ? Math.round((week / avg) * 100) / 100 : null,
    since, settled,
    fitness: fit ? Math.round(fit.ctl) : null,
    fatigue: fit ? Math.round(fit.atl) : null,
    form: fit ? Math.round(fit.ctl - fit.atl) : null,
    asOf: fit ? fit.date : null,
  };
}

// Plain-words note; no grade. Only speaks up for a fast build or a big drop.
export function loadNote(s) {
  if (!s || !s.avg || s.ratio == null) return '';
  if (s.ratio >= RAMP_HIGH) return `This week's load is ${Math.round((s.ratio - 1) * 100)}% above your 4-week average. Building this fast raises injury risk, so keep the next runs easy.`;
  if (s.ratio <= 0.6) return 'A lighter week than usual. Good for recovery.';
  return '';
}
