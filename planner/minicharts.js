// Small SVG charts for the Overview tab: weekly bars and a daily line.
// One series each, thin marks, a quiet baseline, and a tap target per column
// (data-action="pl-stat-pick") so the readout above shows the tapped value.

const W = 340;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = (x) => Math.round(x * 10) / 10;

// A bar with a 4px rounded top sitting square on the baseline.
function barPath(x, y, w, h) {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${r1(x)},${r1(y + h)}V${r1(y + r)}Q${r1(x)},${r1(y)} ${r1(x + r)},${r1(y)}H${r1(x + w - r)}Q${r1(x + w)},${r1(y)} ${r1(x + w)},${r1(y + r)}V${r1(y + h)}Z`;
}

// values: numbers (oldest first); labels: x labels; sel: selected index.
export function barChart({ id, values, labels, sel, cls = '', h = 120, label = 'Chart' }) {
  const n = values.length;
  const top = 8; const bottom = 18; const plotH = h - top - bottom;
  const max = Math.max(...values, 0) || 1;
  const col = W / n; const bw = Math.min(26, col * 0.56);
  const bars = values.map((v, i) => {
    const bh = v > 0 ? Math.max(2, (v / max) * plotH) : 0;
    const x = i * col + (col - bw) / 2;
    return `<path class="bar ${i === sel ? 'sel' : ''}" d="${barPath(x, top + plotH - bh, bw, bh)}"/>`
      + `<text class="xl ${i === sel ? 'sel' : ''}" x="${r1(i * col + col / 2)}" y="${h - 4}" text-anchor="middle">${esc(labels[i])}</text>`
      + `<rect class="hit" x="${r1(i * col)}" y="0" width="${r1(col)}" height="${h}" data-action="pl-stat-pick" data-chart="${esc(id)}" data-i="${i}"><title>${esc(labels[i])}</title></rect>`;
  }).join('');
  return `<svg class="mini-chart bars ${cls}" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}"><line class="base" x1="0" x2="${W}" y1="${top + plotH + 0.5}" y2="${top + plotH + 0.5}"/>${bars}</svg>`;
}

// points: [{ v|null }] oldest first, one per day. Gaps break the line.
export function lineChart({ id, points, sel, cls = '', h = 64, label = 'Chart', avg = null, ticks = [] }) {
  const n = points.length;
  const have = points.map((p) => p.v).filter((v) => v != null);
  if (!have.length) return '';
  let lo = Math.min(...have); let hi = Math.max(...have);
  if (avg != null) { lo = Math.min(lo, avg); hi = Math.max(hi, avg); }
  const padV = Math.max((hi - lo) * 0.15, hi * 0.03, 1); lo -= padV; hi += padV;
  const top = 6; const bottom = ticks.length ? 16 : 6; const plotH = h - top - bottom;
  const col = W / n;
  const x = (i) => r1(i * col + col / 2);
  const y = (v) => r1(top + (1 - (v - lo) / (hi - lo)) * plotH);
  let d = ''; let pen = false;
  points.forEach((p, i) => { if (p.v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i)},${y(p.v)}`; pen = true; });
  // Single nights between gaps still show as dots.
  const lone = points.map((p, i) => (p.v != null && points[i - 1]?.v == null && points[i + 1]?.v == null ? `<circle class="pt" cx="${x(i)}" cy="${y(p.v)}" r="2.5"/>` : '')).join('');
  const s = points[sel]?.v != null ? `<line class="cursor" x1="${x(sel)}" x2="${x(sel)}" y1="${top}" y2="${top + plotH}"/><circle class="dot" cx="${x(sel)}" cy="${y(points[sel].v)}" r="4.5"/>` : '';
  const avgLine = avg != null ? `<line class="avg" x1="0" x2="${W}" y1="${y(avg)}" y2="${y(avg)}"/>` : '';
  const tickText = ticks.map(([i, t]) => `<text class="xl" x="${x(i)}" y="${h - 3}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(t)}</text>`).join('');
  const hits = points.map((p, i) => `<rect class="hit" x="${r1(i * col)}" y="0" width="${r1(col)}" height="${h}" data-action="pl-stat-pick" data-chart="${esc(id)}" data-i="${i}"/>`).join('');
  return `<svg class="mini-chart line ${cls}" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}">${avgLine}<path class="ln" d="${d}"/>${lone}${s}${tickText}${hits}</svg>`;
}

// Recovery trend: shaded usual range, faint dots for each night, a bold
// 7-day average line, and a few values on the right edge.
export function trendChart({ id, points, sel, cls = '', h = 96, label = 'Chart', fmtY = String, ticks = [] }) {
  const n = points.length;
  const vals = points.flatMap((p) => [p.v, p.avg, p.lo, p.hi]).filter((v) => v != null);
  if (!vals.length) return '';
  let lo = Math.min(...vals); let hi = Math.max(...vals);
  const padV = Math.max((hi - lo) * 0.08, hi * 0.02, 0.5); lo -= padV; hi += padV;
  const right = 40; const PW = W - right;
  const top = 6; const bottom = 16; const plotH = h - top - bottom;
  const col = PW / n;
  const x = (i) => r1(i * col + col / 2);
  const y = (v) => r1(top + (1 - (v - lo) / (hi - lo)) * plotH);
  // Band in runs of days that have a range.
  let band = ''; let run = [];
  const flush = () => { if (run.length > 1) band += `<path class="band" d="M${run.map((i) => `${x(i)},${y(points[i].hi)}`).join('L')}L${[...run].reverse().map((i) => `${x(i)},${y(points[i].lo)}`).join('L')}Z"/>`; run = []; };
  points.forEach((p, i) => { if (p.lo != null) run.push(i); else flush(); }); flush();
  let d = ''; let pen = false;
  points.forEach((p, i) => { if (p.avg == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i)},${y(p.avg)}`; pen = true; });
  const dots = points.map((p, i) => (p.v != null ? `<circle class="pt" cx="${x(i)}" cy="${y(p.v)}" r="2.2"/>` : '')).join('');
  // Three y values: bottom, middle, top of the plot, rounded by fmtY.
  const yl = [lo + (hi - lo) * 0.15, (lo + hi) / 2, hi - (hi - lo) * 0.15];
  const grid = yl.map((v) => `<line class="grid" x1="0" x2="${PW}" y1="${y(v)}" y2="${y(v)}"/><text class="yl" x="${W - 2}" y="${y(v) + 3.5}" text-anchor="end">${esc(fmtY(v))}</text>`).join('');
  const s = sel != null && points[sel] ? `<line class="cursor" x1="${x(sel)}" x2="${x(sel)}" y1="${top}" y2="${top + plotH}"/>${points[sel].v != null ? `<circle class="dot" cx="${x(sel)}" cy="${y(points[sel].v)}" r="4"/>` : ''}` : '';
  const tickText = ticks.map(([i, t]) => `<text class="xl" x="${x(i)}" y="${h - 3}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(t)}</text>`).join('');
  const hits = points.map((p, i) => `<rect class="hit" x="${r1(i * col)}" y="0" width="${r1(col)}" height="${h}" data-action="pl-stat-pick" data-chart="${esc(id)}" data-i="${i}"/>`).join('');
  return `<svg class="mini-chart trend ${cls}" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}">${grid}${band}${dots}<path class="ln" d="${d}"/>${s}${tickText}${hits}</svg>`;
}
