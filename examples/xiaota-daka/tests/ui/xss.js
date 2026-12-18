// user text is shown as text, never as markup (local dev gateway): names/notes/打卡/补录 text with HTML payloads
const { chromium } = require('playwright-core');
const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
(async () => {
  const user = 'xss-' + Date.now(), base = 'http://localhost:3000', H = { 'content-type': 'application/json', origin: base, 'x-dev-user': user };
  const P = '<img src=x onerror="window.__x=1">"&';
  const post = (path, body) => fetch(base + '/api' + path, { method: 'POST', headers: H, body: JSON.stringify(body) }).then((r) => r.json());
  await post('/todos', { name: P.slice(0, 24), note: P, date: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) });
  await post('/habits', { name: '<b>x</b>"&' });
  const b = await chromium.launch({ executablePath: exe });
  const ctx = await b.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });
  await ctx.setExtraHTTPHeaders({ 'x-dev-user': user });
  const p = await ctx.newPage(); await p.goto(base + '/index.html'); await p.waitForTimeout(1500);
  for (const s of ['today', 'habits', 'week']) { await p.evaluate((s) => __proto.go(s), s); await p.waitForTimeout(500); }
  await p.evaluate(() => __proto.go('today')); await p.waitForTimeout(400);
  const r = await p.evaluate(() => ({ injectedImg: document.querySelectorAll('#app img[src="x"]').length, injectedB: document.querySelectorAll('#habitsBody .hname b, #todayBody b.x').length, ran: !!window.__x, text: document.querySelector('#todayList .tname') && document.querySelector('#todayList .tname').textContent }));
  console.log(JSON.stringify(r), r.injectedImg === 0 && !r.ran && /<img/.test(r.text || '') ? 'PASS' : 'FAIL');
  await b.close();
})();
