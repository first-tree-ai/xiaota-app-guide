// Body trend: weight and body fat from /api/body, drawn as inline SVG (the same kind of drawing the Skill's cards use).
// Only numbers and fixed labels reach the SVG string.
const W = 340, H = 168, LEFT = 34, RIGHT = 10, TOP = 12, BOTTOM = 24;
const day = (date) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 864e5;
const fmt = (v) => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
const md = (date) => Number(date.slice(5, 7)) + '/' + Number(date.slice(8));

function niceStep(span) {
  const raw = span / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
}

// Returns an SVG string, or '' when the metric has fewer than two days.
export function trendSvg(body, metric, { color = '#0a765c', goal = null } = {}) {
  const pts = body.points.filter((p) => p[metric] != null);
  if (pts.length < 2) return '';
  const weeks = body.weeks.filter((w) => w[metric] != null);
  const x0 = day(body.from), x1 = Math.max(day(body.to), x0 + 1);
  const values = [...pts.map((p) => p[metric]), ...(goal != null ? [goal] : [])];
  let lo = Math.min(...values), hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.15, metric === 'kg' ? 0.5 : 0.3);
  lo -= pad; hi += pad;
  const step = niceStep(hi - lo);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const x = (date) => LEFT + (W - LEFT - RIGHT) * (Math.min(Math.max(day(date), x0), x1) - x0) / (x1 - x0);
  const y = (v) => TOP + (H - TOP - BOTTOM) * (hi - v) / (hi - lo);
  const r = (n) => Math.round(n * 10) / 10;
  const parts = [`<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" xmlns="http://www.w3.org/2000/svg" class="trend">`];
  for (let v = lo; v <= hi + step / 2; v += step) {
    parts.push(`<line x1="${LEFT}" x2="${W - RIGHT}" y1="${r(y(v))}" y2="${r(y(v))}" stroke="#e5ebe6"/>`,
      `<text x="${LEFT - 6}" y="${r(y(v)) + 4}" text-anchor="end" font-size="10" fill="#7d8f89">${fmt(v)}</text>`);
  }
  for (const [date, anchor] of [[body.from, 'start'], [body.to, 'end']]) {
    parts.push(`<text x="${r(x(date))}" y="${H - 6}" text-anchor="${anchor}" font-size="10" fill="#7d8f89">${md(date)}</text>`);
  }
  if (goal != null) {
    parts.push(`<line x1="${LEFT}" x2="${W - RIGHT}" y1="${r(y(goal))}" y2="${r(y(goal))}" stroke="#c17b35" stroke-width="1.4" stroke-dasharray="5 4"/>`,
      `<text x="${W - RIGHT}" y="${r(y(goal)) + (pts.at(-1)[metric] >= goal ? 13 : -5)}" text-anchor="end" font-size="10" fill="#c17b35">目标 ${fmt(goal)}</text>`);
  }
  const daily = pts.map((p) => `${r(x(p.date))},${r(y(p[metric]))}`).join(' ');
  parts.push(`<polyline points="${daily}" fill="none" stroke="${color}" stroke-opacity=".35" stroke-width="1.2"/>`);
  for (const p of pts) parts.push(`<circle cx="${r(x(p.date))}" cy="${r(y(p[metric]))}" r="2.2" fill="${color}" fill-opacity=".45"/>`);
  // A week's average sits in the middle of the days it covers inside the range.
  const mid = (w) => {
    const a = Math.max(day(w.week_start), x0), b = Math.min(day(w.week_start) + 6, x1);
    return LEFT + (W - LEFT - RIGHT) * ((a + b) / 2 - x0) / (x1 - x0);
  };
  if (weeks.length > 1) {
    parts.push(`<polyline points="${weeks.map((w) => `${r(mid(w))},${r(y(w[metric]))}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`);
  }
  for (const w of weeks) parts.push(`<circle cx="${r(mid(w))}" cy="${r(y(w[metric]))}" r="3.4" fill="#fff" stroke="${color}" stroke-width="2"/>`);
  parts.push('</svg>');
  return parts.join('');
}

export const metrics = [
  { key: 'kg', name: '体重', unit: '公斤', goal: 'weight_goal', color: '#0a765c' },
  { key: 'body_fat_pct', name: '体脂率', unit: '%', goal: 'body_fat_goal', color: '#667fa6' },
];

export function bodySummary(body) {
  return metrics.filter((m) => body.latest[m.key]).map((m) => m.name + ' ' + fmt(body.latest[m.key].value) + (m.unit === '%' ? '%' : ' ' + m.unit));
}

export function changeText(body, m) {
  const c = body.change[m.key];
  if (c == null) return '';
  const unit = m.unit === '%' ? ' 个百分点' : ' ' + m.unit;
  return c === 0 ? '和区间开头持平' : '比区间开头' + (c < 0 ? '少 ' : '多 ') + fmt(Math.abs(c)) + unit;
}

export { fmt };
