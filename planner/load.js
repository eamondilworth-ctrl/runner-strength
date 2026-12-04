// Running load from Intervals.icu: last 7 days against the 4-week weekly average,
// plus Intervals' own fitness (CTL) and fatigue (ATL) as of the latest run.
import { addDays } from './dates.js';

export const LOAD_DAYS = 28;
export const RAMP_HIGH = 1.3; // a week 30 % above the 4-week average is a fast build

export function loadSummary(activities, today) {
  const runs = (activities || []).filter((a) => a && a.date && a.date <= today && a.date > addDays(today, -LOAD_DAYS));
  if (!runs.length) return null;
  const sum = (list) => Math.round(list.reduce((s, a) => s + (Number(a.load) || 0), 0));
  const week = sum(runs.filter((a) => a.date > addDays(today, -7)));
  const avg = Math.round(sum(runs) / 4);
  const latest = [...runs].filter((a) => a.ctl != null && a.atl != null).sort((a, b) => String(b.start || b.date).localeCompare(String(a.start || a.date)))[0];
  return {
    at: today,
    week, avg,
    ratio: avg ? Math.round((week / avg) * 100) / 100 : null,
    fitness: latest ? Math.round(latest.ctl) : null,
    fatigue: latest ? Math.round(latest.atl) : null,
    form: latest ? Math.round(latest.ctl - latest.atl) : null,
    asOf: latest ? latest.date : null,
  };
}

// Plain-words note; no grade. Only speaks up for a fast build or a big drop.
export function loadNote(s) {
  if (!s || !s.avg || s.ratio == null) return '';
  if (s.ratio >= RAMP_HIGH) return `This week's load is ${Math.round((s.ratio - 1) * 100)}% above your 4-week average. Building this fast raises injury risk, so keep the next runs easy.`;
  if (s.ratio <= 0.6) return 'A lighter week than usual. Good for recovery.';
  return '';
}
