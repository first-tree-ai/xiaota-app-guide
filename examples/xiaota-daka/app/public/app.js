// 小塔🦦打卡 · Mini App front end. The user's data lives on the server (/api, per signed-in user); the page keeps a copy (S)
// for instant feedback, sends every change to the server in order, and adopts the server's state when it answers.
// Business rules below mirror src/rules.js (the server is the source of truth; 小塔 uses the same rules through /mcp).
// Test hooks (?now clock, ?rec phone frame, window.__proto) only work on localhost.
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  if (!document.getElementById("todayBody") || !document.getElementById("habitsBody")) {
    try { if (!sessionStorage.getItem("xiaota-daka:stale-reload")) { sessionStorage.setItem("xiaota-daka:stale-reload", "1"); location.replace(location.pathname + "?r=" + Date.now()); return; } } catch (e) { /* ignore */ }
    if (window.__bootFail) window.__bootFail("页面版本不一致"); return;
  }
  const app = $("#app");
  app.addEventListener("scroll", () => { if (app.scrollTop || app.scrollLeft) { app.scrollTop = 0; app.scrollLeft = 0; } });
  const params = new URLSearchParams(location.search);
  const DEV = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (DEV && params.has("rec")) document.body.classList.add("rec");
  if (/MicroMessenger|Lark|Feishu|DingTalk/i.test(navigator.userAgent)) document.body.classList.add("inapp");

  // ---------- clock (real device time; tests can shift it with __proto.setNow) ----------
  let clockOffset = 0;
  if (DEV && params.get("now")) { const t = new Date(params.get("now")); if (!isNaN(t)) clockOffset = t - Date.now(); }
  const now = () => new Date(Date.now() + clockOffset);
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
  const today = () => ymd(now());
  const nowHM = () => hm(now());
  const weekStart = (s) => { const d = parseYmd(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
  const WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const WDS = ["一", "二", "三", "四", "五", "六", "日"];
  const md = (s) => { const d = parseYmd(s); return `${d.getMonth() + 1}月${d.getDate()}日`; };
  function dayLabel(s) {
    const t = today();
    if (s === t) return "今天";
    if (s === addDays(t, 1)) return "明天";
    if (s === addDays(t, -1)) return "昨天";
    const d = parseYmd(s);
    const y = d.getFullYear() !== now().getFullYear() ? `${d.getFullYear()}年` : "";
    return `${y}${md(s)} ${WD[d.getDay()]}`;
  }
  const minsBetween = (a, b) => Math.round((b - a) / 60000);
  const atDate = (day, time) => { const d = parseYmd(day); const [h, m] = (time || "00:00").split(":").map(Number); d.setHours(h, m, 0, 0); return d; };
  const esc = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);

  // ---------- otters ----------
  const P = (n) => `assets/otters/otter-${n}.webp`;
  const POSES = ["default", "wave", "heart", "cry", "star", "gym", "read", "music", "boba", "dizzy", "mango", "sleepy", "flat"];
  const POSE_NAME = { default: "歪头", wave: "打招呼", heart: "比心", cry: "哭哭", star: "星星眼", gym: "健身", read: "学习", music: "听歌", boba: "奶茶", dizzy: "忙晕了", mango: "芒果帽", sleepy: "困了", flat: "趴着" };
  POSES.forEach((n) => { const i = new Image(); i.src = P(n); });
  // keyword → otter, used for every to-do and 打卡 the user creates (they can change it in the edit popup)
  // keyword → otter for every to-do and 打卡 (first match wins). Mood otters (cry, dizzy, flat, heart, star) are never
  // auto-picked, except the star for shopping; all 13 stay selectable by hand. No hashing, no random fallback.
  const POSE_RULES = [
    [/电话|联系|预约/, "wave"],
    [/买|取|快递|超市|购物/, "star"],
    [/睡|觉/, "sleepy"],
    [/冥想|放松|休息|听歌|音乐/, "music"],
    [/跑|运动|健身|走路|散步|锻炼|瑜伽|骑车|游泳|跳绳|拉伸|打球/, "gym"],
    [/笔记|整理|写|学|读|书|复习|背|课/, "read"],
    [/约/, "wave"],
    [/吃|饭|早餐|午餐|晚餐/, "wave"],
    [/水|喝|茶|咖啡/, "boba"],
    [/视频|剪|工作|报告|开会|文档|邮件|方案/, "default"],
  ];
  function poseFor(name) {
    const s = name || "";
    for (let i = 0; i < POSE_RULES.length; i++) if (POSE_RULES[i][0].test(s)) return POSE_RULES[i][1];
    return "default";
  }

  const poseIc = (pose, s, cls = "") => `<span class="pose-ic${cls ? " " + cls : ""}" style="--s:${s}px"><img src="${P(pose)}" alt=""></span>`;
  const otters = [];
  function figHTML(pose) {
    if (pose === "music") return `<img src="assets/otters/otter-music-body.webp" alt=""><img class="head" src="assets/otters/otter-music-head.webp" alt="小塔">`;
    return `<img src="${P(pose)}" alt="小塔">` + (pose === "default" ? `<i class="lid l"></i><i class="lid r"></i>` : "");
  }
  function makeOtter(w) {
    const s = +w.dataset.otter, base = w.dataset.pose || "default";
    w.innerHTML = `<div class="otter" style="--s:${s}px"><div class="rig"><div class="fig"></div></div><i class="alert">!</i></div>` +
      (s >= 60 ? `<div class="notes"><span class="note" style="left:${s * 0.9}px;top:${s * 0.3}px">♪</span><span class="note" style="left:${-s * 0.02}px;top:${s * 0.32}px">♫</span><span class="note" style="left:${s * 0.82}px;top:${s * 0.06}px">♪</span></div>` : "");
    const o = w.firstElementChild;
    o.dataset.base = base;
    setPose(o, base, 0, true);
    o.addEventListener("click", (e) => { e.stopPropagation(); o._egg = (o._egg || 0) + 1; setPose(o, o._egg % 2 ? "boba" : "mango", 1800); });
    otters.push(o);
    return o;
  }
  function setPose(o, pose, hold = 0, quiet = false) {
    if (!o) return;
    clearTimeout(o._t); o._t = 0;
    if (o.dataset.pose !== pose) {
      o.dataset.pose = pose;
      const f = o.querySelector(".fig");
      f.innerHTML = figHTML(pose);
      o.parentElement.classList.toggle("music", pose === "music");
      if (!quiet) { f.classList.remove("swap"); void f.offsetWidth; f.classList.add("swap"); }
    }
    if (hold) o._t = setTimeout(() => { o._t = 0; setPose(o, o.dataset.base); }, hold);
  }
  function setBase(o, pose) { if (!o) return; o.dataset.base = pose; if (!o._t && o.dataset.pose !== "music") setPose(o, pose); }
  $$("[data-otter]").forEach(makeOtter);
  const todayO = $("#s-today .otter"), habitO = $("#s-habits .otter"), singleO = $("#s-single .otter");
  let lastTap = Date.now();
  document.addEventListener("pointerdown", () => {
    lastTap = Date.now();
    otters.forEach((o) => { if (o.dataset.pose === "music" && o.dataset.base !== "music") setPose(o, o.dataset.base); });
  }, true);
  setInterval(() => {
    if (Date.now() - lastTap < 8000) return;
    otters.forEach((o) => { if (o.dataset.pose === "default" && o.closest(".screen.on")) setPose(o, "music"); });
  }, 1000);
  function happy(o, pose = "heart", hold = 2200) {
    if (!o) return;
    setPose(o, pose, hold);
    o.classList.remove("happy"); void o.offsetWidth; o.classList.add("happy");
    setTimeout(() => o.classList.remove("happy"), 900);
  }

  // ---------- effects ----------
  const fx = $("#fx");
  const COLORS = ["#FDCC03", "#ffb800", "#8a5a00", "#ffe680", "#ff9f6b", "#7fd1ae"];
  function burst(el, n = 22) {
    if (!el || !el.isConnected) return;
    const a = app.getBoundingClientRect(), r = el.getBoundingClientRect();
    const x = r.left - a.left + r.width / 2, y = r.top - a.top + r.height / 2;
    for (let i = 0; i < n; i++) {
      const b = document.createElement("i");
      b.className = "bit" + (i % 3 ? "" : " c"); b.style.background = COLORS[i % COLORS.length];
      b.style.left = x + "px"; b.style.top = y + "px";
      fx.appendChild(b);
      const ang = Math.random() * Math.PI * 2, d = 50 + Math.random() * 90;
      const dx = Math.cos(ang) * d, dy = Math.sin(ang) * d - 40;
      b.animate([
        { transform: "translate(-50%,-50%) scale(.4) rotate(0)", opacity: 1 },
        { transform: `translate(${dx}px,${dy}px) scale(1) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: .55 },
        { transform: `translate(${dx * 1.1}px,${dy + 90}px) scale(.8) rotate(${Math.random() * 720}deg)`, opacity: 0 },
      ], { duration: 1100 + Math.random() * 400, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = () => b.remove();
    }
  }
  function sparkle(el) {
    const a = app.getBoundingClientRect(), r = el.getBoundingClientRect();
    const x = r.left - a.left + r.width / 2, y = r.top - a.top + r.height / 2;
    const glyphs = ["✦", "✧", "★", "✨", "💛"];
    for (let i = 0; i < 26; i++) {
      const b = document.createElement("i");
      b.textContent = glyphs[i % glyphs.length];
      b.style.cssText = `position:absolute;left:${x}px;top:${y}px;font-style:normal;font-size:${12 + Math.random() * 14}px;color:${["#FDCC03", "#ffb800", "#fff3b0", "#ff9f6b"][i % 4]};text-shadow:0 0 6px rgb(255 210 60/.8);z-index:2`;
      fx.appendChild(b);
      const ang = (i / 26) * Math.PI * 2 + Math.random() * .3, dist = r.width * (.55 + Math.random() * .5);
      b.animate([
        { transform: "translate(-50%,-50%) scale(.2)", opacity: 0 },
        { transform: `translate(calc(-50% + ${Math.cos(ang) * dist * .7}px),calc(-50% + ${Math.sin(ang) * dist * .7}px)) scale(1.1)`, opacity: 1, offset: .4 },
        { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px),calc(-50% + ${Math.sin(ang) * dist + 30}px)) scale(.6) rotate(${Math.random() * 180}deg)`, opacity: 0 },
      ], { duration: 1100 + Math.random() * 500, easing: "cubic-bezier(.2,.8,.3,1)" }).onfinish = () => b.remove();
    }
  }
  function pulse(el) { el.animate([{ transform: "scale(1)" }, { transform: "scale(1.25)" }, { transform: "scale(1)" }], { duration: 320, easing: "cubic-bezier(.3,1.6,.5,1)" }); }
  // center pop: the otter springs into the middle, holds ~1.2 s, then flies back to its item; a tap ends it early
  const pop = $("#pop"), popFig = $("#popFig"), popLine = $("#popLine"), popCard = $("#popCard");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let popState = null, popLive = null;
  function centerPop(pose, line, src) {
    return new Promise((done) => {
      if (popLive) popLive.kill();
      popFig.querySelector("img").src = P(pose);
      popLine.innerHTML = line;
      pop.classList.add("show");
      const st = { anims: [], timer: 0, ended: false, killed: false };
      popState = st; popLive = st;
      st.kill = () => {
        if (st.killed) return; st.killed = true; st.ended = true; clearTimeout(st.timer);
        st.anims.forEach((x) => x.cancel());
        if (popState === st) popState = null;
        if (popLive === st) { popLive = null; pop.classList.remove("show"); }
        done();
      };
      if (reduce.matches) st.anims.push(popCard.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: "forwards" }));
      else {
        st.anims.push(popCard.animate([
          { transform: "translateY(70vh) scale(.35)", opacity: 0 },
          { transform: "translateY(-6%) scale(1.08)", opacity: 1, offset: .62 },
          { transform: "translateY(2%) scale(.97)", offset: .82 },
          { transform: "none", opacity: 1 },
        ], { duration: 620, easing: "cubic-bezier(.2,.9,.3,1)", fill: "forwards" }));
        st.anims.push(popLine.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 0, offset: .5 }, { opacity: 1, transform: "none" }], { duration: 700, fill: "forwards" }));
        setTimeout(() => !st.ended && sparkle(popFig), 260);
      }
      st.finish = (instant) => {
        if (st.ended) return; st.ended = true; clearTimeout(st.timer);
        if (popState === st) popState = null;
        if (instant) return st.kill();
        pop.classList.remove("show");
        st.anims.forEach((x) => x.cancel()); st.anims = [];
        setTimeout(() => st.kill(), 900);
        let t = typeof src === "function" ? src() : src;
        if (t && (!t.isConnected || !t.getClientRects().length || t.getBoundingClientRect().height < 4)) t = null;
        let a;
        if (reduce.matches || !t) a = popCard.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220 });
        else {
          const c = popCard.getBoundingClientRect(), r = t.getBoundingClientRect();
          const dx = r.left + r.width / 2 - (c.left + c.width / 2), dy = r.top + r.height / 2 - (c.top + c.height / 2);
          a = popCard.animate([
            { transform: "none", opacity: 1 },
            { transform: "scale(1.06)", opacity: 1, offset: .18 },
            { transform: `translate(${dx}px,${dy}px) scale(.12)`, opacity: .15, offset: .92 },
            { transform: `translate(${dx}px,${dy}px) scale(.1)`, opacity: 0 },
          ], { duration: 480, easing: "cubic-bezier(.5,0,.8,.4)" });
        }
        st.anims.push(a);
        a.onfinish = () => { st.kill(); t && !reduce.matches && pulse(t); };
      };
      st.timer = setTimeout(() => st.finish(false), (reduce.matches ? 200 : 620) + 900);
    });
  }
  document.addEventListener("pointerdown", () => { if (popState) popState.finish(false); }, true);
  // rapid ticking: one center pop per burst; completions within BURST_MS of the previous one only update the line
  // to a combo (or show a small toast once the pop is gone) and do the inline micro-animations
  const BURST_MS = 4000;
  let burstN = 0, burstAt = 0, burstKind = "";
  function celebrate(kind, pose, line, src) {
    const t = Date.now();
    if (t - burstAt < BURST_MS) {
      burstN++; burstAt = t; if (kind !== burstKind) burstKind = "mix";
      const combo = burstKind === "habit" ? `连打 ${burstN} 个卡！🔥` : `连着搞定 ${burstN} 件！🎉`;
      if (popLive) { popLine.innerHTML = combo; popLine.animate([{ transform: "scale(1.15)" }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.3,1.6,.5,1)" }); }
      else toast(combo);
      return Promise.resolve();
    }
    burstN = 1; burstAt = t; burstKind = kind;
    return centerPop(pose, line, src);
  }
  // a second tap on something just finished is a fast double tap, not a request to undo it
  const recent = (x) => !!x && !!x._tapAt && Date.now() - x._tapAt < 1500;
  let tt;
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => el.classList.remove("show"), 2000); }
  // speech bubbles: a short reaction ("lead") shows for a few seconds, then the line goes back to the state summary
  const leads = {};
  function say(sel, html, keep = 0) {
    const b = $(sel);
    if (keep) { leads[sel] = { html, until: Date.now() + keep }; setTimeout(() => { if (!popLive && !anyOpen()) renderAll(); }, keep + 50); }
    if (b.innerHTML === html) return;
    b.innerHTML = html; b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
  }
  const leadFor = (sel) => (leads[sel] && leads[sel].until > Date.now() ? leads[sel].html : null);

  // ---------- state (server-backed) ----------
  const blank = () => ({ todos: [], habits: [] });
  let S = blank();
  let loaded = false, needLogin = false, loadErr = "", lastTz = "";
  // server state → S (same shape as the prototype); keeps the "just tapped" marks so a fast double tap isn't an undo
  function adopt(st) {
    const taps = {};
    [].concat(S.todos, S.habits).forEach((x) => { if (x._tapAt) taps[x.id] = x._tapAt; });
    const okDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
    const todos = (Array.isArray(st.todos) ? st.todos : []).filter((t) => t && typeof t.id === "string" && typeof t.name === "string" && okDay(t.date))
      .map((t) => Object.assign({ note: "", time: "", remind: false, pose: "default", poseAuto: true, doneAt: null, ev: null }, t, { snoozes: Array.isArray(t.snoozes) ? t.snoozes : [] }));
    const habits = (Array.isArray(st.habits) ? st.habits : []).filter((h) => h && typeof h.id === "string" && typeof h.name === "string" && okDay(h.created))
      .map((h) => Object.assign({ pose: "default", poseAuto: true, freq: "daily", n: 7, remind: "" }, h, { checks: h.checks && typeof h.checks === "object" ? h.checks : {} }));
    [].concat(todos, habits).forEach((x) => { if (POSES.indexOf(x.pose) < 0) x.pose = "default"; if (taps[x.id]) x._tapAt = taps[x.id]; });
    S = { todos, habits };
    if (st.tz) lastTz = st.tz;
    if (!loaded) { loaded = true; todos.filter(isOverdue).forEach((t) => notified.add(t.id)); }
  }
  // ---- API: same-origin JSON; the apps gateway adds who the user is ----
  function api(method, path, body) {
    const h = { accept: "application/json" };
    if (method !== "GET") h["content-type"] = "application/json";
    if (DEV && clockOffset) h["x-daka-now"] = now().toISOString();
    return fetch("/api" + path, { method, headers: h, credentials: "same-origin", body: method === "GET" ? undefined : JSON.stringify(body || {}) })
      .then((r) => r.json().catch(() => ({})).then((j) => {
        if (r.status === 401) { needLogin = true; throw Object.assign(new Error("login"), { code: "LOGIN" }); }
        if (!r.ok) throw Object.assign(new Error(j.message || "出错了"), { code: j.error || "HTTP_" + r.status, status: r.status });
        return j;
      }));
  }
  // every change goes to the server in order; when the queue drains, the server's answer becomes the truth
  let chain = Promise.resolve(), pendingN = 0, renderWanted = false;
  function send(method, path, body) {
    pendingN++;
    chain = chain.then(() => api(method, path, body)).then((st) => {
      pendingN--;
      if (!pendingN) { adopt(st); if (renderWanted) { renderWanted = false; scheduleRender(); } }
    }, (e) => {
      pendingN--;
      if (e.code === "LOGIN") { scheduleRender(); return; }
      toast(e.status === 429 ? "点得太快啦，歇一下再试" : e.message && e.status && e.status < 500 ? e.message : "网络不太好，刚才的改动没存上");
      if (!pendingN) refresh(true);
    });
    return chain;
  }
  let renderTimer = 0;
  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => { if (popLive || anyOpen()) scheduleRender(); else renderAll(); }, 120);
  }
  function refresh(render) {
    return api("GET", "/state").then((st) => { if (pendingN) return; adopt(st); loadErr = ""; if (render) scheduleRender(); }, (e) => {
      if (e.code !== "LOGIN") loadErr = "网络不太好，点这里重试";
      scheduleRender();
    });
  }
  const nid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const todos = () => S.todos;
  const habits = () => S.habits;
  const byId = (id) => S.todos.find((t) => t.id === id) || S.habits.find((h) => h.id === id);

  // to-dos: { id, name, note, date, time, remind, pose, createdAt, doneAt, ev, snoozes:[{day,at,to}] }
  const isDone = (t) => !!t.doneAt;
  const doneDay = (t) => (t.ev ? t.date : ymd(new Date(t.doneAt)));
  const isOverdue = (t) => !isDone(t) && !!t.time && t.date === today() && t.time < nowHM();
  const isMissed = (t) => !isDone(t) && t.date < today() && !!t.time; // timed and the day has passed → 溜走的
  const isCarried = (t) => !isDone(t) && t.date < today() && !t.time; // 随时 items roll over to today
  const isTodayPending = (t) => !isDone(t) && ((t.date === today() && !isOverdue(t)) || isCarried(t));
  const tsort = (a, b) => ((a.time || "99:99") + a.createdAt).localeCompare((b.time || "99:99") + b.createdAt);

  // 打卡: { id, name, pose, freq:'daily'|'weekly', n, remind, created:'YYYY-MM-DD', checks:{ day:{ at, ev? } } }
  const checked = (h, d) => !!h.checks[d];
  function streak(h) {
    let d = checked(h, today()) ? today() : addDays(today(), -1), n = 0;
    while (checked(h, d)) { n++; d = addDays(d, -1); }
    return n;
  }
  const weekChecks = (h, ws) => [0, 1, 2, 3, 4, 5, 6].filter((i) => checked(h, addDays(ws, i))).length;
  const doneToday = (h) => checked(h, today());
  // still needed today: daily habits not done; weekly ones until the week's target is met
  const neededToday = (h) => !doneToday(h) && (h.freq === "daily" || weekChecks(h, weekStart(today())) < h.n);

  // ---------- navigation ----------
  const order = ["today", "habits", "week", "single"];
  let cur = "today";
  function go(name) {
    if (name === cur) return;
    const from = $(`#s-${cur}`), to = $(`#s-${name}`);
    const fwd = order.indexOf(name) > order.indexOf(cur);
    from.classList.remove("on"); from.classList.toggle("left", fwd);
    to.classList.remove("left"); to.style.transform = fwd ? "translateX(24px)" : "translateX(-24px)";
    void to.offsetWidth; to.style.transform = ""; to.classList.add("on"); to.scrollTop = 0;
    cur = name;
    $$(".tab").forEach((t) => t.classList.toggle("on", t.dataset.go === name));
    $("#tabbar").style.display = name === "single" ? "none" : "";
    $("#push").classList.remove("show");
    if (name === "week") renderWeek();
  }
  document.addEventListener("click", (e) => { const g = e.target.closest("[data-go]"); if (g) go(g.dataset.go); });

  // ---------- render ----------
  const fresh = new Set(); // ids that get an entrance animation on the next render
  const enter = (id) => (fresh.has(id) ? " enter" : "");
  function renderAll() {
    renderClock(); renderToday(); renderHabits(); renderWeek();
    if (cur === "single") renderSingle();
    fresh.clear();
  }
  function renderClock() {
    $$(".clock").forEach((c) => (c.textContent = nowHM()));
    const d = now(); $("#todayDate").innerHTML = `<b>${d.getMonth() + 1}月${d.getDate()}日</b>${WD[d.getDay()]}`;
  }

  // ① 今天
  const SNOOZE = [
    { k: "15m", short: "晚 15 分", long: "15 分钟后" },
    { k: "1h", short: "1 小时后", long: "1 小时后" },
    { k: "eve", short: "今晚", long: "今晚 20:00" },
  ];
  const fmtMins = (m) => (m < 60 ? `${Math.max(1, m)} 分钟` : m < 1440 ? `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ""}` : `${Math.floor(m / 1440)} 天`);
  function todoRow(t, where) {
    const done = isDone(t), od = where === "overdue";
    const subs = [];
    if (isCarried(t)) subs.push(`从${dayLabel(t.date)}带过来的`);
    if (where === "later") subs.push(dayLabel(t.date));
    if (t.rescheduledFrom && !done) subs.push(`从${md(t.rescheduledFrom)}挪过来的`);
    if (t.note) subs.push(esc(t.note));
    if (t.time && !t.remind && !done) subs.push("不提醒");
    const late = od ? `<div class="late"><span class="bell">🔔</span>${t.time} · 已过 ${fmtMins(minsBetween(atDate(t.date, t.time), now()))}${t.snoozes.length ? ` · 晚点过 ${t.snoozes.length} 次` : ""}</div>` : "";
    const tm = done ? `✓ ${t.ev ? "补录" : hm(new Date(t.doneAt))}` : t.time ? `${t.remind ? "⏰ " : ""}${t.time}` : "随时";
    return `<div class="row${done ? " done" : ""}${enter(t.id)}" data-id="${t.id}"><span class="chk${done ? " on" : ""}">${done ? "✓" : ""}</span>${poseIc(t.pose, 30, "ava")}<div class="t"><div class="tname"${od ? ` data-open="${t.id}"` : ""}>${esc(t.name)}</div>${late || (subs.length ? `<div class="sub">${subs.join(" · ")}</div>` : "")}</div>${od ? "" : `<span class="tm">${tm}</span>`}<button class="tmore" data-tmenu="${t.id}" aria-label="更多">⋯</button></div>` +
      (od ? `<div class="acts" data-item="${t.id}"><button class="btn" data-done="${t.id}">完成</button><span class="snooze">${SNOOZE.map((s) => `<button class="snz" data-snooze="${s.k}" data-id="${t.id}">${s.short}</button>`).join("")}</span></div>` : "");
  }
  const addRow = (where) => `<div class="addrow" data-add="${where}" role="button" tabindex="0" aria-label="加一件"><span class="addplus">＋</span></div>`;
  // before the first answer from the server: a loading card, or the login card, or a retry card
  function gate(sel, sayAt) {
    if (loaded && !needLogin) return false;
    let h;
    if (needLogin) h = `<div class="card empty login">${poseIc("wave", 64)}<div class="empty-t"><b>先登录一下</b><span>用 openTag 登录后，待办和打卡就存在小塔这里，手机和小塔看到的是同一份。</span></div><a class="btn" href="/auth/login?next=${encodeURIComponent(location.pathname)}">用 openTag 登录</a><p class="login-hint">只在微信里用小塔？对小塔说「帮我登录网页」，打开它发来的链接，把页面上的 8 位码发给小塔，然后在微信里重新打开这个应用就会自动登录。如果微信弹出安全提示，点「继续访问」即可。</p></div>`;
    else if (loadErr) h = `<button class="card empty slim retry" data-retry>${poseIc("dizzy", 64)}<div class="empty-t"><b>没拿到你的清单</b><span>${loadErr}</span></div></button>`;
    else h = `<div class="card empty slim loading">${poseIc("read", 64)}<div class="empty-t"><b>稍等～</b><span>我去拿你的清单</span></div></div>`;
    $(sel).innerHTML = h;
    if (sayAt) say(sayAt, needLogin ? "嗨，我是小塔～ 登录后我帮你记着要做的事 ✍️" : loadErr ? "网好像断了一下 😵‍💫" : "稍等，我去拿你的清单～");
    return true;
  }
  document.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) { loadErr = ""; renderAll(); boot(); } });
  function renderToday() {
    if (gate("#todayBody", "#todaySay")) return;
    const all = todos();
    const overdue = all.filter(isOverdue).sort(tsort);
    const pend = all.filter(isTodayPending).sort(tsort);
    const doneT = all.filter((t) => isDone(t) && !t.ev && doneDay(t) === today()).sort((a, b) => a.doneAt.localeCompare(b.doneAt));
    const tmr = all.filter((t) => !isDone(t) && t.date === addDays(today(), 1)).sort(tsort);
    const later = all.filter((t) => !isDone(t) && t.date > addDays(today(), 1)).sort((a, b) => (a.date + (a.time || "99")).localeCompare(b.date + (b.time || "99")));
    const hs = habits();
    const leftN = overdue.length + pend.length;
    let h = `<div class="sec todo-h">今日待办${leftN ? `<span class="cnt">${leftN}</span>` : ""}</div>`;
    if (overdue.length) h += `<div class="subsec od">⏰ 已过点</div><div class="card overdue" id="overdue">${overdue.map((t) => todoRow(t, "overdue")).join("")}</div>`;
    if (!overdue.length && !pend.length && !doneT.length) {
      const any = all.length > 0;
      h += `<div class="card empty${any ? " slim" : ""}">${poseIc(any ? "flat" : "wave", 64)}<div class="empty-t"><b>${any ? "今天没有安排～" : "今天还空空的～"}</b><span>${any ? "想到要做的事就记一下，到点我喊你" : "有什么要做的？记下来，到点我喊你"}</span></div><button class="btn" data-add="today">＋ 加一件</button></div>`;
    } else {
      h += `${overdue.length ? `<div class="subsec">接下来</div>` : ""}<div class="card list" id="todayList">${pend.map((t) => todoRow(t)).join("")}${doneT.map((t) => todoRow(t)).join("")}${addRow("today")}</div>`;
    }
    if (tmr.length) h += `<div class="subsec">明天</div><div class="card list" id="tmrList">${tmr.map((t) => todoRow(t)).join("")}</div>`;
    if (later.length) h += `<div class="subsec">以后</div><div class="card list" id="laterList">${later.map((t) => todoRow(t, "later")).join("")}</div>`;
    h += `<div class="sec habit-h">今日打卡</div>`;
    if (!hs.length) h += `<div class="card empty slim go-habits" data-go="habits">${poseIc("star", 44)}<div class="empty-t"><b>还没有打卡项</b><span>早睡、喝水、运动……挑一个开始吧</span></div><span class="chev">›</span></div>`;
    else h += `<div class="card"><div class="habits">${hs.map((x) => {
      const dn = doneToday(x), s = streak(x);
      const sub = x.freq === "weekly" ? `本周 ${weekChecks(x, weekStart(today()))}/${x.n}` : dn ? `✓ 连续 ${s} 天` : s ? `连续 ${s} 天` : "还没打卡";
      return `<div class="hb${dn ? " on" : ""}${fresh.has(x.id) ? " bounce" : ""}" data-hb="${x.id}">${poseIc(x.pose, 34)}<span class="tname">${esc(x.name)}</span><small>${sub}</small></div>`;
    }).join("")}</div></div>`;
    $("#todayBody").innerHTML = h;
    // otter + bubble follow the same state
    todayO.classList.toggle("alerting", overdue.length > 0);
    setBase(todayO, overdue.length >= 2 ? "dizzy" : "default");
    const left = overdue.length + pend.length;
    let line;
    if (!all.length && !hs.length) line = "嗨，我是小塔～ 今天想做点什么？告诉我，我帮你记着 ✍️";
    else if (!left && doneT.length) line = "今天全搞定啦～ 去歇会儿吧 🛋️";
    else if (!left) line = tmr.length ? `今天没事啦，明天有 <em>${tmr.length} 件</em>，到点我喊你～` : "今天没有安排，想到什么随时记下来～";
    else if (overdue.length >= 2) line = `过点的堆了 <em>${overdue.length} 件</em>，我有点晕 😵‍💫 先挑最急的？`;
    else if (overdue.length === 1) line = `「${esc(overdue[0].name)}」已经过点啦，先把它搞定？${pend.length ? `还有 <em>${pend.length} 件</em>我帮你盯着 👀` : ""}`;
    else { const nx = pend.find((t) => t.time) || pend[0]; line = `今天还有 <em>${left} 件</em>～ ${nx.time ? `下一件是 ${nx.time} 的「${esc(nx.name)}」` : `先做「${esc(nx.name)}」？`}`; }
    say("#todaySay", leadFor("#todaySay") || line);
  }

  // ② 打卡
  const PRESETS = [
    { name: "早睡", icon: "🌙", freq: "daily", n: 7, remind: "22:30" },
    { name: "喝水", icon: "💧", freq: "daily", n: 7, remind: "10:00" },
    { name: "运动", icon: "🏃", freq: "weekly", n: 3, remind: "19:00" },
    { name: "读书", icon: "📖", freq: "daily", n: 7, remind: "21:30" },
    { name: "吃早饭", icon: "🍳", freq: "daily", n: 7, remind: "08:00" },
    { name: "冥想", icon: "🧘", freq: "daily", n: 7, remind: "22:00" },
  ];
  const freqText = (h) => (h.freq === "weekly" ? `每周 ${h.n} 次` : "每天");
  function habitCard(h) {
    const ws = weekStart(today());
    const dots = [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const d = addDays(ws, i), c = h.checks[d], isT = d === today();
      let cls, txt = "", extra = "";
      if (c) { cls = "d-ok" + (c.ev ? " bfd" : "") + (isT && fresh.has(h.id) ? " fill" : ""); txt = "✓"; }
      else if (d < h.created) cls = "d-pre";
      else if (isT) { cls = "d-today"; txt = "?"; }
      else if (d > today()) cls = "d-fut";
      else { cls = h.freq === "daily" ? "d-miss" : "d-off"; txt = h.freq === "daily" ? "·" : ""; extra = `<span class="bf" data-bf="h:${h.id}:${d}">补录</span>`; }
      return `<div class="wd${isT ? " today" : ""}">${isT ? "今天" : WDS[i]}<div class="dot ${cls}" data-day="${d}" data-h="${h.id}"${c && c.ev ? ` data-evk="h:${h.id}:${d}"` : ""}>${txt}</div>${extra}</div>`;
    }).join("");
    const s = streak(h), wk = weekChecks(h, ws), dn = doneToday(h);
    const broke = !s && checked(h, addDays(today(), -2)) && !checked(h, addDays(today(), -1));
    const sub = h.freq === "weekly" ? `${freqText(h)} · 本周 <span class="num">${wk}</span>/${h.n}` :
      s ? `<span class="fl">🔥</span> 连续 <span class="num">${s}</span> 天` : broke ? "连续 0 天 · 昨天断了" : "每天 · 还没开始";
    return `<div class="card habit${enter(h.id)}" data-habit="${h.id}"><div class="htop"><span class="hico">${poseIc(h.pose, 42)}</span><div class="hname">${esc(h.name)}<small class="streak${!s && h.freq === "daily" ? " zero" : ""}">${sub}${h.remind ? ` · ⏰ ${h.remind}` : ""}</small></div>` +
      `<button class="btn sm${dn ? " did" : ""}" data-checkin="${h.id}">${dn ? "✓ 已打卡" : "打卡"}</button><button class="hmore" data-hmenu="${h.id}" aria-label="更多">⋯</button></div><div class="week">${dots}</div>` +
      (h.freq === "weekly" ? `<div class="prog"><i style="width:${Math.min(100, Math.round(wk / h.n * 100))}%"></i></div>` : "") + `</div>`;
  }
  function renderHabits() {
    if (gate("#habitsBody", "#habitSay")) return;
    const hs = habits();
    let h;
    if (!hs.length) {
      h = `<div class="card empty">${poseIc("star", 64)}<div class="empty-t"><b>想养成什么好习惯？</b><span>点一个就能开始，时间和频率加之前都能改</span></div></div>
        <div class="presets">${PRESETS.map((p) => `<button class="preset" data-preset="${p.name}">${poseIc(poseFor(p.name), 40)}<b>${p.icon} ${p.name}</b><small>${freqText(p)} · ⏰ ${p.remind}</small></button>`).join("")}</div>
        <button class="card hint hintcard" id="addHabit" data-addhabit aria-label="加新打卡">${poseIc("read", 30)}<span class="hint-t">没有想要的？点这里自己写一个，或者直接跟我说，比如<b>「每天提醒我读 10 页书」</b></span><span class="hint-plus">＋</span></button>`;
    } else {
      const used = new Set(hs.map((x) => x.name));
      const more = PRESETS.filter((p) => !used.has(p.name));
      h = hs.map(habitCard).join("") +
        `<button class="card hint hintcard" id="addHabit" data-addhabit aria-label="加新打卡">${poseIc("read", 30)}<span class="hint-t">想加新打卡？点这里加，或者直接跟我说一声，比如<b>「每天提醒我读 10 页书」</b></span><span class="hint-plus">＋</span></button>` +
        (more.length ? `<div class="chips quick"><span class="q-lbl">推荐</span>${more.map((p) => `<button data-preset="${p.name}">${p.icon} ${p.name}</button>`).join("")}</div>` : "");
    }
    $("#habitsBody").innerHTML = h;
    const need = hs.filter(neededToday), best = hs.filter((x) => x.freq === "daily").sort((a, b) => streak(b) - streak(a))[0];
    let line;
    if (!hs.length) line = "想养成什么好习惯？挑一个，我陪你一起 💪";
    else if (!need.length) line = "今天的打卡全完成啦 ✨ 明天继续～";
    else if (best && streak(best) >= 2) line = `今天还有 <em>${need.length} 个</em>打卡～「${esc(best.name)}」已经连续 ${streak(best)} 天了，别断哦 🔥`;
    else line = `今天还有 <em>${need.length} 个</em>打卡，先挑最简单的开始吧～`;
    say("#habitSay", leadFor("#habitSay") || line);
  }

  // ③ 记录 (weeks from the start of 2026 through the end of 2027)
  const MIN_WS = weekStart("2026-01-01"), MAX_WS = weekStart("2027-12-31");
  let weekWs = null, selDay = null;
  const curWs = () => weekStart(today());
  function weekLabel(ws) {
    const we = addDays(ws, 6), a = parseYmd(ws), b = parseYmd(we), y = now().getFullYear();
    const cross = b.getFullYear() !== a.getFullYear();
    const ya = a.getFullYear() !== y || cross ? `${a.getFullYear()}年` : "";
    const yb = cross ? `${b.getFullYear()}年` : "";
    const right = cross || a.getMonth() !== b.getMonth() ? `${yb}${b.getMonth() + 1}月${b.getDate()}日` : `${b.getDate()}日`;
    return `${ya}${a.getMonth() + 1}月${a.getDate()}日 – ${right}`;
  }
  function weekData(ws) {
    const we = addDays(ws, 6), inW = (d) => d >= ws && d <= we, all = todos();
    const done = all.filter((t) => isDone(t) && inW(doneDay(t)));
    const late = [];
    all.forEach((t) => {
      const per = {};
      t.snoozes.forEach((s) => { if (inW(s.day)) (per[s.day] = per[s.day] || []).push(s); });
      Object.entries(per).forEach(([day, ss]) => late.push({ day, t, times: ss.length, to: ss[ss.length - 1].to }));
    });
    const missed = all.filter((t) => isMissed(t) && inW(t.date));
    const planned = all.filter((t) => !isDone(t) && !isMissed(t) && (inW(t.date) || (inW(today()) && isCarried(t))));
    return { we, done, late, lateTimes: late.reduce((n, l) => n + l.times, 0), missed, planned };
  }
  function habitRate(h, ws) {
    const we = addDays(ws, 6), got = weekChecks(h, ws);
    if (h.freq === "weekly") return { got, due: we < h.created ? 0 : h.n };
    let due = 0;
    for (let i = 0; i < 7; i++) if (addDays(ws, i) >= h.created) due++;
    return { got, due };
  }
  function planOn(d) { return todos().filter((t) => !isDone(t) && !isMissed(t) && (t.date === d || (d === today() && isCarried(t)))); }
  function renderWeek() {
    if (!weekWs) weekWs = curWs();
    if (!loaded || needLogin) { $("#wkLabel").textContent = weekLabel(weekWs); gate("#weekBody"); return; }
    const ws = weekWs, W = weekData(ws), isCur = ws === curWs(), future = ws > curWs();
    $("#wkLabel").innerHTML = `<button class="wklbl" data-cal aria-label="打开日历">${weekLabel(ws)}<span class="cal-ic">▾</span></button>${isCur ? "" : `<button class="chip-back" data-thisweek>回到本周</button>`}`;
    $("#wkPrev").disabled = ws <= MIN_WS; $("#wkNext").disabled = ws >= MAX_WS;
    const hs = habits().filter((h) => h.created <= W.we);
    const anything = W.done.length || W.lateTimes || W.missed.length || W.planned.length || hs.length;
    let h = `<div class="stats">
      <button class="st main" data-stat="done"><b>${W.done.length}</b><span>${future ? "已完成" : "本周完成"} ›</span></button>
      <button class="st" data-stat="${future ? "plan" : "late"}"><b>${future ? W.planned.length : W.lateTimes}</b><span>${future ? "计划中" : "晚点了几次"} ›</span></button>
      <button class="st miss" data-stat="miss">${W.missed.length ? poseIc("cry", 24) : ""}<b>${W.missed.length}</b><span>溜走的 ›</span></button></div>`;
    if (!anything) {
      h += `<div class="card empty">${poseIc(future ? "read" : "sleepy", 64)}<div class="empty-t"><b>${future ? "这周还没有安排～" : isCur ? "这周还没有记录～" : "这周没有记录～"}</b><span>${future ? "提前记下的事会出现在这里" : "做完的事和打卡都会记在这里"}</span></div>${isCur || future ? `<button class="btn" data-add="${future ? "future" : "today"}">＋ 加一件</button>` : `<button class="btn ghost" data-thisweek>回到本周</button>`}</div>`;
      $("#weekBody").innerHTML = h; return;
    }
    const cols = [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const d = addDays(ws, i);
      const dn = W.done.filter((t) => doneDay(t) === d).length, ms = W.missed.filter((t) => t.date === d).length;
      const pl = d >= today() ? planOn(d).length : 0;
      const bars = [...Array(dn).fill(""), ...Array(ms).fill("m"), ...Array(pl).fill("f")].slice(0, 5);
      const n = ms ? `${dn}·${ms}` : dn ? `${dn}` : pl ? `<span class="pl">${pl}</span>` : "";
      return `<div class="dcol${d === today() ? " today" : ""}${d === selDay ? " sel" : ""}" data-day="${d}"><span class="n">${n}</span><div class="bars">${bars.map((c) => `<i class="${c}"></i>`).join("")}</div><span class="lbl">${d === today() ? "今天" : WDS[i]}</span></div>`;
    }).join("");
    h += `<div class="card"><div class="days" id="days">${cols}</div><div class="legend"><span><i style="background:var(--yellow)"></i>完成</span><span><i style="background:#f3c6c0"></i>溜走</span><span><i style="background:#f4eedf"></i>计划中</span></div></div>`;
    if (hs.length) h += `<div class="sec">打卡完成率</div><div class="card hrs" style="padding:4px 0">${hs.map((x) => {
      const r = habitRate(x, ws), pct = r.due ? Math.round(r.got / r.due * 100) : 0;
      return `<div class="hr" data-hr="${x.id}"><span class="nm">${poseIc(x.pose, 20)} ${esc(x.name)}</span><span class="bar"><i style="width:${Math.min(100, pct)}%"></i></span><span class="pc">${future ? `计划 ${r.due} 次` : `${r.got}/${r.due}${x.freq === "daily" ? ` · ${pct}%` : " 次"}`}</span></div>`;
    }).join("")}</div>`;
    if (!selDay || selDay < ws || selDay > W.we) selDay = isCur ? today() : future ? ws : W.we;
    h += `<div class="sec" id="dayTitle">${dayLabel(selDay)}</div><div class="card" id="dayDetail">${dayDetail(selDay)}</div>`;
    $("#weekBody").innerHTML = h;
  }
  function dayDetail(d) {
    const all = todos();
    const done = all.filter((t) => isDone(t) && doneDay(t) === d);
    const missed = all.filter((t) => isMissed(t) && t.date === d);
    const plan = d >= today() ? planOn(d) : [];
    const hk = habits().filter((h) => checked(h, d));
    const rows = [
      ...done.map((t) => `<div class="mini"${t.ev ? ` data-ev="t:${t.id}"` : ""}><span class="s">✓</span>${esc(t.name)}${t.ev ? '<span class="bfmark">补</span>' : ""}</div>`),
      ...missed.map((t) => `<div class="mini x"><span class="s">✗</span>${esc(t.name)}（${t.time} 溜走了）</div>`),
      ...plan.map((t) => `<div class="mini p${isOverdue(t) ? " od" : ""}"><span class="s">·</span>${esc(t.name)}${t.time ? ` · ${t.time}` : ""}<span class="plan-tag">${isOverdue(t) ? "已过点" : d === today() ? "待办" : "计划中"}</span></div>`),
      ...(hk.length ? [`<div class="mini hk"><span class="s">🔥</span>打卡：${hk.map((h) => esc(h.name) + (h.checks[d].ev ? '<span class="bfmark">补</span>' : "")).join("、")}</div>`] : []),
    ].join("");
    let recap;
    if (d > today()) recap = plan.length ? `这天计划了 ${plan.length} 件，到时候我来喊你 ⏰` : "这天还没有安排～";
    else if (d === today()) recap = "今晚 21:30 我来写今天的小结 ✍️";
    else if (!done.length && !missed.length && !hk.length) recap = "这天没有安排，歇得好 😌";
    else if (missed.length) recap = `这天搞定 ${done.length} 件${hk.length ? `，打卡 ${hk.length} 个` : ""}。「${esc(missed[0].name)}」溜走了，要不要补录或者重新约个时间？`;
    else recap = `这天搞定 ${done.length} 件${hk.length ? `，打卡 ${hk.length} 个` : ""}，一件没落下 👏`;
    return (rows || `<div class="mini p"><span class="s">·</span>没有事项</div>`) + `<div class="recap">${poseIc(d > today() ? "read" : "sleepy", 30)}<div><small>${d === today() ? "当晚小结" : d > today() ? "计划" : "当晚小结 21:30"}</small>${recap}</div></div>`;
  }
  // ---- calendar picker (tap the week label): month grid 2026-01 … 2027-12, dots for days with activity ----
  const CAL_MIN = "2026-01", CAL_MAX = "2027-12";
  let calYm = null;
  const ymOf = (d) => d.slice(0, 7);
  const addMonths = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  function dayMarks() {
    const m = {};
    const add = (d, k) => { (m[d] = m[d] || {})[k] = true; };
    todos().forEach((t) => { if (isDone(t)) add(doneDay(t), "done"); else if (isMissed(t)) add(t.date, "miss"); else if (t.date >= today()) add(t.date, "plan"); });
    habits().forEach((h) => Object.keys(h.checks).forEach((d) => add(d, "done")));
    return m;
  }
  function calHTML() {
    const [y, mo] = calYm.split("-").map(Number);
    const first = new Date(y, mo - 1, 1), lead = (first.getDay() + 6) % 7;
    const start = addDays(ymd(first), -lead), marks = dayMarks(), selWs = weekWs || curWs();
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i), dt = parseYmd(d), inM = dt.getMonth() === mo - 1, mk = marks[d] || {};
      if (i === 35 && !inM) break; // drop an all-next-month 6th row
      const inSel = weekStart(d) === selWs;
      const dot = mk.done ? "done" : mk.miss ? "miss" : mk.plan ? "plan" : "";
      cells += `<button class="cd${inM ? "" : " out"}${d === today() ? " today" : ""}${inSel ? " insel" : ""}${d === selDay ? " sel" : ""}${dot ? " has-" + dot : ""}" data-calday="${d}"${d < "2026-01-01" || d > "2027-12-31" ? " disabled" : ""}><span>${dt.getDate()}</span>${dot ? '<i class="cdot"></i>' : ""}</button>`;
    }
    return `<div class="cal" id="cal"><div class="cal-h"><button class="ar" data-calnav="-1"${calYm <= CAL_MIN ? " disabled" : ""} aria-label="上个月">‹</button><b>${y}年${mo}月</b><button class="ar" data-calnav="1"${calYm >= CAL_MAX ? " disabled" : ""} aria-label="下个月">›</button></div>
      <div class="cal-wd">${WDS.map((w) => `<span>${w}</span>`).join("")}</div><div class="cal-g">${cells}</div>
      <div class="cal-f"><span class="lg"><i class="cdot d1"></i>有完成 <i class="cdot d2"></i>溜走 <i class="cdot d3"></i>计划中</span><button class="btn sm" data-caltoday>今天</button></div></div>`;
  }
  function openCal() {
    calYm = ymOf(selDay || weekWs || today());
    if (calYm < CAL_MIN) calYm = CAL_MIN; if (calYm > CAL_MAX) calYm = CAL_MAX;
    openInfo(`<div class="sh-head">${poseIc("read", 44)}<div><h2>跳到哪一天？</h2><p>选一天，带你去那一周</p></div></div>` + calHTML());
    bindSwipe();
  }
  function calGo(n) {
    const nx = addMonths(calYm, n); if (nx < CAL_MIN || nx > CAL_MAX) return;
    calYm = nx;
    const old = $("#cal"); old.outerHTML = calHTML();
    const g = $("#cal .cal-g"); g.animate([{ transform: `translateX(${n > 0 ? 24 : -24}px)`, opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 220, easing: "ease-out" });
    bindSwipe();
  }
  function bindSwipe() {
    const c = $("#cal"); if (!c) return;
    let x0 = null, y0 = null;
    c.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    c.addEventListener("touchend", (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null; if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) calGo(dx < 0 ? 1 : -1); }, { passive: true });
  }
  function jumpTo(d) {
    weekWs = weekStart(d); if (weekWs < MIN_WS) weekWs = MIN_WS; if (weekWs > MAX_WS) weekWs = MAX_WS;
    selDay = d; closeInfo(); renderWeek();
    const dd = $("#dayDetail"); if (dd) { dd.classList.remove("swap"); void dd.offsetWidth; dd.classList.add("swap"); }
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#info")) return;
    const nv = e.target.closest("[data-calnav]"); if (nv) { calGo(+nv.dataset.calnav); return; }
    const cd = e.target.closest("[data-calday]"); if (cd && !cd.disabled) { jumpTo(cd.dataset.calday); return; }
    if (e.target.closest("[data-caltoday]")) jumpTo(today());
  });
  document.addEventListener("click", (e) => { if (e.target.closest("[data-cal]")) openCal(); });
  $("#wkPrev").addEventListener("click", () => { if (weekWs > MIN_WS) { weekWs = addDays(weekWs, -7); selDay = null; renderWeek(); } });
  $("#wkNext").addEventListener("click", () => { if (weekWs < MAX_WS) { weekWs = addDays(weekWs, 7); selDay = null; renderWeek(); } });
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-thisweek]")) { weekWs = curWs(); selDay = null; renderWeek(); return; }
    const c = e.target.closest("#days .dcol");
    if (c) { selDay = c.dataset.day; $$("#days .dcol").forEach((x) => x.classList.toggle("sel", x === c)); $("#dayTitle").textContent = dayLabel(selDay); const dd = $("#dayDetail"); dd.innerHTML = dayDetail(selDay); dd.classList.remove("swap"); void dd.offsetWidth; dd.classList.add("swap"); return; }
    const st = e.target.closest("[data-stat]"); if (st) statSheet(st.dataset.stat);
  });

  // ---------- sheets ----------
  const info = $("#info"), infoBody = $("#infoBody"), dim = $("#dim"), sheet = $("#sheet"), hs = $("#habitSheet"), ts = $("#todoSheet");
  const anyOpen = () => [info, sheet, hs, ts].some((s) => s.classList.contains("show"));
  function openInfo(html) { infoBody.innerHTML = html; [sheet, hs, ts].forEach((s) => s.classList.remove("show")); info.classList.add("show"); dim.classList.add("show"); info.scrollTop = 0; }
  function closeInfo() { info.classList.remove("show"); if (!anyOpen()) dim.classList.remove("show"); }
  function closeEl(el) { el.classList.remove("show"); if (!anyOpen()) dim.classList.remove("show"); }
  dim.addEventListener("click", () => { [info, sheet, hs, ts].forEach((s) => s.classList.remove("show")); dim.classList.remove("show"); });
  document.addEventListener("click", (e) => { if (e.target.closest("[data-mclose]")) { closeEl(hs); closeEl(ts); } if (e.target.closest("#info .info-x, #info [data-close]")) closeInfo(); });
  const groupByDay = (arr, dayOf, fn) => [...new Set(arr.map(dayOf))].sort().map((d) => `<div class="ig-day">${dayLabel(d)}</div><div class="ig-list">${arr.filter((x) => dayOf(x) === d).map(fn).join("")}</div>`).join("");
  function statSheet(kind) {
    const W = weekData(weekWs || curWs());
    if (kind === "done") openInfo(`<div class="sh-head">${poseIc("heart", 44)}<div><h2>完成 ${W.done.length} 件</h2><p>${W.done.length ? "一件件都落地了，给自己鼓个掌 👏" : "这周还没有完成的事～"}</p></div></div>` +
      groupByDay(W.done, doneDay, (t) => `<div class="ig-row"${t.ev ? ` data-ev="t:${t.id}"` : ""}>${poseIc(t.pose, 24)}<span class="ig-name">${esc(t.name)}${t.ev ? '<span class="bfmark">补</span>' : ""}</span><span class="ig-meta">${t.ev ? "补录" : hm(new Date(t.doneAt))}</span></div>`));
    else if (kind === "late") openInfo(`<div class="sh-head">${poseIc("flat", 44)}<div><h2>晚点了 ${W.lateTimes} 次 · ${new Set(W.late.map((l) => l.t.id)).size} 件</h2><p>${W.lateTimes ? "晚点不丢人，最后做了就好～" : "这周一次都没晚点 👍"}</p></div></div>` +
      groupByDay(W.late, (l) => l.day, (l) => `<div class="ig-row">${poseIc(l.t.pose, 24)}<span class="ig-name">${esc(l.t.name)}</span><span class="ig-meta">晚点 ${l.times} 次 · 推到 ${esc(l.to)}</span></div>`));
    else if (kind === "plan") openInfo(`<div class="sh-head">${poseIc("read", 44)}<div><h2>计划中 ${W.planned.length} 件</h2><p>${W.planned.length ? "到时候我来喊你 ⏰" : "这周还没有安排～"}</p></div></div>` +
      groupByDay(W.planned, (t) => (isCarried(t) ? today() : t.date), (t) => `<div class="ig-row">${poseIc(t.pose, 24)}<span class="ig-name">${esc(t.name)}</span><span class="ig-meta">${t.time || "随时"}</span></div>`));
    else openInfo(`<div class="sh-head">${poseIc("cry", 44)}<div><h2>溜走的 ${W.missed.length} 件</h2><p>${W.missed.length ? "别难过，补录一下或者重新约个时间～" : "这周一件都没溜走 🎉"}</p></div></div>` +
      (W.missed.length ? groupByDay(W.missed, (t) => t.date, (t) => `<div class="ig-row col"><div class="ig-top">${poseIc(t.pose, 24)}<span class="ig-name">${esc(t.name)}</span><span class="ig-meta">${t.time} 没做</span></div><div class="ig-acts"><button class="btn ghost sm" data-redo-bf="t:${t.id}">补录</button><button class="btn sm" data-resched="${t.id}">重新约个时间</button></div></div>`) : `<div class="allset" style="display:block">没有溜走的事，继续保持 ✨</div>`));
  }
  info.addEventListener("click", (e) => {
    const bf = e.target.closest("[data-redo-bf]"), rs = e.target.closest("[data-resched]"), ev = e.target.closest("[data-ev]");
    if (bf) { closeInfo(); setTimeout(() => openBackfill(bf.dataset.redoBf), 250); }
    else if (rs) openTodoSheet(rs.dataset.resched, true);
    else if (ev) evDetail(ev.dataset.ev);
  });
  document.addEventListener("click", (e) => { const r = e.target.closest("#dayDetail [data-ev]"); if (r) evDetail(r.dataset.ev); const d = e.target.closest(".dot.bfd[data-evk]"); if (d) evDetail(d.dataset.evk); });

  // ---------- 今天: actions ----------
  function snoozeTarget(k) {
    const n = now();
    if (k === "15m") return new Date(n.getTime() + 15 * 60000);
    if (k === "1h") return new Date(n.getTime() + 60 * 60000);
    const e = new Date(n); e.setHours(20, 0, 0, 0); if (e <= n) e.setDate(e.getDate() + 1); return e;
  }
  function snooze(id, k, btn) {
    const t = byId(id); if (!t || isDone(t)) return;
    const to = snoozeTarget(k);
    const label = `${ymd(to) === today() ? "" : dayLabel(ymd(to)) + " "}${hm(to)}`;
    t.snoozes.push({ day: today(), at: nowHM(), to: label });
    t.date = ymd(to); t.time = hm(to); t.remind = true;
    notified.delete(t.id);
    send("POST", `/todos/${id}/snooze`, { k });
    if (btn) btn.classList.add("picked");
    toast(`好～${label} 我再喊你 ⏰`);
    setPose(cur === "single" ? singleO : todayO, "flat", 2000);
    say("#todaySay", `好，「${esc(t.name)}」${label} 我再喊你 ⏰`, 3500);
    if (cur === "single") say("#singleSay", `好～${label} 我再来喊你，先忙吧`, 3500);
    fresh.add(t.id);
    setTimeout(renderAll, 380);
  }
  function complete(id, srcEl) {
    const t = byId(id); if (!t || isDone(t)) return Promise.resolve();
    const row = srcEl && srcEl.closest && srcEl.closest(".row");
    if (row) { row.classList.add("done"); const c = row.querySelector(".chk"); c.classList.add("on"); c.textContent = "✓"; }
    t.doneAt = now().toISOString();
    send("POST", `/todos/${id}/complete`, {});
    const left = todos().filter((x) => isOverdue(x) || isTodayPending(x)).length;
    const p = celebrate("todo", "heart", left ? `「${esc(t.name)}」✓ 又少一件～` : "今天全搞定啦！🎉", () => $(`#todayBody .row[data-id="${id}"] .chk`) || srcEl);
    t._tapAt = Date.now();
    happy(todayO, "heart", 3000);
    if (left) say("#todaySay", `又搞定一件 👏 还剩 <em>${left} 件</em>`, 3500);
    fresh.add(id);
    setTimeout(renderAll, 600);
    return p;
  }
  function undoTodo(id) {
    const t = byId(id); if (!t) return;
    openInfo(`<div class="sh-head">${poseIc(t.pose, 44)}<div><h2>标回没做完？</h2><p>「${esc(t.name)}」会回到待办里</p></div></div><div class="menu row2"><button class="mi" data-close>不用了</button><button class="mi danger solid" data-undo-todo="${id}">标回没做完</button></div>`);
  }
  info.addEventListener("click", (e) => {
    const u = e.target.closest("[data-undo-todo]"); if (!u) return;
    const t = byId(u.dataset.undoTodo); if (!t) return; t.doneAt = null; t.ev = null; if (t.date < today()) t.date = today();
    send("POST", `/todos/${t.id}/reopen`, {}); fresh.add(t.id); closeInfo(); toast("好，标回去啦"); renderAll();
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest(".tmore") || justLong) return;
    const open = e.target.closest("#overdue .tname[data-open]"); if (open) { openSingle(open.dataset.open); return; }
    const dn = e.target.closest("[data-done]"); if (dn) { complete(dn.dataset.done, dn); return; }
    const sz = e.target.closest(".snz[data-snooze]"); if (sz && !sz.disabled) { snooze(sz.dataset.id, sz.dataset.snooze, sz); return; }
    const row = e.target.closest("#todayList .row, #tmrList .row, #laterList .row, #overdue .row");
    if (row) { const t = byId(row.dataset.id); if (!t) return; if (isDone(t)) { if (!recent(t)) undoTodo(t.id); } else complete(t.id, row.querySelector(".chk")); return; }
    const hb = e.target.closest(".hb[data-hb]"); if (hb) { const h = byId(hb.dataset.hb); if (h && doneToday(h)) { if (!recent(h)) undoCheckin(h.id); } else checkin(hb.dataset.hb, hb); }
  });

  // ---------- 打卡: actions ----------
  function checkin(id, srcEl) {
    const h = byId(id); if (!h || doneToday(h)) return;
    h.checks[today()] = { at: now().toISOString() };
    send("POST", `/habits/${id}/checkin`, {}); fresh.add(id);
    renderAll();
    const n = streak(h), wk = weekChecks(h, weekStart(today()));
    const line = h.freq === "weekly" ? (wk >= h.n ? `本周 ${wk}/${h.n}，目标达成！🎉` : `本周 ${wk}/${h.n}，继续～`) : n >= 2 ? `连续 ${n} 天！稳了～` : "第一天！好的开始 ✨";
    const dot = () => (cur === "habits" ? $(`[data-habit="${id}"] .wd.today .dot`) : $(`.hb[data-hb="${id}"]`)) || srcEl;
    celebrate("habit", "star", `${esc(h.name)} · ${line}`, dot);
    h._tapAt = Date.now();
    happy(habitO, "star", 2200);
    if (cur === "today") happy(todayO, "star", 2000);
    say("#habitSay", `「${esc(h.name)}」打卡 ✓ ${h.freq === "weekly" ? `本周 <em>${wk}/${h.n}</em>` : n >= 2 ? `连续 <em>${n} 天</em>了 🔥` : "第一天就做到了 💪"}`, 3500);
  }
  function undoCheckin(id) {
    const h = byId(id); if (!h) return;
    openInfo(`<div class="sh-head">${poseIc(h.pose, 44)}<div><h2>撤销今天的打卡？</h2><p>「${esc(h.name)}」今天会变回没打卡</p></div></div><div class="menu row2"><button class="mi" data-close>不用了</button><button class="mi danger solid" data-undo-check="${id}">撤销</button></div>`);
  }
  info.addEventListener("click", (e) => { const u = e.target.closest("[data-undo-check]"); if (u) { const h = byId(u.dataset.undoCheck); if (!h) return; delete h.checks[today()]; send("DELETE", `/habits/${h.id}/checkin`, { day: today() }); closeInfo(); toast("撤销啦，记得再打卡哦"); renderAll(); } });
  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-checkin]"); if (c) { const h = byId(c.dataset.checkin); if (h && doneToday(h)) { if (!recent(h)) undoCheckin(h.id); } else checkin(c.dataset.checkin, c); return; }
    const bfl = e.target.closest(".bf[data-bf]"); if (bfl) { openBackfill(bfl.dataset.bf); return; }
    const pr = e.target.closest("[data-preset]"); if (pr) { openHabitSheet(null, PRESETS.find((p) => p.name === pr.dataset.preset)); return; }
    if (e.target.closest("[data-addhabit]")) { openHabitSheet(null); return; }
    const hmn = e.target.closest("[data-hmenu]"); if (hmn) { habitMenu(hmn.dataset.hmenu); return; }
    const tm = e.target.closest("[data-tmenu]"); if (tm) { todoMenu(tm.dataset.tmenu); return; }
    const add = e.target.closest("[data-add]"); if (add) openTodoSheet(null, false, add.dataset.add);
  });

  // ---------- otter picker (shared by both popups) ----------
  let lastShift = 0;
  const markShift = () => { lastShift = Date.now(); };
  document.addEventListener("focusout", (e) => { if (e.target.matches && e.target.matches("input,textarea")) markShift(); }, true);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", markShift);
  window.addEventListener("resize", markShift);
  function pickerHTML(sel, manual, name) {
    return `<div class="op-cur"><span class="pose-ic" style="--s:36px"><img src="${P(sel)}" alt=""></span><span class="op-lbl">${manual ? "你选的" : "自动"}：${POSE_NAME[sel]}</span><button type="button" class="op-change">换一个</button></div>` +
      `<div class="op-grid">${POSES.map((p) => `<button type="button" class="op${p === sel ? " on" : ""}" data-pose="${p}" aria-label="${POSE_NAME[p]}" title="${POSE_NAME[p]}"><img src="${P(p)}" alt=""></button>`).join("")}${manual ? `<button type="button" class="op op-auto" data-pose-auto aria-label="按名字自动选">自动</button>` : ""}</div>`;
  }
  function bindPicker(box, get, set, isManual, unset) {
    let down = null;
    box.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
    box.addEventListener("click", (e) => {
      if (e.target.closest(".op-change")) { box.classList.toggle("open"); return; }
      const b = e.target.closest("[data-pose],[data-pose-auto]"); if (!b) return;
      // a tap that arrives just after the keyboard closed (the popup moved under the finger) is not a choice
      if (Date.now() - lastShift < 700 || (down && (Math.abs(e.clientX - down.x) > 10 || Math.abs(e.clientY - down.y) > 10))) return;
      if (b.hasAttribute("data-pose-auto")) unset(); else set(b.dataset.pose);
      box.classList.remove("open");
    });
    return () => { box.innerHTML = pickerHTML(get(), isManual()); };
  }
  function setPrev(el, pose) { const img = el.querySelector("img"); if (!img.src.endsWith(`otter-${pose}.webp`)) { img.src = P(pose); el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap"); } }

  // ---------- add / edit 打卡 ----------
  const hsName = $("#hsName");
  let hst = null;
  const renderHsPose = bindPicker($("#hsPose"), () => hst.pose, (p) => { hst.pose = p; hst.poseManual = true; renderHabitSheet(); renderHsPose(); }, () => hst.poseManual, () => { hst.poseManual = false; renderHabitSheet(); renderHsPose(); });
  function openHabitSheet(id, preset) {
    const h = id ? byId(id) : null, src = h || preset || {};
    hst = { id, freq: src.freq || "daily", n: src.freq === "weekly" && src.n ? src.n : 3, remind: src.remind || "", pose: h ? h.pose : poseFor(src.name || ""), poseManual: !!h && h.poseAuto === false };
    hsName.value = src.name || "";
    $("#hsTitle").textContent = id ? "改一改这个打卡" : "加个新打卡";
    $("#hsSave").textContent = id ? "保存" : "加上";
    $("#hsTime").value = hst.remind;
    const used = new Set(habits().map((x) => x.name));
    $("#hsChips").innerHTML = id ? "" : PRESETS.filter((p) => !used.has(p.name)).map((p) => `<button data-hpreset="${p.name}">${p.icon} ${p.name}</button>`).join("");
    $("#hsPose").classList.remove("open"); renderHsPose(); renderHabitSheet();
    [info, sheet, ts].forEach((s) => s.classList.remove("show"));
    hs.classList.add("show"); dim.classList.add("show");
  }
  function renderHabitSheet() {
    const name = hsName.value.trim();
    if (!hst.poseManual) hst.pose = poseFor(name);
    setPrev($("#hsPrev"), hst.pose);
    $$("#hsPose .op").forEach((b) => b.classList.toggle("on", b.dataset.pose === hst.pose));
    { const c = $("#hsPose .op-cur"); if (c) { c.querySelector("img").src = P(hst.pose); c.querySelector(".op-lbl").textContent = `${hst.poseManual ? "你选的" : "自动"}：${POSE_NAME[hst.pose]}`; } }
    $$("#hsFreq button").forEach((b) => b.classList.toggle("on", b.dataset.freq === hst.freq));
    $("#hsStep").classList.toggle("off", hst.freq !== "weekly");
    $("#hsN").textContent = hst.n; $("#hsMinus").disabled = hst.n <= 1; $("#hsPlus").disabled = hst.n >= 7;
    $$("#hsRemind button").forEach((b) => b.classList.toggle("on", (b.dataset.r === "none") === !hst.remind));
    $("#hsTime").classList.toggle("off", !hst.remind);
    $$("#hsChips [data-hpreset]").forEach((b) => b.classList.toggle("on", b.dataset.hpreset === name));
    $("#hsSave").disabled = !name;
    $("#hsHint").textContent = name ? `${freqText(hst)}${hst.remind ? " · " + hst.remind + " 提醒" : " · 不提醒"}` : "先起个名字，或者点下面的推荐";
  }
  hsName.addEventListener("input", renderHabitSheet);
  $("#hsChips").addEventListener("click", (e) => { const c = e.target.closest("[data-hpreset]"); if (!c) return; const p = PRESETS.find((x) => x.name === c.dataset.hpreset); hsName.value = p.name; Object.assign(hst, { freq: p.freq, n: p.freq === "weekly" ? p.n : hst.n, remind: p.remind, poseManual: false }); $("#hsTime").value = p.remind; renderHabitSheet(); renderHsPose(); });
  $("#hsFreq").addEventListener("click", (e) => { const b = e.target.closest("[data-freq]"); if (b) { hst.freq = b.dataset.freq; renderHabitSheet(); } });
  $("#hsMinus").addEventListener("click", () => { hst.n = Math.max(1, hst.n - 1); renderHabitSheet(); });
  $("#hsPlus").addEventListener("click", () => { hst.n = Math.min(7, hst.n + 1); renderHabitSheet(); });
  $("#hsRemind").addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (!b) return; hst.remind = b.dataset.r === "none" ? "" : ($("#hsTime").value || "21:00"); $("#hsTime").value = hst.remind; renderHabitSheet(); });
  $("#hsTime").addEventListener("input", (e) => { hst.remind = e.target.value; renderHabitSheet(); });
  $("#hsCancel").addEventListener("click", () => closeEl(hs));
  $("#hsSave").addEventListener("click", () => {
    const name = hsName.value.trim(); if (!name) return;
    const fields = { name, freq: hst.freq, n: hst.freq === "weekly" ? hst.n : 7, remind: hst.remind, pose: hst.poseManual ? hst.pose : poseFor(name), poseAuto: !hst.poseManual };
    closeEl(hs);
    if (hst.id) { Object.assign(byId(hst.id), fields); send("PATCH", `/habits/${hst.id}`, fields); fresh.add(hst.id); renderAll(); toast("改好啦 ✓"); return; }
    const h = Object.assign({ id: nid("h"), created: today(), checks: {} }, fields);
    S.habits.push(h); send("POST", "/habits", Object.assign({ id: h.id }, fields)); fresh.add(h.id);
    if (cur !== "habits") go("habits");
    renderAll();
    const card = $(`[data-habit="${h.id}"]`);
    if (card) setTimeout(() => card.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
    setTimeout(() => centerPop("wave", "新打卡加上啦～", () => $(`[data-habit="${h.id}"] .hico`)), 450);
    say("#habitSay", `新打卡「${esc(name)}」加上啦，${freqText(h)}，我陪你 💪`, 4000);
  });
  function habitMenu(id) {
    const h = byId(id); if (!h) return;
    openInfo(`<div class="sh-head">${poseIc(h.pose, 44)}<div><h2>${esc(h.name)}</h2><p>${freqText(h)}${h.remind ? " · ⏰ " + h.remind : " · 不提醒"} · ${dayLabel(h.created)}开始</p></div></div>
      <div class="menu"><button class="mi" data-hedit="${id}">✏️ 编辑（名字、频率、提醒、小塔）</button>${doneToday(h) ? `<button class="mi" data-undo-checkq="${id}">↩️ 撤销今天的打卡</button>` : ""}<button class="mi danger" data-hdel="${id}">🗑️ 删除</button></div>`);
  }
  info.addEventListener("click", (e) => {
    const ed = e.target.closest("[data-hedit]"), del = e.target.closest("[data-hdel]"), ok = e.target.closest("[data-hdelok]"), uq = e.target.closest("[data-undo-checkq]");
    if (ed) openHabitSheet(ed.dataset.hedit);
    else if (uq) undoCheckin(uq.dataset.undoCheckq);
    else if (del) { const h = byId(del.dataset.hdel); openInfo(`<div class="sh-head">${poseIc("cry", 44)}<div><h2>真的删掉「${esc(h.name)}」？</h2><p>打卡记录也会一起删掉，删了就找不回来啦</p></div></div><div class="menu row2"><button class="mi" data-close>再想想</button><button class="mi danger solid" data-hdelok="${h.id}">删掉</button></div>`); }
    else if (ok) {
      const h = byId(ok.dataset.hdelok), card = $(`[data-habit="${h.id}"]`);
      S.habits = S.habits.filter((x) => x.id !== h.id); send("DELETE", `/habits/${h.id}`, {}); closeInfo(); toast(`「${h.name}」删掉啦`);
      if (card) { card.style.maxHeight = card.offsetHeight + "px"; void card.offsetWidth; card.classList.add("leaving"); setTimeout(renderAll, 420); } else renderAll();
    }
  });

  // ---------- add / edit to-do (also 重新约个时间) ----------
  const tsName = $("#tsName"), tsNote = $("#tsNote"), tsTime = $("#tsTime"), tsDate = $("#tsDate");
  let tst = null, justLong = false;
  const renderTsPose = bindPicker($("#tsPose"), () => tst.pose, (p) => { tst.pose = p; tst.poseManual = true; renderTodoSheet(); renderTsPose(); }, () => tst.poseManual, () => { tst.poseManual = false; renderTodoSheet(); renderTsPose(); });
  const soonTime = () => { const x = new Date(Math.ceil((now().getTime() + 3600000) / 1800000) * 1800000); return ymd(x) === today() ? hm(x) : "23:30"; };
  function openTodoSheet(id, resched, where) {
    const t = id ? byId(id) : null;
    const t0 = today(), tmr = addDays(t0, 1);
    let day = t ? (resched || t.date < t0 ? t0 : t.date) : where === "tmr" ? tmr : where === "future" ? (weekWs > t0 ? weekWs : tmr) : t0;
    tst = { id, resched: !!resched, day, time: t && !resched ? t.time || "" : "", remind: t ? (resched ? true : !!t.remind) : false, pose: t ? t.pose : "default", poseManual: !!t && t.poseAuto === false };
    if (resched) { tst.time = soonTime(); if (tst.time === "23:30" && nowHM() >= "23:30") { tst.day = tmr; tst.time = "09:00"; } }
    if (!id && where === "future") { tst.time = "09:00"; tst.remind = true; }
    tsName.value = t ? t.name : ""; tsNote.value = t ? t.note || "" : "";
    tsDate.min = t0; tsDate.max = "2027-12-31"; tsDate.value = tst.day > tmr ? tst.day : "";
    tsTime.value = tst.time;
    ts.classList.toggle("resched", !!resched);
    $("#tsTitle").textContent = resched ? "重新约个时间" : id ? "改一改" : "加一件事";
    $("#tsSub").textContent = resched ? `「${t.name}」约到你方便的时候` : "记下来，到点我喊你";
    $("#tsWhen").textContent = resched ? "约到什么时候" : "什么时候（可选）";
    $("#tsSave").textContent = resched ? "约好了" : id ? "保存" : "记下";
    $("#tsPose").classList.remove("open"); renderTsPose(); renderTodoSheet();
    [info, sheet, hs].forEach((s) => s.classList.remove("show"));
    ts.classList.add("show"); dim.classList.add("show");
    if (!id) setTimeout(() => tsName.focus({ preventScroll: true }), 350);
  }
  function renderTodoSheet() {
    const t0 = today(), tmr = addDays(t0, 1);
    if (!tst.poseManual) tst.pose = poseFor(tsName.value);
    setPrev($("#tsPrev"), tst.pose);
    $$("#tsPose .op").forEach((b) => b.classList.toggle("on", b.dataset.pose === tst.pose));
    { const c = $("#tsPose .op-cur"); if (c) { c.querySelector("img").src = P(tst.pose); c.querySelector(".op-lbl").textContent = `${tst.poseManual ? "你选的" : "自动"}：${POSE_NAME[tst.pose]}`; } }
    const sel = !tst.time && !tst.resched && tst.day === t0 ? "any" : tst.day === t0 ? "today" : tst.day === tmr ? "tmr" : "date";
    $$("#tsDay button").forEach((b) => b.classList.toggle("on", b.dataset.day === sel));
    tsDate.classList.toggle("off", sel !== "date");
    tsTime.classList.toggle("off", sel === "any");
    const sw = $("#tsRemind"); sw.classList.toggle("on", !!tst.time && tst.remind); sw.disabled = !tst.time;
    $("#tsRemindHint").textContent = tst.time ? (tst.remind ? `${dayLabel(tst.day)} ${tst.time} 我来喊你` : "到点不提醒，自己看") : sel === "any" ? "没定时间就不提醒，做完点一下就行" : "定个时间，到点我来喊你";
    const past = !!tst.time && tst.day === t0 && tst.time <= nowHM();
    $("#tsSave").disabled = !tsName.value.trim() || (sel === "date" && !tsDate.value) || (tst.resched && (!tst.time || past));
    const w = $("#tsWarn"); if (w) w.remove();
    if (past) $("#tsRemindRow").insertAdjacentHTML("beforebegin", `<div class="warn" id="tsWarn">${tst.resched ? "这个时间已经过了，挑个晚一点的吧" : "这个时间已经过了，记下后会直接算「已过点」"}</div>`);
  }
  tsName.addEventListener("input", renderTodoSheet);
  $("#tsDay").addEventListener("click", (e) => {
    const b = e.target.closest("[data-day]"); if (!b) return;
    const t0 = today(), k = b.dataset.day;
    if (k === "any") { tst.day = t0; tst.time = ""; tst.remind = false; }
    else {
      tst.day = k === "today" ? t0 : k === "tmr" ? addDays(t0, 1) : (tsDate.value || addDays(t0, 2));
      if (k === "date") tsDate.value = tst.day;
      if (!tst.time) { tst.time = k === "today" ? soonTime() : "09:00"; tst.remind = true; }
    }
    tsTime.value = tst.time; renderTodoSheet();
  });
  tsDate.addEventListener("input", () => { if (tsDate.value) tst.day = tsDate.value < today() ? today() : tsDate.value; if (!tst.time) { tst.time = "09:00"; tst.remind = true; tsTime.value = "09:00"; } renderTodoSheet(); });
  tsTime.addEventListener("input", () => { tst.time = tsTime.value; if (tst.time) tst.remind = true; renderTodoSheet(); });
  $("#tsRemindRow").addEventListener("click", () => { if (!tst.time) return; tst.remind = !tst.remind; renderTodoSheet(); });
  $("#tsCancel").addEventListener("click", () => closeEl(ts));
  $("#tsSave").addEventListener("click", () => {
    const name = tsName.value.trim(); if (!name) return;
    const st = tst;
    const fields = { name, note: tsNote.value.trim(), date: st.day, time: st.time, remind: !!st.time && st.remind, pose: st.poseManual ? st.pose : poseFor(name), poseAuto: !st.poseManual };
    closeEl(ts);
    let t;
    if (st.id) {
      t = byId(st.id);
      if (!t) return;
      if (st.resched) t.rescheduledFrom = t.date;
      Object.assign(t, fields);
      send("PATCH", `/todos/${t.id}`, Object.assign({ resched: st.resched }, fields));
    } else {
      t = Object.assign({ id: nid("t"), createdAt: now().toISOString(), doneAt: null, ev: null, snoozes: [] }, fields);
      S.todos.push(t);
      send("POST", "/todos", Object.assign({ id: t.id }, fields));
    }
    notified.delete(t.id);
    if (isOverdue(t)) notified.add(t.id);
    fresh.add(t.id);
    if (cur !== "today") go("today");
    renderAll();
    const row = $(`#todayBody .row[data-id="${t.id}"]`); if (row) setTimeout(() => row.scrollIntoView({ behavior: "smooth", block: "nearest" }), 120);
    const when = t.time ? `${dayLabel(t.date)} ${t.time}` : "";
    toast(st.resched ? `约好了！${when} 我来喊你 ⏰` : st.id ? "改好啦 ✓" : t.time && t.remind ? "记下了，到点我喊你～" : "记下了～ 做完点一下就行");
    say("#todaySay", st.resched ? `「${esc(name)}」约到${when}了 📌` : st.id ? "改好啦 ✓" : `记下「${esc(name)}」了 📝`, 3500);
  });
  function todoMenu(id) {
    const t = byId(id); if (!t) return;
    openInfo(`<div class="sh-head">${poseIc(t.pose, 44)}<div><h2>${esc(t.name)}</h2><p>${isDone(t) ? "已完成" : t.time ? `${dayLabel(t.date)} ${t.time}` : "随时"}${t.note ? " · " + esc(t.note) : ""}</p></div></div>
      <div class="menu">${isDone(t) ? `<button class="mi" data-undo-todoq="${id}">↩️ 标回没做完</button>` : `<button class="mi" data-tedit="${id}">✏️ 编辑（内容、时间、提醒、小塔）</button>`}<button class="mi danger" data-tdel="${id}">🗑️ 删除</button></div>`);
  }
  info.addEventListener("click", (e) => {
    const ed = e.target.closest("[data-tedit]"), del = e.target.closest("[data-tdel]"), ok = e.target.closest("[data-tdelok]"), uq = e.target.closest("[data-undo-todoq]");
    if (ed) openTodoSheet(ed.dataset.tedit);
    else if (uq) undoTodo(uq.dataset.undoTodoq);
    else if (del) { const t = byId(del.dataset.tdel); openInfo(`<div class="sh-head">${poseIc("cry", 44)}<div><h2>删掉「${esc(t.name)}」？</h2><p>删了就不会再提醒啦</p></div></div><div class="menu row2"><button class="mi" data-close>再想想</button><button class="mi danger solid" data-tdelok="${t.id}">删掉</button></div>`); }
    else if (ok) {
      const t = byId(ok.dataset.tdelok), row = $(`#todayBody .row[data-id="${t.id}"]`);
      S.todos = S.todos.filter((x) => x.id !== t.id); send("DELETE", `/todos/${t.id}`, {}); closeInfo(); toast(`「${t.name}」删掉啦`);
      if (row) { const acts = row.nextElementSibling && row.nextElementSibling.classList.contains("acts") ? row.nextElementSibling : null; [row, acts].forEach((el) => { if (el) { el.style.maxHeight = el.offsetHeight + "px"; void el.offsetWidth; el.classList.add("leaving"); } }); setTimeout(renderAll, 420); } else renderAll();
    }
  });
  // long-press a row or card → its menu
  let lp = 0;
  app.addEventListener("pointerdown", (e) => {
    const row = e.target.closest("#todayBody .row, #habitsBody .habit"); if (!row || e.target.closest("button,.dot,.bf,.tname[data-open]")) return;
    lp = setTimeout(() => { lp = 0; justLong = true; setTimeout(() => (justLong = false), 450); row.animate([{ transform: "scale(1)" }, { transform: "scale(.97)" }, { transform: "scale(1)" }], { duration: 250 }); if (row.dataset.habit) habitMenu(row.dataset.habit); else todoMenu(row.dataset.id); }, 550);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => app.addEventListener(ev, () => { if (lp) { clearTimeout(lp); lp = 0; } }));
  app.addEventListener("contextmenu", (e) => { if (e.target.closest(".row,.habit")) e.preventDefault(); });

  // ---------- ④ single item (from a reminder) ----------
  let singleId = null;
  function openSingle(id) { singleId = id; renderSingle(); go("single"); }
  function renderSingle() {
    const t = byId(singleId), card = $("#singleCard");
    if (!t) { card.innerHTML = `<div class="empty-t" style="padding:20px 0;text-align:center"><b>这件事已经删掉啦</b></div>`; say("#singleSay", "这件事找不到了～"); return; }
    const od = isOverdue(t), dn = isDone(t);
    singleO.classList.toggle("alerting", od);
    setBase(singleO, dn ? "heart" : t.pose);
    const pill = dn ? `<span class="pill ok">${hm(new Date(t.doneAt))} 搞定</span>` : od ? `<span class="pill warn">已过 ${fmtMins(minsBetween(atDate(t.date, t.time), now()))}${t.snoozes.length ? ` · 晚点过 ${t.snoozes.length} 次` : ""}</span>` : t.snoozes.length ? `<span class="pill">晚点到 ${t.time}</span>` : "";
    card.innerHTML = `<span class="stamp${dn ? " show" : ""}" id="stamp">搞定 ✓</span><h1>${esc(t.name)}</h1><div class="meta"><span class="pill">${t.time ? `${dayLabel(t.date)} ${t.time}` : "随时"}</span>${pill}</div>` +
      (t.note ? `<div class="note4">${esc(t.note)}</div>` : "") +
      `<button class="btn big${dn ? " done" : ""}" id="bigDone">${dn ? `已搞定 · ${hm(new Date(t.doneAt))}` : "✓ 搞定了"}</button>` +
      (dn ? "" : `<div class="later">还没空？晚点再提醒我</div><div class="lrow">${SNOOZE.map((s) => `<button class="snz" data-snooze="${s.k}" data-id="${t.id}">${s.long}</button>`).join("")}</div>`);
    say("#singleSay", leadFor("#singleSay") || (dn ? "搞定啦，我不念叨了 🎉" : od ? "到点啦～ 做完点一下，我就不念叨了" : `${t.time ? `${dayLabel(t.date)} ${t.time}` : "有空的时候"}做就行，我帮你记着～`));
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#bigDone")) return;
    const t = byId(singleId); if (!t || isDone(t)) return;
    t.doneAt = now().toISOString(); send("POST", `/todos/${t.id}/complete`, {});
    const b = $("#bigDone");
    centerPop("heart", `「${esc(t.name)}」搞定！我不念叨了 💛`, b).then(() => setTimeout(() => go("today"), 300));
    say("#singleSay", "搞定！我不念叨了 🎉", 3000);
    happy(singleO, "heart", 4000);
    renderAll();
  });

  // ---------- 补录 (photo or text evidence; habits' missed days and 溜走的 to-dos) ----------
  const goBtn = $("#shGo"), evThumb = $("#evThumb"), evText = $("#evText");
  let pick = null, evUrl = null;
  function candidates() {
    const out = [], t0 = today();
    habits().forEach((h) => {
      for (let i = 1; i <= 7; i++) {
        const d = addDays(t0, -i);
        if (d < h.created) break;
        if (!checked(h, d)) out.push({ key: `h:${h.id}:${d}`, pose: h.pose, name: h.name, sub: `${dayLabel(d)} · 漏打卡`, d });
      }
    });
    todos().filter((t) => isMissed(t) && t.date >= addDays(t0, -14)).forEach((t) => out.push({ key: `t:${t.id}`, pose: t.pose, name: t.name, sub: `${dayLabel(t.date)} · 溜走的`, d: t.date }));
    return out.sort((a, b) => b.d.localeCompare(a.d));
  }
  function openBackfill(pre) {
    const c = candidates();
    $("#picks").innerHTML = c.map((x) => `<div class="pick" data-pick="${x.key}"><span class="rd"></span>${poseIc(x.pose, 26)}<span class="pk-n">${esc(x.name)}</span><small>${x.sub}</small></div>`).join("");
    sheet.classList.toggle("empty", !c.length);
    setPick(pre && c.some((x) => x.key === pre) ? pre : c[0] && c[0].key);
    [info, hs, ts].forEach((s) => s.classList.remove("show"));
    sheet.classList.add("show"); dim.classList.add("show");
    const on = $("#picks .sel"); if (on) $("#picks").scrollTop = on.offsetTop - 80;
  }
  function setPick(k) { pick = k || null; $$(".pick").forEach((x) => x.classList.toggle("sel", x.dataset.pick === k)); evText.value = ""; clearPhoto(); }
  function clearPhoto() { evUrl = null; evThumb.classList.remove("has"); evThumb.querySelector("img").removeAttribute("src"); $("#evCam").value = ""; $("#evLib").value = ""; checkEv(); }
  const evOk = () => !!evUrl || evText.value.trim().length >= 5;
  function checkEv() { goBtn.disabled = !evOk() || !pick; sheet.classList.toggle("ev-ok", evOk()); }
  function showPhoto(url) { evUrl = url; evThumb.querySelector("img").src = url; evThumb.classList.add("has"); checkEv(); }
  // the photo goes to the server (only the owner can see it): shrink it to a small JPEG first (server cap 400 KB)
  function shrink(file) {
    return new Promise((res) => {
      const u = URL.createObjectURL(file), img = new Image();
      const draw = (max, q) => { const s = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", q); };
      img.onload = () => { let d = draw(720, 0.72); if (d.length > 500000) d = draw(560, 0.6); if (d.length > 500000) d = draw(420, 0.5); URL.revokeObjectURL(u); res(d); };
      img.onerror = () => { URL.revokeObjectURL(u); res(null); };
      img.src = u;
    });
  }
  ["#evCam", "#evLib"].forEach((sel) => $(sel).addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    if (!/^image\//.test(f.type)) { toast("只能放图片哦"); return; }
    const d = await shrink(f);
    if (!d) { toast("这张图片打不开，换一张吧"); return; }
    showPhoto(d);
  }));
  $("#evX").addEventListener("click", (e) => { e.stopPropagation(); clearPhoto(); });
  evText.addEventListener("input", checkEv);
  $("#evDemo").addEventListener("click", () => {
    const c = document.createElement("canvas"); c.width = 360; c.height = 220; const g = c.getContext("2d");
    g.fillStyle = "#2f8f6a"; g.fillRect(0, 0, 360, 220); g.fillStyle = "#fff"; g.font = "bold 30px -apple-system,PingFang SC,sans-serif"; g.fillText("示例截图 ✓", 24, 100);
    g.font = "18px -apple-system,PingFang SC,sans-serif"; g.fillText(dayLabel(today()) + " " + nowHM(), 24, 150);
    showPhoto(c.toDataURL("image/jpeg", 0.8));
  });
  $$("[data-sheet]").forEach((b) => b.addEventListener("click", () => openBackfill()));
  $("#picks").addEventListener("click", (e) => { const p = e.target.closest(".pick"); if (p) setPick(p.dataset.pick); });
  goBtn.addEventListener("click", () => {
    if (goBtn.disabled) { const ev = $("#evBox"); ev.classList.remove("shake"); void ev.offsetWidth; ev.classList.add("shake"); return; }
    const ev = { url: evUrl, text: evText.value.trim(), at: now().toISOString() };
    const k = pick;
    burst(goBtn, 26);
    let line, target = null;
    if (k.startsWith("h:")) {
      const [, id, d] = k.split(":"); const h = byId(id);
      h.checks[d] = { at: ev.at, ev }; fresh.add(id);
      line = `${esc(h.name)} · ${dayLabel(d)}补上啦${h.freq === "daily" && streak(h) >= 2 ? `，连续 ${streak(h)} 天 🔥` : ""}`;
      target = () => $(`.dot[data-h="${id}"][data-day="${d}"]`) || $(`.hb[data-hb="${id}"]`);
      say("#habitSay", line, 4000);
    } else {
      const t = byId(k.slice(2)); t.doneAt = ev.at; t.ev = ev; fresh.add(t.id);
      line = `「${esc(t.name)}」补录好啦 ✓`;
    }
    send("POST", "/backfill", { key: k, text: ev.text, photo: ev.url || null });
    setTimeout(() => { closeEl(sheet); renderAll(); centerPop(k.startsWith("h:") ? "star" : "heart", line, target); toast("补上啦 ✓"); }, 500);
  });
  function evDetail(k) {
    let ev, label;
    if (k.startsWith("h:")) { const [, id, d] = k.split(":"); const h = byId(id); if (!h || !h.checks[d]) return; ev = h.checks[d].ev; label = `${dayLabel(d)} · ${h.name}`; }
    else { const t = byId(k.slice(2)); if (!t) return; ev = t.ev; label = `${dayLabel(t.date)} · ${t.name}`; }
    if (!ev) return;
    openInfo(`<div class="sh-head">${poseIc("read", 44)}<div><h2>补录 · ${esc(label)}</h2><p>${dayLabel(ymd(new Date(ev.at)))} ${hm(new Date(ev.at))} 补的，证据在这儿</p></div></div>` +
      (ev.url ? `<img class="ev-big" src="${ev.url}" alt="补录照片">` : "") + (ev.text ? `<blockquote class="ev-quote">「${esc(ev.text)}」</blockquote>` : ""));
  }

  // ---------- ⋯ menu: 清空重来 ----------
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-menu]")) return;
    openInfo(`<div class="sh-head">${poseIc("default", 44)}<div><h2>小塔🦦打卡</h2><p>${S.todos.length} 件事 · ${S.habits.length} 个打卡 · 你的小塔也能看到、帮你记</p></div></div>
      <div class="menu"><button class="mi" data-logout>👋 退出登录</button><button class="mi danger" data-reset>🧹 清空重来</button></div>`);
  });
  info.addEventListener("click", (e) => {
    if (e.target.closest("[data-logout]")) { api("POST", "/logout", {}).then((r) => location.assign(r && r.redirect ? r.redirect : location.pathname), () => location.reload()); return; }
    if (e.target.closest("[data-reset]")) { openInfo(`<div class="sh-head">${poseIc("cry", 44)}<div><h2>清空所有数据？</h2><p>待办、打卡和补录都会删掉，回到第一次打开的样子</p></div></div><div class="menu row2"><button class="mi" data-close>再想想</button><button class="mi danger solid" data-resetok>清空</button></div>`); return; }
    if (e.target.closest("[data-resetok]")) { send("POST", "/reset", {}); S = blank(); weekWs = null; selDay = null; notified.clear(); closeInfo(); go("today"); renderAll(); toast("清空啦，重新开始吧～"); setPose(todayO, "wave", 2000); }
  });

  // ---------- reminders: a WeChat-style banner when one of her items comes due ----------
  const notified = new Set(); // overdue items at load time are marked as already notified in adopt()
  function checkDue() {
    if (!loaded) return;
    const due = todos().find((t) => isOverdue(t) && t.remind && !notified.has(t.id));
    if (!due || anyOpen() || popLive || (cur === "single" && singleId === due.id)) return;
    notified.add(due.id);
    $("#pushText").textContent = `「${due.name}」到点啦～ 点我看看`;
    const p = $("#push"); p.dataset.id = due.id; p.classList.add("show");
    setTimeout(() => p.classList.remove("show"), 6000);
  }
  $("#push").addEventListener("click", (e) => { const p = e.currentTarget; p.classList.remove("show"); openSingle(p.dataset.id); });
  // keep everything current: minute ticks and the day rollover
  let lastKey = today() + nowHM();
  setInterval(() => {
    const k = today() + nowHM();
    if (k !== lastKey) { const dayChanged = k.slice(0, 10) !== lastKey.slice(0, 10); lastKey = k; if (dayChanged) { weekWs = null; selDay = null; } if (!anyOpen() && !popLive) renderAll(); else renderClock(); }
    checkDue();
  }, 5000);

  // hooks for the local test sweep (localhost only)
  if (DEV) window.__proto = {
    go, renderAll, get S() { return S; }, today, now, weekLabel, refresh, get idle() { return !pendingN; },
    setNow(iso) { clockOffset = new Date(iso) - Date.now(); weekWs = null; selDay = null; renderAll(); },
    shiftDays(n) { clockOffset += n * 86400000; weekWs = null; selDay = null; renderAll(); },
  };

  try {
    renderAll();
  } catch (e) { if (window.__bootFail) window.__bootFail(e.message); return; }
  setPose(todayO, "wave", 1800, true);
  // load: who am I → my state; tell the server my time zone so "today" matches this phone
  function boot() {
    return api("GET", "/me").then((me) => {
      if (!me || !me.user) { needLogin = true; renderAll(); return; }
      return refresh(false).then(() => {
        renderAll();
        let tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { /* old webview */ }
        if (tz && lastTz !== tz) api("POST", "/settings", { tz }).then((st) => { lastTz = tz; if (!pendingN) { adopt(st); scheduleRender(); } }, () => {});
      });
    }, (e) => { if (e.code !== "LOGIN") loadErr = "网络不太好，点这里重试"; renderAll(); });
  }
  boot();
  // back to the page (e.g. after 小塔 changed something in chat): fetch the latest
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && loaded && !needLogin && !pendingN) refresh(true); });
  try { sessionStorage.removeItem("xiaota-daka:stale-reload"); } catch (e) { /* ignore */ }
  if (window.__boot) window.__boot.ok = true;
})();
