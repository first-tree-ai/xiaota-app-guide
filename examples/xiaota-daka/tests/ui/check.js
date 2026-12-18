// invariant checks shared by the sweeps (from the prototype's sweep2.js)
module.exports = async function check(p, tag) {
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
      const times = rows.filter((r) => !r.classList.contains('done')).map((r) => { const t = S.todos.find((x) => x.id === r.dataset.id); if (t) return t.time || '99:99'; const m = ((r.querySelector('.tm') || {}).textContent || '').match(/\d\d:\d\d/); return m ? m[0] : '99:99'; });
      if (times.join() !== [...times].sort().join()) out.push('pending not sorted: ' + times);
    }
    // tap targets in open sheets
    document.querySelectorAll('.sheet.show button, .sheet.show label.evb, .sheet.show .pick').forEach((el) => { if (el.matches('.ev-demo,.tgl')) return; const r = el.getBoundingClientRect(); if (r.width && r.height < 36) out.push(`small tap ${Math.round(r.height)}px: ${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 10)}`); });
    const tb = document.getElementById('tabbar'); if (tb.style.display !== 'none') document.querySelectorAll('.tab').forEach((t) => { if (t.getBoundingClientRect().bottom > A.bottom + 1) out.push('tab label cut: ' + t.textContent.trim()); });
    return out;
  });
  return r.map((x) => `[${tag}] ${x}`);
}

