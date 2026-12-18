// MCP 端点（Streamable HTTP，无状态 JSON 响应），和网页共用 service.js + 数据库。
// 小塔只能通过这些工具读写，拿不到数据库凭证。身份 = 网关身份头的 sub → 主人在本应用的用户（小塔代表主人）。
// 应用自己不发任何消息：提醒由小塔用平台日程自己发（见 Skill）。
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import * as svc from './service.js';
import * as R from './rules.js';
import { auth } from './auth.js';

// 用户看到的应用地址：托管 = 网关地址
export const APP_URL = () => auth.publicUrl() || 'https://xiaota-daka.apps.xiaota.me';

const ok = (v) => ({ content: [{ type: 'text', text: JSON.stringify(v) }] });
const fail = (e) => ({
  isError: true,
  content: [{ type: 'text', text: e instanceof svc.AppError ? `${e.code}: ${e.message}` : 'INTERNAL: 服务暂时出错，请稍后再试' }],
});
const wrap = (fn) => fn().then(ok, (e) => (e instanceof svc.AppError ? fail(e) : (console.error(e), fail(e))));

const notLinked = () => `还没连上主人的账号：请主人打开小塔🦦打卡 ${APP_URL()} ，登录后点「开始使用」，之后就能直接用了`;

const ref = {
  id: z.string().min(1).max(40).optional().describe('list_today / list_checkin_items 返回的 id（优先用它）'),
  name: z.string().min(1).max(40).optional().describe('没有 id 时按名字找（精确或包含）；有重名会返回 AMBIGUOUS'),
};
const dayArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeArg = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const poseArg = z.enum(R.POSES).optional().describe('陪伴的小塔姿势；不传就按名字自动选');

function buildServer(agentSub, nowMs) {
  const server = new McpServer({ name: 'xiaota-daka', version: '0.1.0' });
  const user = () => auth.links.require(agentSub, notLinked);
  const read = (fn) => async (args) => wrap(async () => fn(await user(), args));
  const write = (fn) => async (args) =>
    wrap(async () => {
      const u = await user();
      await auth.agent.rate(agentSub, 'write', 60, 60);
      return fn(u, args);
    });
  const loadX = (u) => svc.load(u.id, nowMs);
  const todoOut = (x, td) => svc.todoView(td, x.c);
  const habitOut = (x, h) => svc.habitView(h, x.c);

  server.registerTool(
    'whoami',
    { description: '看小塔现在是否已连上主人在「小塔🦦打卡」里的账号，并返回应用链接。linked=false 表示主人还没打开应用点「开始使用」。', inputSchema: z.object({}) },
    () =>
      wrap(async () => {
        const u = await auth.links.user(agentSub);
        return u ? { linked: true, nickname: u.nickname || null, app_url: APP_URL() } : { linked: false, app_url: APP_URL() };
      }),
  );

  server.registerTool(
    'list_today',
    {
      description:
        '主人今天的全貌（按主人时区）：overdue 已过点、todo 今天还要做（含从前几天顺延的「随时」事项）、done_today、tomorrow、later 以后、missed_recent 最近溜走可补录的事、checkins 每个打卡项今天打没打/连续天数/本周进度。回答「今天有什么」「我还有啥没做」前先调，也用来拿 id。',
      inputSchema: z.object({}),
    },
    read(async (u) => ({ ...svc.todayView(await loadX(u)), app_url: APP_URL() })),
  );

  server.registerTool(
    'add_todo',
    {
      description:
        '记一件待办。date 默认今天；time 不传 = 随时（不定时、不提醒，做完点一下；过了当天会顺延）；定了 time 默认 remind=true（需要你自己建平台日程到点提醒，见 Skill）。返回新事项。重试时传同一个 id 不会重复记。',
      inputSchema: z.object({
        name: z.string().min(1).max(svc.LIMITS.todoName).describe(`要做什么，≤${svc.LIMITS.todoName} 字，如「给物业打电话报修」`),
        date: dayArg.optional().describe(`YYYY-MM-DD（主人时区），${R.MIN_DAY}..${R.MAX_DAY}，默认今天`),
        time: timeArg.optional().describe('HH:MM 24 小时制；不传 = 随时'),
        remind: z.boolean().optional().describe('到点要不要提醒，默认有 time 就提醒'),
        note: z.string().max(svc.LIMITS.todoNote).optional().describe(`备注，≤${svc.LIMITS.todoNote} 字`),
        pose: poseArg,
        id: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/).optional().describe('可选：自己生成的唯一 id，重试时用同一个避免重复'),
      }),
    },
    write(async (u, a) => {
      const r = await svc.addTodo(u.id, a, nowMs);
      return { added: r.created, todo: todoOut(r.x, r.todo) };
    }),
  );

  server.registerTool(
    'update_todo',
    {
      description: '改一件待办：只传要改的字段。time 传 "" 改成随时。reschedule=true 表示「重新约个时间」（页面会显示从哪天挪过来的）。',
      inputSchema: z.object({
        ...ref,
        new_name: z.string().min(1).max(svc.LIMITS.todoName).optional(),
        date: dayArg.optional(),
        time: z.union([timeArg, z.literal('')]).optional(),
        remind: z.boolean().optional(),
        note: z.string().max(svc.LIMITS.todoNote).optional(),
        pose: poseArg,
        reschedule: z.boolean().optional(),
      }),
    },
    write(async (u, a) => {
      const x = await loadX(u);
      const td = svc.resolveTodo(x, a);
      const input = { date: a.date, time: a.time, remind: a.remind, note: a.note, pose: a.pose };
      if (a.new_name !== undefined) input.name = a.new_name;
      for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k];
      const r = await svc.updateTodo(u.id, td.id, input, nowMs, { resched: a.reschedule === true });
      return { updated: todoOut(r.x, r.todo) };
    }),
  );

  server.registerTool(
    'complete_todo',
    {
      description:
        '标记一件待办做完了（已经做完的再调不报错，already=true）。给「溜走的」事（定了时间、那天已过）补录时传 evidence_text（≥5 字，说当时做了什么），会记成补录。',
      inputSchema: z.object({ ...ref, evidence_text: z.string().max(svc.LIMITS.evText).optional() }),
    },
    write(async (u, a) => {
      const x = await loadX(u);
      const td = svc.resolveTodo(x, a);
      const r = await svc.completeTodo(u.id, td.id, nowMs, { evidenceText: a.evidence_text });
      const y = r.x;
      const left = y.todos.filter((v) => R.isOverdue(v, y.c) || R.isTodayPending(v, y.c)).length;
      return { done: todoOut(y, r.todo), already: r.already, left_today: left };
    }),
  );

  server.registerTool(
    'reopen_todo',
    { description: '把做完的事标回没做完（撤销完成，补录证据也会清掉；过去日期的回到今天）。', inputSchema: z.object(ref) },
    write(async (u, a) => {
      const x = await loadX(u);
      const td = svc.resolveTodo(x, { ...a, name: a.name });
      const r = await svc.reopenTodo(u.id, td.id, nowMs);
      return { reopened: todoOut(r.x, r.todo) };
    }),
  );

  server.registerTool(
    'snooze_todo',
    {
      description:
        '晚点再提醒（三选一）：minutes = 几分钟后（1–720，如 5 / 15 / 30）；at = 具体时间 HH:MM（今天，已过则明天）；later = "15m" / "1h" / "eve"（今晚 20:00）。会记一次「晚点」，事项改到新时间并打开提醒；返回 snoozed_to，你要按新时间重建提醒日程。',
      inputSchema: z.object({ ...ref, minutes: z.number().int().min(1).max(720).optional(), at: timeArg.optional(), later: z.enum(['15m', '1h', 'eve']).optional() }),
    },
    write(async (u, a) => {
      const k = a.minutes ? { minutes: a.minutes } : a.at ? { at: a.at } : a.later;
      if (!k) throw new svc.AppError('INVALID', '要给 minutes、at 或 later 其中一个');
      const x = await loadX(u);
      const td = svc.resolveTodo(x, a);
      const r = await svc.snoozeTodo(u.id, td.id, k, nowMs);
      return { snoozed_to: r.label, todo: todoOut(r.x, r.todo) };
    }),
  );

  server.registerTool(
    'delete_todo',
    { description: '删掉一件待办（不可撤销；删前确认是哪一件）。别忘了取消它的提醒日程。', inputSchema: z.object(ref) },
    write(async (u, a) => {
      const x = await loadX(u);
      const td = svc.resolveTodo(x, a);
      await svc.deleteTodo(u.id, td.id, nowMs);
      return { deleted: { id: td.id, name: td.name } };
    }),
  );

  server.registerTool(
    'list_checkin_items',
    { description: '主人的全部打卡项（习惯）：频率、提醒时间、今天打没打、连续天数、本周进度。拿 id、回答「我的打卡」时调。', inputSchema: z.object({}) },
    read(async (u) => {
      const x = await loadX(u);
      return { today: x.c.today, items: x.habits.map((h) => habitOut(x, h)), app_url: APP_URL() };
    }),
  );

  const habitInput = {
    freq: z.enum(['daily', 'weekly']).optional().describe('daily 每天（默认）/ weekly 每周 N 次'),
    times_per_week: z.number().int().min(1).max(7).optional().describe('weekly 时每周几次，默认 3'),
    remind: z.union([timeArg, z.literal('')]).optional().describe('每天几点提醒（HH:MM），"" = 不提醒'),
    pose: poseArg,
  };
  const habitArgs = (a) => {
    const o = { freq: a.freq, n: a.times_per_week, remind: a.remind, pose: a.pose };
    for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
    return o;
  };
  server.registerTool(
    'add_checkin_item',
    {
      description: `加一个打卡项（习惯），如「早睡」「喝水」「每周跑步 3 次」。名字 ≤${svc.LIMITS.habitName} 字，不能和已有的重名；从今天开始算。`,
      inputSchema: z.object({ name: z.string().min(1).max(svc.LIMITS.habitName), ...habitInput, id: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/).optional().describe('可选：重试用同一个 id 避免重复') }),
    },
    write(async (u, a) => {
      const r = await svc.addHabit(u.id, { name: a.name, id: a.id, ...habitArgs(a) }, nowMs);
      return { added: r.created, item: habitOut(r.x, r.habit) };
    }),
  );
  server.registerTool(
    'update_checkin_item',
    { description: '改一个打卡项：名字、频率、每周次数、提醒时间、小塔姿势，只传要改的。', inputSchema: z.object({ ...ref, new_name: z.string().min(1).max(svc.LIMITS.habitName).optional(), ...habitInput }) },
    write(async (u, a) => {
      const x = await loadX(u);
      const h = svc.resolveHabit(x, a);
      const input = habitArgs(a);
      if (a.new_name !== undefined) input.name = a.new_name;
      const r = await svc.updateHabit(u.id, h.id, input, nowMs);
      return { updated: habitOut(r.x, r.habit) };
    }),
  );
  server.registerTool(
    'delete_checkin_item',
    { description: '删掉一个打卡项，它的全部打卡记录和补录也一起删（不可撤销，先跟主人确认）。', inputSchema: z.object(ref) },
    write(async (u, a) => {
      const x = await loadX(u);
      const h = svc.resolveHabit(x, a);
      await svc.deleteHabit(u.id, h.id, nowMs);
      return { deleted: { id: h.id, name: h.name } };
    }),
  );

  server.registerTool(
    'checkin',
    { description: '给某个打卡项打今天的卡（今天已经打过 → already=true，不重复记）。返回连续天数 / 本周进度。', inputSchema: z.object(ref) },
    write(async (u, a) => {
      const x = await loadX(u);
      const h = svc.resolveHabit(x, a);
      const r = await svc.checkin(u.id, h.id, nowMs);
      return { already: r.already, item: habitOut(r.x, r.habit) };
    }),
  );
  server.registerTool(
    'undo_checkin',
    { description: '撤销某天的打卡（默认今天；也能撤销补录）。', inputSchema: z.object({ ...ref, day: dayArg.optional() }) },
    write(async (u, a) => {
      const x = await loadX(u);
      const h = svc.resolveHabit(x, a);
      const r = await svc.undoCheckin(u.id, h.id, a.day, nowMs);
      return { undone_day: r.day, item: habitOut(r.x, r.habit) };
    }),
  );
  server.registerTool(
    'backfill_checkin',
    {
      description: `补录：主人之前做了但忘了打卡。day 必须在最近 ${R.BACKFILL_HABIT_DAYS} 天内、今天之前、开始打卡之后，且那天没打过；evidence_text 是主人说的当时做了什么（${svc.LIMITS.evTextMin}–${svc.LIMITS.evText} 字）。照片证据请主人在网页「补录」里放。`,
      inputSchema: z.object({ ...ref, day: dayArg, evidence_text: z.string().min(1).max(svc.LIMITS.evText) }),
    },
    write(async (u, a) => {
      const x = await loadX(u);
      const h = svc.resolveHabit(x, a);
      const r = await svc.backfillCheckin(u.id, h.id, a.day, a.evidence_text, nowMs);
      return { backfilled_day: a.day, item: habitOut(r.x, svc.resolveHabit(r.x, { id: h.id })) };
    }),
  );

  server.registerTool(
    'week_summary',
    {
      description:
        '一周统计（周一到周日，和网页「记录」页一致）：完成几件、晚点了几次、溜走的事、计划中的事、每个打卡项的完成率、每天的数量。day 是这周里的任意一天，默认本周。用于周复盘。',
      inputSchema: z.object({ day: dayArg.optional() }),
    },
    read(async (u, a) => svc.weekSummary(await loadX(u), a.day)),
  );
  server.registerTool(
    'day_summary',
    {
      description: '某一天的明细（默认今天）：做完的、溜走的、计划中的、打了哪些卡、还有哪些卡没打，以及一句小结 recap。用于当晚小结。',
      inputSchema: z.object({ day: dayArg.optional() }),
    },
    read(async (u, a) => svc.daySummary(await loadX(u), a.day)),
  );
  server.registerTool(
    'day_card',
    {
      description:
        '今日打卡图的数据（默认今天）：日期、每个打卡项做没做 / 连续天数 / 补录标记、待办完成 X/Y、用哪只小塔（hero）、一句话 line。skip=true 表示那天没有打卡项也没有待办，不要出图。把结果存成 JSON，用 Skill 的 scripts/day_card.cjs 画成图片再发。',
      inputSchema: z.object({ day: dayArg.optional() }),
    },
    read(async (u, a) => svc.dayCard(await loadX(u), a.day)),
  );
  return server;
}

const handler = createMcpHandler(
  (ctx) => {
    const sub = ctx.authInfo?.extra?.sub;
    if (typeof sub !== 'string' || !sub) throw new Error('authenticated subject required');
    return buildServer(sub, ctx.authInfo.extra.nowMs ?? Date.now());
  },
  { responseMode: 'json' },
);

export async function handleMcp(request) {
  // 401 + WWW-Authenticate（没有网关身份头）/ 403 跨站 Origin；通过后 authInfo.extra.sub = 主人在本应用的 ID（小塔代表主人时）
  const r = await auth.agent.authenticate(request);
  if (r.response) return r.response;
  r.authInfo.extra.nowMs = svc.nowFrom(request.headers);
  return handler.fetch(request, { authInfo: r.authInfo });
}
