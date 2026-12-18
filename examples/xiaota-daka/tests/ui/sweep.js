// xiaota-daka local sweep (from the prototype's sweep2.js): real Hono app + DB behind scripts/dev-gateway.js, a fresh user per device,
// ?now clock (client) + x-daka-now (server, DAKA_TEST_CLOCK=1). Drives the page like a user, checks invariants after every step,
// waits for the server queue to drain and verifies reloads come back from the server.
// usage: node sweep.js http://localhost:3000 <shots dir>
const { chromium } = require('playwright-core');
const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const base = process.argv[2], out = process.argv[3];
const DEV = {
  desk: { viewport: { width: 1117, height: 760 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  small: { viewport: { width: 375, height: 667 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
};
const NOW = '2026-12-10T15:00:00';
const issues = [], notes = [];
async function check(p, tag) {
  const r = await p.evaluate(() => {
    const out = [];
    const A = document.getElementById('app').getBoundingClientRect();
    if (document.getElementById('app').scrollTop) out.push('app frame scrolled');
    for (const id of ['todaySay', 'habitSay', 'singleSay']) {
      const el = document.getElementById(id); if (!el.closest('.screen.on')) continue;
      const cs = getComputedStyle(el), b = el.getBoundingClientRect();
      if (cs.display === 'grid' || (cs.position !== 'static' && id !== 'singleSay')) out.push(`${id} layout broken`);
      el.querySelectorAll('*').forEach((c) => { const r = c.getBoundingClientRect(); if (r.width && (r.left < b.left - 2 || r.right > b.right + 2 || r.top < b.top - 2 || r.bottom > b.bottom + 2)) out.push(`${id} child escapes`); });
      if (/还剩 <em>0|还有 <em>0|undefined|NaN|null/.test(el.innerHTML)) out.push(`${id} bad text: ${el.textContent}`);
    }
    const txt = document.querySelector('.screen.on').innerText + (document.querySelector('.sheet.show') || { innerText: '' }).innerText;
    if (/undefined|NaN|\[object|Invalid Date/.test(txt)) out.push('bad text on screen: ' + (txt.match(/.{0,20}(undefined|NaN|\[object|Invalid Date).{0,20}/) || [''])[0]);
    const card = document.getElementById('popCard');
    if (!document.getElementById('pop').classList.contains('show')) {
      const running = card.getAnimations().some((a) => a.playState === 'running');
      if (!running && +getComputedStyle(card).opacity > 0.01) out.push('ghost pop card');
    }
    document.querySelectorAll('.sheet:not(.show)').forEach((m) => { if (m.getBoundingClientRect().top < A.bottom - 1 && getComputedStyle(m).opacity !== '0') out.push('closed sheet peeking: ' + m.id); });
    document.querySelectorAll('.sheet.modal.show').forEach((m) => { const r = m.getBoundingClientRect(), ic = m.querySelector('.m-head .pose-ic').getBoundingClientRect(); if (ic.top < A.top || r.bottom > A.bottom + 1) out.push(`modal ${m.id} does not fit (${Math.round(r.height)}px in ${Math.round(A.height)})`); });
    // tiles == stat sheet rows
    const info = document.getElementById('info');
    if (info.classList.contains('show')) {
      const h2 = info.querySelector('h2')?.textContent || '', rows = info.querySelectorAll('.ig-row').length;
      const st = [...document.querySelectorAll('#s-week .st b')].map((b) => +b.textContent);
      const m = h2.match(/^(完成|溜走的|计划中) (\d+) 件/); if (m && +m[2] !== rows) out.push(`stat sheet "${h2}" lists ${rows} rows`);
      if (/^完成/.test(h2) && st[0] !== rows) out.push(`done tile ${st[0]} != sheet ${rows}`);
      if (/^溜走的/.test(h2) && st[2] !== rows) out.push(`missed tile ${st[2]} != sheet ${rows}`);
      const lm = h2.match(/^晚点了 (\d+) 次/); if (lm && st[1] !== +lm[1]) out.push(`late tile ${st[1]} != sheet ${lm[1]}`);
    }
    // today list order: pending by time, done after, add row last
    const L = document.getElementById('todayList');
    if (L) {
      const kids = [...L.children]; if (!kids[kids.length - 1].classList.contains('addrow')) out.push('add row not last');
      const S = window.__proto ? __proto.S : { todos: [] }; const rows = kids.filter((k) => k.classList.contains('row'));
      const fd = rows.findIndex((r) => r.classList.contains('done'));
      if (fd >= 0 && rows.slice(fd).some((r) => !r.classList.contains('done'))) out.push('pending row below done');
      const times = rows.filter((r) => !r.classList.contains('done')).map((r) => (S.todos.find((t) => t.id === r.dataset.id) || {}).time || '99:99');
      if (times.join() !== [...times].sort().join()) out.push('pending not sorted: ' + times);
    }
    // tap targets in open sheets
    document.querySelectorAll('.sheet.show button, .sheet.show label.evb, .sheet.show .pick').forEach((el) => { if (el.matches('.ev-demo,.tgl')) return; const r = el.getBoundingClientRect(); if (r.width && r.height < 36) out.push(`small tap ${Math.round(r.height)}px: ${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 10)}`); });
    const tb = document.getElementById('tabbar'); if (tb.style.display !== 'none') document.querySelectorAll('.tab').forEach((t) => { if (t.getBoundingClientRect().bottom > A.bottom + 1) out.push('tab label cut: ' + t.textContent.trim()); });
    return out;
  });
  r.forEach((x) => issues.push(`[${tag}] ${x}`));
}
async function run(dev) {
  const b = await chromium.launch({ executablePath: exe });
  const ctx = await b.newContext(DEV[dev]);
  await ctx.setExtraHTTPHeaders({ 'x-dev-user': `sweep-${dev}-${Date.now()}` });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => issues.push(`[${dev}] JS error: ${e.message}`));
  let i = 0;
  const shot = async (lbl) => { await check(p, `${dev}/${lbl}`); await p.screenshot({ path: `${out}/${dev}-${String(++i).padStart(2, '0')}-${lbl}.png` }); };
  const idle = () => p.waitForFunction(() => window.__proto && __proto.idle, null, { timeout: 15000 });
  const tap = async (sel, wait = 700) => { await p.locator(sel).first().click(); await p.waitForTimeout(wait); await idle(); };
  const go = async (s) => { await p.evaluate((s) => __proto.go(s), s); await p.waitForTimeout(500); };
  const S = () => p.evaluate(() => JSON.parse(JSON.stringify(__proto.S)));
  const settle = (ms = 2700) => p.waitForTimeout(ms);
  const url = `${base}/index.html?now=${NOW}`;
  await p.goto(url); await p.waitForTimeout(400); await shot('loading-or-empty'); await p.waitForTimeout(900);
  const s0 = await S(); if (s0.todos.length || s0.habits.length) issues.push(`[${dev}] new user not empty`);
  await shot('empty-today'); await go('habits'); await shot('empty-habits'); await go('week'); await shot('empty-week'); await go('today');

  // ---- to-dos, custom ----
  await tap('[data-add="today"]'); await shot('todo-modal-empty');
  await p.fill('#tsName', '给物业打电话报修'); await tap('#tsDay [data-day=today]', 300); await p.fill('#tsTime', '16:30'); await p.fill('#tsNote', '报修电话 6688 1234'); await p.waitForTimeout(200); await shot('todo-modal-filled');
  await tap('#tsSave', 900); await shot('todo-1');
  await tap('#todayList .addrow'); await p.fill('#tsName', '买猫砂'); await tap('#tsSave', 900);
  await tap('#todayList .addrow'); await p.fill('#tsName', '交周报'); await tap('#tsDay [data-day=tmr]', 300); await tap('#tsSave', 900);
  await tap('#todayList .addrow'); await p.fill('#tsName', '去医院体检'); await tap('#tsDay [data-day=date]', 300); await p.fill('#tsDate', '2026-12-16'); await p.fill('#tsTime', '08:30'); await tap('#tsSave', 900);
  await tap('#todayList .addrow'); await p.fill('#tsName', '回快递员电话'); await tap('#tsDay [data-day=today]', 300); await p.fill('#tsTime', '11:00'); await p.waitForTimeout(200); await shot('todo-past-warning'); await tap('#tsSave', 900);
  await tap('#todayList .addrow'); await p.fill('#tsName', '晚上跑步 5 公里'); await tap('#tsDay [data-day=today]', 300); await p.fill('#tsTime', '20:00'); await p.waitForTimeout(200); await shot('todo-auto-otter'); await tap('#tsPose .op-change', 900); await tap('#tsPose [data-pose=mango]', 300); await tap('#tsSave', 900);
  await shot('todo-6-items');
  let s = await S(); notes.push(`${dev}: poses ${s.todos.map((t) => t.name + '→' + t.pose).join(', ')}`);

  // ---- 打卡 via presets and custom ----
  await go('habits');
  await tap('[data-preset="早睡"]'); await shot('habit-preset-popup'); await tap('#hsSave', 2800); await shot('habit-1-added');
  await tap('.chips.quick [data-preset="运动"]'); await tap('#hsSave', 2800);
  await tap('#addHabit'); await p.fill('#hsName', '背单词'); await p.waitForTimeout(200); await shot('habit-custom'); await tap('#hsSave', 2800);
  await tap('[data-checkin]', 900); await shot('checkin-pop'); await settle(); await shot('checked');
  await tap('[data-checkin] >> nth=0', 600); await shot('undo-confirm'); await tap('[data-undo-check]', 700); await shot('undone');
  await tap('[data-checkin] >> nth=0', 2800);
  s = await S(); const bei = s.habits.find((h) => h.name === '背单词');
  await tap(`[data-hmenu="${bei.id}"]`); await shot('habit-menu'); await tap(`[data-hedit="${bei.id}"]`);
  await p.fill('#hsName', '背 20 个单词'); await tap('#hsFreq [data-freq=weekly]', 200); await tap('#hsPlus', 150); await tap('#hsRemind [data-r=on]', 200); await tap('#hsPose .op-change', 900); await tap('#hsPose [data-pose=star]', 200); await shot('habit-edit'); await tap('#hsSave', 900); await shot('habit-edited');
  const yun = s.habits.find((h) => h.name === '运动');
  await tap(`[data-hmenu="${yun.id}"]`); await tap(`[data-hdel="${yun.id}"]`); await shot('habit-del-confirm'); await tap(`[data-hdelok="${yun.id}"]`, 900); await shot('habit-deleted');

  // ---- today actions ----
  await go('today'); await shot('today-with-habits');
  await tap('#overdue .snz[data-snooze="15m"]', 900); await shot('snoozed');
  await tap('#todayList .row:not(.done) .t', 2900); await shot('completed-one');
  s = await S(); const kuaidi = s.todos.find((t) => t.name === '回快递员电话');
  await idle(); await p.evaluate(() => __proto.setNow('2026-12-10T16:31:00')); await p.waitForTimeout(5600); await shot('due-banner');
  if (await p.locator('#push.show').count()) { await tap('#push', 800); await shot('single-from-banner'); await tap('#s-single .snz[data-snooze="1h"]', 900); await shot('single-snoozed'); await tap('#bigDone', 3600); await shot('single-done-back'); }
  else notes.push(`${dev}: no due banner appeared at 16:31`);
  await tap('#todayList .row.done .t', 700); await shot('undo-todo-confirm'); await tap('[data-undo-todo]', 800); await shot('undo-todo-done');
  const firstPending = await p.locator('#todayList .row:not(.done) [data-tmenu]').first().getAttribute('data-tmenu');
  await tap(`[data-tmenu="${firstPending}"]`); await tap(`[data-tedit="${firstPending}"]`); await p.fill('#tsTime', '21:45'); await tap('#tsSave', 900); await shot('todo-edited-sorted');
  const delId = await p.locator('#todayList .row:not(.done) [data-tmenu]').last().getAttribute('data-tmenu');
  await tap(`[data-tmenu="${delId}"]`); await tap(`[data-tdel="${delId}"]`); await tap(`[data-tdelok="${delId}"]`, 900); await shot('todo-deleted');

  // ---- persistence (server) ----
  await idle(); await p.waitForTimeout(300);
  const before = await S();
  await p.reload(); await p.waitForTimeout(1200);
  const after = await S();
  if (before.todos.length !== after.todos.length || before.habits.length !== after.habits.length) issues.push(`[${dev}] reload lost data`);
  const key = (x) => JSON.stringify({ t: x.todos.map((t) => [t.id, t.name, t.date, t.time, !!t.doneAt, t.pose, t.snoozes.length]).sort(), h: x.habits.map((h) => [h.id, h.name, h.freq, h.n, h.remind, h.pose, Object.keys(h.checks).sort()]).sort() });
  if (key(before) !== key(after)) issues.push(`[${dev}] server state differs from page state after reload:\n  page   ${key(before)}\n  server ${key(after)}`);
  await shot('after-reload');

  // ---- next day ----
  await p.evaluate(() => { __proto.setNow('2026-12-11T09:10:00'); return __proto.refresh(true); }); await p.waitForTimeout(800); await shot('next-day-today');
  await go('habits'); await shot('next-day-habits');
  await go('week'); await shot('next-day-week');
  await tap('[data-stat=miss]'); await shot('missed-sheet');
  const missedN = await p.locator('#info .ig-row').count();
  if (missedN) { await tap('#info [data-resched]', 800); await shot('resched-modal'); await tap('#tsDay [data-day=tmr]', 300); await p.fill('#tsTime', '10:00'); await tap('#tsSave', 900); await shot('rescheduled'); }
  await go('today'); await tap('.tab.plus', 800); await shot('backfill-sheet');
  if (await p.locator('#picks .pick').count()) { await p.fill('#evText', '昨晚 22 点前就睡啦'); await p.waitForTimeout(200); await tap('#shGo', 2900); await shot('backfilled'); }
  await go('habits'); await shot('habits-after-backfill');
  const bfd = p.locator('.dot.bfd'); if (await bfd.count()) { await bfd.first().click(); await p.waitForTimeout(700); await shot('badge-detail'); await tap('#info .info-x', 500); }

  // ---- week navigation ----
  await go('week'); await shot('week-current');
  await tap('#wkPrev', 500); await shot('week-prev');
  await tap('[data-thisweek] >> nth=-1', 500);
  for (let k = 0; k < 4; k++) await tap('#wkNext', 250); await shot('week-plus4');
  await tap('[data-stat=plan]', 600); await shot('plan-sheet'); await tap('#info .info-x', 500);
  const lbl2027 = await p.evaluate(() => __proto.weekLabel('2027-01-04') + ' | ' + __proto.weekLabel('2026-12-28') + ' | ' + __proto.weekLabel('2026-12-07'));
  notes.push(`${dev}: labels ${lbl2027}`);
  for (let k = 0; k < 60; k++) { if (await p.locator('#wkNext').isDisabled()) break; await p.locator('#wkNext').click(); }
  await p.waitForTimeout(300); await shot('week-max'); notes.push(`${dev}: last week label ${await p.locator('.wklbl').textContent()}, next disabled ${await p.locator('#wkNext').isDisabled()}`);
  await tap('.chip-back', 500); await shot('week-back');

  // ---- reset ----
  await go('today');
  const menuSel = dev === 'desk' ? '#s-today .caps' : '#s-today .hdr-more';
  await tap(menuSel, 600); await shot('menu'); await tap('[data-reset]', 500); await shot('reset-confirm'); await tap('[data-resetok]', 900); await shot('reset-done');
  s = await S(); if (s.todos.length || s.habits.length) issues.push(`[${dev}] reset left data`);
  await idle(); await p.reload(); await p.waitForTimeout(1200); s = await S(); if (s.todos.length || s.habits.length) issues.push(`[${dev}] reset not persisted`);

  // ---- demo / busy seed data is gone ----
  await p.goto(`${base}/index.html?busy&demo&now=${NOW}`); await p.waitForTimeout(1200); s = await S(); if (s.todos.length || s.habits.length) issues.push(`[${dev}] ?demo/?busy still seeds data`);
  await shot('no-demo');
  await b.close();
}
(async () => {
  for (const d of (process.env.DEVS || 'phone,small,desk').split(',')) { try { await run(d); } catch (e) { issues.push(`[${d}] CRASH ${e.message.split('\n')[0]}`); } }
  console.log(notes.join('\n'));
  console.log(issues.length ? issues.join('\n') : 'NO ISSUES');
})();
