// 今日打卡图：把 MCP 工具 day_card 的结果画成一张竖版 PNG（1080 宽），用 Cloud Computer 的 toolbox 渲染器
// （takumi，/opt/opentag/pi/render.cjs）和镜像里的 Noto Sans SC / Noto Color Emoji 字体。
// 用法：node day_card.cjs <out.png> <day_card.json | ->
// 输出：OK <out.png>（直接发图）· SKIP（那天没东西，不发）· NO_RENDERER（这台电脑没有渲染器，用文字小结）
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const ASSETS = path.join(__dirname, "..", "assets");
const POSES = ["default", "wave", "heart", "cry", "star", "gym", "read", "music", "boba", "dizzy", "mango", "sleepy", "flat"];
const img = (file) => "data:image/png;base64," + fs.readFileSync(path.join(ASSETS, file)).toString("base64");
const esc = (s) => String(s == null ? "" : s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
const FONT = "'Noto Sans SC', 'Noto Color Emoji', sans-serif";
const C = { yellow: "#FDCC03", amber: "#8a5a00", ink: "#2b2118", muted: "#8c7f70", line: "#f0e6cc", soft: "#fff6d1", bg: "#fffbea", green: "#20a45a" };

function page(d) {
  // 主图：星星眼 / 比心 / 困了；数据里给了别的（或哭哭）一律按困了
  const hero = ["star", "heart", "sleepy"].includes(d.hero) ? d.hero : "sleepy";
  const pose = (p) => img(`pose-${POSES.includes(p) && p !== "cry" ? p : "default"}.png`);
  const items = (d.checkins || []).slice(0, 8);
  const more = (d.checkins || []).length - items.length;
  const row = (k, i) => {
    const state = k.done
      ? `<div style="display:flex;align-items:center;justify-content:center;width:64px;height:64px;border-radius:32px;background:${C.yellow};font-size:38px;font-weight:700;color:${C.ink}">✓</div>`
      : k.week_target_met
        ? `<div style="display:flex;align-items:center;justify-content:center;height:52px;padding:0 18px;border-radius:26px;background:${C.soft};font-size:26px;color:${C.amber}">本周已达标</div>`
        : `<div style="display:flex;width:64px;height:64px;border-radius:32px;border:4px dashed #d9cba6"></div>`;
    const sub = [k.this_week ? `本周 ${k.this_week}` : k.streak_days ? `🔥 连续 ${k.streak_days} 天` : k.done ? "第一天 ✨" : "今天没打"];
    return `<div style="display:flex;align-items:center;gap:24px;padding:22px 0;${i < items.length - 1 ? `border-bottom:2px solid ${C.line}` : ""}">
      <img src="${pose(k.pose)}" style="width:84px;height:84px;border-radius:22px;background:${C.yellow}">
      <div style="display:flex;flex-direction:column;flex:1;gap:6px">
        <div style="display:flex;align-items:center;gap:12px;font-size:38px;font-weight:700;color:${C.ink}">${esc(k.name)}${k.backfilled ? `<div style="display:flex;font-size:24px;font-weight:700;color:${C.amber};background:${C.soft};border-radius:12px;padding:2px 10px">补</div>` : ""}</div>
        <div style="display:flex;font-size:28px;color:${C.muted}">${esc(sub[0])}</div>
      </div>${state}</div>`;
  };
  const t = d.todos || { done: 0, total: 0, done_names: [] };
  const todoBlock = t.total
    ? `<div style="display:flex;flex-direction:column;background:#fff;border-radius:40px;padding:34px 44px;gap:14px">
        <div style="display:flex;align-items:baseline;gap:16px"><div style="display:flex;font-size:34px;font-weight:700;color:${C.ink}">今日待办</div>
          <div style="display:flex;font-size:56px;font-weight:700;color:${C.amber}">${t.done}</div><div style="display:flex;font-size:34px;color:${C.muted}">/ ${t.total} 件完成</div></div>
        <div style="display:flex;height:20px;border-radius:10px;background:${C.line}"><div style="display:flex;width:${Math.round((t.done / t.total) * 100)}%;height:20px;border-radius:10px;background:${C.yellow}"></div></div>
        ${(t.done_names || []).length ? `<div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:6px">${t.done_names.map((n) => `<div style="display:flex;font-size:28px;color:${C.ink};background:${C.soft};border-radius:18px;padding:8px 18px">✓ ${esc(n.name)}${n.backfilled ? "（补）" : ""}</div>`).join("")}</div>` : ""}
      </div>`
    : "";
  const ckBlock = items.length
    ? `<div style="display:flex;flex-direction:column;background:#fff;border-radius:40px;padding:22px 44px 18px">
        <div style="display:flex;font-size:34px;font-weight:700;color:${C.ink};padding:12px 0 4px">今日打卡</div>
        ${items.map((k, i) => row(k, i)).join("")}
        ${more > 0 ? `<div style="display:flex;font-size:28px;color:${C.muted};padding:16px 0 4px">还有 ${more} 个打卡</div>` : ""}
      </div>`
    : "";
  return `<div style="display:flex;flex-direction:column;width:1080px;background:${C.bg};font-family:${FONT};padding:56px 60px 60px;gap:34px">
    <div style="display:flex;align-items:center;justify-content:space-between">
      <img src="${img("brand.png")}" style="width:252px;height:92px">
      <div style="display:flex;flex-direction:column;align-items:flex-end"><div style="display:flex;font-size:44px;font-weight:700;color:${C.ink}">${esc(d.date_label)}</div><div style="display:flex;font-size:28px;color:${C.muted}">今日打卡</div></div>
    </div>
    <div style="display:flex;align-items:center;gap:30px">
      <img src="${img(`otter-${hero}.png`)}" style="width:280px;height:280px;border-radius:64px;background:${C.yellow}">
      <div style="display:flex;flex:1;background:#fff;border-radius:40px;padding:34px 38px;font-size:40px;line-height:1.5;color:${C.ink};font-weight:700">${esc(d.line)}</div>
    </div>
    ${ckBlock}${todoBlock}
    ${d.backfilled_count ? `<div style="display:flex;font-size:26px;color:${C.muted};justify-content:center">「补」= 补录的记录</div>` : ""}
    <div style="display:flex;justify-content:center;font-size:26px;color:#c9bda5">小塔🦦打卡</div>
  </div>`;
}

(async () => {
  const [out, src] = process.argv.slice(2);
  if (!out) {
    console.log("usage: node day_card.cjs <out.png> <day_card.json | ->");
    process.exit(2);
  }
  const data = JSON.parse(fs.readFileSync(!src || src === "-" ? 0 : src, "utf8"));
  if (data.skip) {
    console.log("SKIP");
    return;
  }
  let render;
  try {
    render = require("/opt/opentag/pi/render.cjs");
  } catch {
    console.log("NO_RENDERER");
    return;
  }
  fs.writeFileSync(out, await render.htmlToPng(page(data), { width: 1080, scale: 1 }));
  console.log("OK " + out);
})().catch((e) => {
  console.log("FAILED " + String((e && e.message) || e).slice(0, 300));
  process.exit(1);
});
