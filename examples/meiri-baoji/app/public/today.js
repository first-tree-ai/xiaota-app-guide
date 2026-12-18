const $ = (id) => document.getElementById(id);
const text = (tag, value) => {
  const el = document.createElement(tag);
  if (value != null) el.textContent = value;
  return el;
};
const lines = (...values) => values.filter(Boolean).map((v) => text('p', v));
const compact = (...values) => values.filter(Boolean).join(' · ');
const md = (date) => Number(date.slice(5, 7)) + '月' + Number(date.slice(8)) + '日';
const weekDay = (date) => '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()];
const energy = { low: '有点累', ok: '还可以', good: '精神不错' };
const hours = (h) => {
  const min = Math.round(h * 60);
  return [(min >= 60 || !min) && Math.floor(min / 60) + ' 小时', min % 60 && (min % 60) + ' 分钟'].filter(Boolean).join(' ');
};
const value = ({ min, max }) => min === max ? String(min) : min + '–' + max;

function movementLines(movements) {
  if (!Array.isArray(movements)) return [];
  return movements.filter((m) => m?.name).map((m) => compact(m.name, m.kg != null && m.kg + ' kg', m.sets && m.sets + ' 组',
    m.reps && m.reps + ' 次', m.seconds && m.seconds + ' 秒', m.note));
}

function burn(activity) {
  const kcal = activity?.active_kcal;
  if (kcal?.min == null) return '';
  return '消耗 ' + (kcal.estimated ? '约 ' : '') + value(kcal) + (kcal.goal ? ' / ' + kcal.goal : '') +
    ' 千卡' + (kcal.recorded < activity.workouts ? '（部分）' : '');
}

function renderTraining(day, plans, week) {
  const actual = day.checkins.filter((c) => c.kind === 'workout');
  const sessions = day.sessions.filter((s) => !s.logged_on || s.logged_on === day.date);
  const first = sessions.find((s) => !s.until) || sessions[0];
  const last = actual.at(-1);
  const strength = last ? /strength|力量|举重/i.test(last.data.sport || last.label) : first?.type === 'strength';
  const meal = day.checkins.filter((c) => c.kind === 'meal').at(-1);
  const photos = {
    run: strength ? 'strength' : 'run',
    meal: /^晚[饭餐]/.test(meal?.label) ? 'dinner' : 'meal',
  };
  const tired = day.recovery.energy === 'low';
  const rest = first?.type === 'rest';
  const planned = (s) => compact(s.title, s.minutes && s.minutes + ' 分钟');
  const when = (s) => s.until ? s.date.slice(5).replace('-', '/') + '–' + s.until.slice(5).replace('-', '/') : md(s.date);
  const minutes = day.activity.minutes;
  const total = minutes && day.activity?.minutes_recorded === actual.length ? '已运动 ' + minutes + ' 分钟' : '已记 ' + actual.length + ' 次运动';
  const theme = actual.length ? 'run' : rest || tired ? 'night' : first ? 'run' : day.nutrition.meals ? 'meal' : day.recovery.hours != null ? 'night' : 'run';
  const primary = actual.length ? (actual.length === 1 ? compact(actual[0].label || actual[0].data.sport || '运动', minutes && minutes + ' 分钟') : total)
    : first ? planned(first) : '自由安排';
  const title = actual.length ? '今日运动' : rest ? '今天休息' : tired ? '今天轻一点'
    : first ? first.title : theme === 'meal' ? '今日食记' : theme === 'night' ? '好好休息' : '准备开练';
  const cover = (key, headline) => {
    const duration = actual.length ? minutes : week.stats.minutes;
    const stats = actual.length ? day.activity : week.activity;
    const amount = stats?.active_kcal;
    const kcal = amount?.min != null && amount.recorded === stats.workouts && value(amount).length <= 7;
    const metric = key === 'run' && ((duration > 0 && stats?.minutes_recorded === stats?.workouts) || kcal) && !$('training').open;
    $('headline').classList.toggle('effort', metric);
    if (metric) {
      const digits = text('b', kcal ? value(amount) : duration);
      if (digits.textContent.length > 3) digits.className = 'long';
      if (digits.textContent.length > 5) digits.style.fontSize = 'clamp(32px, 10vw, 50px)';
      const label = (actual.length ? '今日' : '本周') + (kcal ? (amount.estimated ? '运动消耗约' : '运动消耗') : '运动');
      $('headline').replaceChildren(text('span', label), digits, kcal ? ' 千卡' : ' 分钟');
    } else {
      $('headline').textContent = headline;
    }
    $('scene').src = '/' + (photos[key] || key) + '.webp';
    $('scene').parentElement.className = 'cover ' + key;
  };
  const updateCover = () => {
    if ($('diet').open) cover('meal', '今日食记');
    else if ($('rest').open) cover('night', '睡眠与恢复');
    else if ($('training').open && !rest && !actual.length && !tired) cover('run', first?.title || '今日运动');
    else cover(theme, title);
  };
  updateCover();
  for (const section of ['diet', 'rest', 'training']) $(section).ontoggle = updateCover;
  const subtitle = actual.length ? '已记录' : first?.until ? '可选 · 最晚 ' + md(first.until) : rest ? '' : first ? '计划' : '';
  $('workout').replaceChildren(text('b', primary), ...(subtitle ? [text('small', subtitle)] : []));
  const detail = lines(burn(day.activity));
  for (const c of actual) {
    detail.push(...lines(compact(c.label || c.data.sport, c.data.distance_km && c.data.distance_km + ' 公里',
      c.data.minutes && c.data.minutes + ' 分钟'), ...movementLines(c.data.movements), c.body));
  }
  const plan = plans.workout?.current;
  if (plan) {
    detail.push(text('h3', plan.title), ...lines(plan.content));
    const upcoming = (plan.sessions || []).filter((s) => (s.until || s.date) >= day.date)
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const s of upcoming) {
      const log = day.sessions.find((item) => item.key === s.key)?.logged_on;
      detail.push(text('h3', compact(when(s), planned(s), log && '已记录')), ...lines(...movementLines(s.movements), s.detail));
    }
  }
  $('training-detail').replaceChildren(...(detail.length ? detail : lines('可以告诉小塔每周有几天空、喜欢做什么运动，一起定个计划。')));
  return { ...photos, run: last && strength ? 'strength' : 'run' };
}

function mealValue(amount, unit) {
  if (amount == null) return '';
  return String(amount).replace(/\s*(千卡|大卡|kcal|克|g)\s*$/i, '') + ' ' + unit;
}

function renderDiet(d, plans) {
  const n = d.nutrition;
  const summary = (name, metric, unit) => {
    if (metric.min == null) return '';
    const part = metric.recorded < n.meals ? '（部分）' : '';
    return name + value(metric) + (metric.goal ? ' / ' + metric.goal : '') + ' ' + unit + part;
  };
  const kcal = summary('', n.kcal, '千卡');
  const protein = summary('蛋白质 ', n.protein, '克');
  const headline = kcal || protein || (n.meals ? '已记 ' + n.meals + ' 笔饮食' : '还没记餐');
  $('nutrition').replaceChildren(text('b', headline), ...(kcal && protein ? [text('small', protein)] : []));
  for (const [metric, node] of [[n.kcal, $('nutrition').querySelector('b')], [n.protein, $('nutrition').querySelector(kcal ? 'small' : 'b')]]) {
    if (!node || !metric.goal || metric.min == null || metric.recorded !== n.meals) continue;
    const track = text('span');
    track.className = 'range';
    for (const amount of [metric.max, metric.min]) {
      const bar = text('i');
      bar.style.width = Math.min(100, 100 * amount / metric.goal) + '%';
      track.append(bar);
    }
    node.append(track);
  }
  const more = lines(summary('碳水 ', n.carb, '克'), summary('脂肪 ', n.fat, '克'));
  const goals = [['热量', n.kcal, '千卡'], ['蛋白质', n.protein, '克'], ['碳水', n.carb, '克'], ['脂肪', n.fat, '克']]
    .filter(([, m]) => m.goal && m.min == null).map(([k, m, unit]) => k + ' ' + m.goal + ' ' + unit);
  if (goals.length) more.push(...lines('每日参考 · ' + goals.join('、')));
  if (n.meals) more.push(...lines('只统计已记的餐食，范围是估算值。'));
  for (const c of d.checkins.filter((c) => c.kind === 'meal')) {
    more.push(text('h3', compact(c.time, c.label || '餐食')), ...lines(c.data.dishes,
      compact(mealValue(c.data.kcal, '千卡'), c.data.macros?.protein != null && '蛋白质 ' + mealValue(c.data.macros.protein, '克')), c.body));
  }
  if (!n.meals) more.push(...lines('把吃的拍给小塔就能估算，份量有变化也可以直接说。'));
  if (plans.meal) more.push(text('h3', plans.meal.current.title), ...lines(plans.meal.current.content));
  $('diet-detail').replaceChildren(...more);
}

function renderSleep(d, plans) {
  const r = d.recovery;
  const label = r.multiple_readings ? '有几条记录待核对' : r.hours != null ? hours(r.hours) : '';
  const nap = r.nap_hours != null ? '小睡 ' + hours(r.nap_hours) : '';
  $('sleep').replaceChildren(text('b', compact(label, energy[r.energy]) || nap || '还没记睡眠'));
  const detail = lines(nap, ...d.checkins.filter((c) => c.kind === 'sleep').map((c) => compact(c.label, c.body)),
    r.multiple_readings && '同一天有多条主睡眠，暂不相加。可以告诉小塔保留哪一条。',
    plans.life?.current.content);
  $('rest-detail').replaceChildren(...(detail.length ? detail : lines('按醒来的日期记录。告诉小塔睡了多久、感觉怎样就行，午睡单独算。')));
}

function weekLine(day) {
  const { nutrition, activity, recovery } = day;
  const metric = (item, unit) => item.min != null && value(item) + unit + (item.recorded < nutrition.meals ? '（部分）' : '');
  const kcal = metric(nutrition.kcal, ' 千卡');
  return lines(compact(burn(activity) || (day.trained && (day.minutes && activity.minutes_recorded === activity.workouts
    ? '运动 ' + day.minutes + ' 分钟' : '已记运动')), recovery.hours != null && '睡眠 ' + hours(recovery.hours),
    recovery.multiple_readings && '睡眠待核对', energy[recovery.energy], recovery.nap_hours != null && '小睡 ' + hours(recovery.nap_hours)),
    compact(kcal ? '摄入 ' + kcal : (day.meals && '已记 ' + day.meals + ' 餐'),
      nutrition.protein.min != null && '蛋白质 ' + metric(nutrition.protein, ' 克')));
}

// Only the selected day's figures are visible. The whole week remains a seven-dot strip.
function dayPicker(period, today, review) {
  const strip = text('div');
  strip.className = 'days';
  const detail = text('div');
  detail.setAttribute('aria-live', 'polite');
  const selected = period.days.find((d) => d.date === today) || period.days.findLast((d) => d.logged) || period.days[0];
  for (const day of period.days) {
    const item = text('button', weekDay(day.date));
    item.classList.toggle('trained', day.trained);
    item.setAttribute('aria-label', md(day.date) + (day.trained ? '已记运动' : '暂无运动记录'));
    item.disabled = day.date > today;
    item.onclick = () => {
      for (const button of strip.children) button.setAttribute('aria-pressed', String(button === item));
      const facts = weekLine(day);
      detail.replaceChildren(text('h3', md(day.date) + ' 周' + weekDay(day.date)),
        ...(facts.length ? facts : lines(day.logged ? '有其他记录' : '暂无记录')),
        ...(day.date === today && review ? lines(review.summary, review.tomorrow && '明天 · ' + review.tomorrow) : []));
    };
    strip.append(item);
  }
  strip.children[period.days.indexOf(selected)].click();
  return [strip, detail];
}

async function showStandings(container) {
  const { boards } = await get('leaderboards');
  if (!boards.length) {
    container.replaceChildren(...lines('想和朋友一起练，可以让小塔用昵称加入运动榜。'));
    return;
  }
  container.replaceChildren();
  for (const board of boards) {
    const current = await get('leaderboards/ranking?period=week&id=' + encodeURIComponent(board.leaderboard_id));
    const list = text('ol');
    list.className = 'ranks';
    for (const row of current.entries) {
      const item = text('li');
      if (row.me) item.setAttribute('aria-current', 'true');
      item.append(text('span', row.rank), text('span', row.display_name + (row.me ? '（我）' : '')), text('span', row.score + ' 分'));
      list.append(item);
    }
    container.append(text('h3', current.name + ' · 本周'), list.children.length ? list : text('p', '本周暂无积分'));
  }
}

function renderWeek(w, d, selectWeek) {
  const days = text('span');
  days.className = 'days';
  for (const day of w.days) {
    const item = text('span', weekDay(day.date));
    item.classList.toggle('trained', !!day.trained);
    item.classList.toggle('today', day.date === d.date);
    item.setAttribute('aria-label', md(day.date) + (day.trained ? '已记运动' : '暂无运动记录'));
    days.append(item);
  }
  const s = w.stats;
  const trained = s.trained_days ? '本周练了 ' + s.trained_days + ' 天' : '本周还没有运动记录';
  const activity = burn(w.activity);
  const history = text('div');
  const boards = text('div');
  boards.hidden = true;
  const nav = text('div');
  nav.className = 'week-nav';
  const prev = text('button', '前一周');
  const next = text('button', '后一周');
  const board = text('button', '运动榜');
  board.setAttribute('aria-expanded', 'false');
  board.onclick = async () => {
    boards.hidden = !boards.hidden;
    board.setAttribute('aria-expanded', String(!boards.hidden));
    if (boards.hidden) return;
    boards.textContent = '正在读取…';
    try { await showStandings(boards); }
    catch { boards.textContent = '暂时无法查看运动榜。'; }
  };
  nav.append(prev, next, board);
  $('week-detail').replaceChildren(history, nav, boards);
  const display = (period) => {
    const stats = period.stats;
    const current = period.week_start === w.week_start;
    const title = current ? trained : period.week_start.slice(0, 4) + ' 年 · ' + md(period.week_start) + '起';
    const subtitle = current ? activity : compact('运动 ' + stats.trained_days + ' 天', burn(period.activity));
    $('weekly').replaceChildren(text('b', title), ...(subtitle ? [text('small', subtitle)] : []), days);
    selectWeek(period);
    history.replaceChildren(
      ...dayPicker(period, d.date, d.review),
      ...lines(
        period.review?.summary, period.review?.best, period.review?.next && '下周 · ' + period.review.next,
      ));
    const extra = compact(stats.minutes && '已记 ' + stats.minutes + ' 分钟',
      period.plan_days && '每周目标 ' + period.plan_days + ' 天',
      period.activity.active_kcal.min == null && period.activity.active_kcal.goal && '每周目标 ' + period.activity.active_kcal.goal + ' 千卡',
      stats.sleep_nights && stats.sleep_nights + ' 晚平均 ' + hours(stats.average_sleep_hours));
    if (extra) history.append(text('small', extra));
    prev.disabled = false;
    next.disabled = current;
    const browse = async (offset) => {
      prev.disabled = next.disabled = true;
      const target = new Date(period.week_start + 'T00:00:00Z');
      target.setUTCDate(target.getUTCDate() + offset);
      try {
        const result = await get('week?date=' + target.toISOString().slice(0, 10));
        if ($('week').open) display(result);
      } catch {
        display(period);
        history.append(text('p', '读取失败，稍后再试。'));
      }
    };
    prev.onclick = () => browse(-7);
    next.onclick = () => browse(7);
  };
  $('week').ontoggle = () => { if (!$('week').open) display(w); };
  display(w);
}

const RANGES = [['30 天', 29], ['90 天', 89], ['一年', 365]];

async function renderBody(today) {
  const { trendSvg, metrics, bodySummary, changeText, fmt } = await import('./body.js');
  const charts = text('div');
  const nav = text('div');
  nav.className = 'week-nav ranges';
  const show = async (span, button) => {
    for (const b of nav.children) b.setAttribute('aria-pressed', String(b === button));
    let body;
    try {
      const from = new Date(today + 'T00:00:00Z');
      from.setUTCDate(from.getUTCDate() - span);
      body = await get('body?from=' + from.toISOString().slice(0, 10) + '&to=' + today);
    } catch {
      charts.replaceChildren(...lines('读取失败，稍后再试。'));
      return null;
    }
    const parts = [];
    for (const m of metrics) {
      const goal = body.targets[m.goal];
      const svg = trendSvg(body, m.key, { color: m.color, goal });
      const latest = body.latest[m.key];
      if (!latest) continue;
      parts.push(text('h3', compact(m.name + ' ' + fmt(latest.value) + (m.unit === '%' ? '%' : ' ' + m.unit), md(latest.date))));
      if (svg) {
        const figure = text('figure');
        figure.innerHTML = svg;
        figure.querySelector('svg').setAttribute('aria-label', m.name + '趋势');
        parts.push(figure, text('small', compact(changeText(body, m), '粗线是周平均', goal != null && '虚线是目标')));
      } else {
        parts.push(...lines('再记一天就能看到变化。'));
      }
    }
    const weeks = body.weeks.slice(-6).reverse();
    if (weeks.length) {
      const list = text('ol');
      list.className = 'ranks';
      for (const w of weeks) {
        const item = text('li');
        item.append(text('span', md(w.week_start) + '起'),
          text('span', compact(w.kg != null && fmt(w.kg) + ' 公斤', w.body_fat_pct != null && fmt(w.body_fat_pct) + '%')),
          text('span', Math.max(w.kg_days, w.body_fat_days) + ' 天'));
        list.append(item);
      }
      parts.push(text('h3', '周平均'), list);
    }
    charts.replaceChildren(...(parts.length ? parts : lines('这段时间还没有体重或体脂记录。称完告诉小塔数字就行，比如「今早 62.4，体脂 24%」。')));
    return body;
  };
  for (const [label, span] of RANGES) {
    const b = text('button', label);
    b.onclick = () => show(span, b);
    nav.append(b);
  }
  $('body-detail').replaceChildren(nav, charts);
  const body = await show(89, nav.children[1]);
  const summary = body ? bodySummary(body) : [];
  $('body-latest').replaceChildren(text('b', summary[0] || '还没记体重'), ...(summary[1] ? [text('small', summary[1])] : []));
}

async function get(path) {
  const res = await fetch('/api/' + path, { cache: 'no-store' }).catch(() => {
    throw Object.assign(new Error('网络错误'), { network: true });
  });
  if (!res.ok) throw Object.assign(new Error('读取失败'), { status: res.status });
  return res.json();
}

const LOGIN = '/auth/login?next=/index.html';

let owner;
async function refresh() {
  const { user } = await get('me');
  if (owner !== user?.id && $('preview').open) $('preview').close();
  owner = user?.id;
  if (!user) {
    $('share').hidden = true;
    $('status').replaceChildren(Object.assign(text('a', '登录后查看'), { href: LOGIN }));
    document.querySelector('main').hidden = true;
    $('status').hidden = false;
    return;
  }
  const { day, week, plans } = await get('overview');
  $('date').textContent = md(day.date) + ' 周' + weekDay(day.date);
  const photos = renderTraining(day, plans, week);
  renderDiet(day, plans);
  renderSleep(day, plans);
  renderBody(day.date).catch(() => $('body-latest').replaceChildren(text('b', '暂时读不到')));
  let visibleWeek = week;
  renderWeek(week, day, (period) => {
    visibleWeek = period;
    $('share').hidden = !period.days.some((d) => d.trained || d.meals > 0);
  });
  $('share').onclick = async () => {
    $('share').disabled = true;
    try {
      const { preview } = await import('./poster.js');
      const preferFood = $('diet').open || $('scene').parentElement.classList.contains('meal');
      await preview(visibleWeek, preferFood ? 'meal' : 'run', visibleWeek.week_start === week.week_start ? photos : { run: 'run', meal: 'meal' });
    } catch {
      $('status').hidden = false;
      $('status').textContent = '图片生成失败，稍后再试。';
    } finally {
      $('share').disabled = false;
    }
  };
  $('status').hidden = true;
  document.querySelector('main').hidden = false;
}
// 401：登录过期（网关或本应用都会这样答），给重新登录的入口。
// 请求没发出去：网络问题。其他（5xx、页面自己出错）：稍后重新打开。
function load() {
  refresh().catch((error) => {
    $('status').hidden = false;
    $('share').hidden = true;
    document.querySelector('main').hidden = true;
    if (error?.status === 401) {
      $('status').replaceChildren('登录已过期，', Object.assign(text('a', '重新登录'), { href: LOGIN }));
    } else if (error?.network) {
      $('status').textContent = '网络好像断了，连上后重新打开。';
    } else {
      $('status').textContent = '没能刷新记录，请稍后重新打开。';
    }
  });
}
function expand() {
  const target = { plan: 'training', week: 'week', diet: 'diet', rest: 'rest', body: 'body' }[location.hash.slice(1)];
  if (target && $(target)) $(target).open = true;
}
expand();
load();
window.addEventListener('hashchange', expand);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
