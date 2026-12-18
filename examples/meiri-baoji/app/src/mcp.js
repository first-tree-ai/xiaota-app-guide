// MCP 端点（Streamable HTTP，无状态 JSON 响应），和网页共用 service.js / leaderboard.js + 数据库。
// Agent 只能通过这些工具操作数据，拿不到数据库凭证。身份只来自令牌，工具参数里没有身份字段。
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { keySchema, sessionsSchema } from './fitness.js';
import { targetRules } from './targets.js';
import * as svc from './service.js';
import * as lb from './leaderboard.js';
import { auth } from './auth.js';

const ok = (v) => ({ content: [{ type: 'text', text: JSON.stringify(v, null, 2) }] });
const fail = (e) => ({
  isError: true,
  content: [{ type: 'text', text: e instanceof svc.AppError ? `${e.code}: ${e.message}` : '服务暂时出错，请稍后再试' }],
});
const wrap = (fn) => fn().then(ok, (e) => (e instanceof svc.AppError ? fail(e) : (console.error(e), fail(e))));

const APP_URL = () => auth.publicUrl() || 'https://meiri-baoji.apps.xiaota.me'; // 平台托管 = 网关地址，旧部署 = APP_PUBLIC_URL

// 还没连上主人账号时提示主人打开应用点「开始使用」（文案在 auth.js）；限流和网页共用数据库限流表。
const requireLinked = (agentSub) => auth.links.require(agentSub);
const agentRate = (agentSub, name, limit, windowSec) => auth.agent.rate(agentSub, name, limit, windowSec);

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('YYYY-MM-DD，用户时区的日期；不写 = 今天');
const boardRef = {
  name: z.string().max(40).optional().describe('排行榜名字（用户说的名字，不区分大小写）'),
  leaderboard_id: z.string().max(80).optional().describe('之前结果里拿到的 ID（不要给用户看）'),
};

export function buildServer(agentSub) {
  const server = new McpServer({ name: 'xiaota-meiri-baoji', version: '0.10.0' });
  // 先换成主人的用户，再按 Agent 限流写操作。
  const asUser = (fn, write = true) =>
    wrap(async () => {
      const u = await requireLinked(agentSub);
      if (write) await agentRate(agentSub, 'write', 60, 60);
      return fn(u.id);
    });
  const tool = (name, description, shape, handler) => server.registerTool(name, { description, inputSchema: z.object(shape) }, handler);

  // ---------- 连接状态 ----------
  tool('whoami', '查看小塔现在用的是哪个账号和应用链接。linked=false 表示主人还没打开应用点「开始使用」。', {}, () =>
    wrap(async () => {
      const u = await auth.links.user(agentSub);
      return u ? { linked: true, nickname: u.nickname, app_url: APP_URL() } : { linked: false, app_url: APP_URL() };
    }),
  );

  // ---------- 个人目标 ----------
  tool('get_profile', '读取用户资料：昵称、时区、目标、每日热量和三大营养素目标、每周运动消耗目标和天数、目标体重和体脂率。', {}, () =>
    asUser((uid) => svc.getProfile(uid), false),
  );
  tool(
    'update_profile',
    '更新用户资料，只传要改的字段。营养和身体目标从当天生效，运动目标从本周生效，传 null 取消单项目标。',
    {
      nickname: z.string().max(20).optional(),
      timezone: z.string().max(64).optional().describe('IANA 时区，如 Asia/Shanghai'),
      goal: z.string().max(200).optional(),
      ...Object.fromEntries(Object.entries(targetRules).map(([key, { field, min, max, decimal }]) =>
        [key, (decimal ? z.number() : z.number().int()).min(min).max(max).nullable().optional().describe(field)])),
    },
    (input) => asUser((uid) => svc.updateProfile(uid, input)),
  );
  // ---------- 打卡 ----------
  const checkinShape = {
    session_key: keySchema.nullable().optional().describe('可选，只有能确定对应哪次安排且关联有用才填。未关联也计入运动量，null 解除关联'),
    kind: z.enum(svc.CHECKIN_KINDS).describe('meal 一餐 / workout 训练 / weight 体重 / sleep 睡眠 / water 喝水 / other'),
    date: date.optional(),
    time: z.string().regex(/^\d{2}:\d{2}$/).optional().describe('HH:MM'),
    label: z.string().max(60).optional().describe('如“晚饭 · 一人份”“力量 · 腿日”'),
    body: z.string().max(1000).optional().describe('文字记录（点评要点、体感等）'),
    data: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        '结构化字段，其他细节写在 body：meal {kcal:"650-850", macros:{protein,carb,fat}, dishes:"食物及份量", source:"photo"|"label"|"estimate"|"manual"}；workout 填实际而非计划 {minutes, sport, distance_km, active_kcal:活动千卡或区间, active_kcal_source:"device"|"estimate"|"manual", movements:[{name,sets,reps,kg,seconds,note}], met:可选平均强度}，运动字段都可省；weight {kg, body_fat_pct:体脂率百分数}，两项都可单独记；sleep 按醒来日期 {hours, sleep_type:"main"|"nap", energy:"low"|"ok"|"good"}；water {ml}',
      ),
  };
  const submission_id = keySchema.optional().describe('每次新写入用唯一标识，超时重试沿用');
  tool('add_checkin', '按主人要求记录，返回 id。营养估算用范围。ALREADY_LOGGED 表示已记，SESSION_CHANGED 请重读安排。', { ...checkinShape, submission_id }, (input) =>
    asUser((uid) => svc.addCheckin(uid, input)),
  );
  tool(
    'update_checkin',
    '改原打卡，data 和 macros 按字段合并，清掉一个值传 null。',
    { id: z.number().int(), ...Object.fromEntries(Object.entries(checkinShape).map(([k, v]) => [k, v.optional()])) },
    ({ id, ...patch }) => asUser((uid) => svc.updateCheckin(uid, id, patch)),
  );
  tool('delete_checkin', '删除一条打卡（用户要求时）。', { id: z.number().int() }, ({ id }) => asUser((uid) => svc.deleteCheckin(uid, id)));
  tool(
    'list_checkins',
    '按日期范围列出打卡（默认最近 14 天），可按 kind 筛。看最近练过什么、吃过什么时用。',
    { from: date.optional(), to: date.optional(), kind: z.enum(svc.CHECKIN_KINDS).optional(), limit: z.number().int().min(1).max(500).optional() },
    (input) => asUser((uid) => svc.listCheckins(uid, input), false),
  );

  // ---------- 每日 / 每周复盘 ----------
  tool('get_day', '查询当日已记餐食、摄入区间和目标、训练安排及实际记录、睡眠体感、复盘。点评和提醒前看最新状态，缺失不算零。', { date: date.optional() }, ({ date: d }) =>
    asUser((uid) => svc.getDay(uid, d), false),
  );
  tool(
    'save_day_review',
    '记录当天值得记住的一件事和明天的小建议。',
    {
      date: date.optional(),
      summary: z.string().max(500).optional(),
      tomorrow: z.string().max(200).optional(),
    },
    ({ date: d, ...input }) => asUser((uid) => svc.saveDay(uid, d, input)),
  );
  tool('get_week', '读取某一周（周一开始，默认本周）：一周内的训练安排（弹性项目只列一次）、实际运动、摄入、睡眠和复盘。activity.active_kcal 是已记运动消耗和周目标，未关联也统计。', { date: date.optional() }, ({ date: d }) =>
    asUser((uid) => svc.getWeek(uid, d), false),
  );
  tool(
    'save_week_review',
    '保存周复盘，只改传入的字段，没传的保留原文：summary 两三段总结，best 这周最棒的一件事，next 下周只改的一件事。date 为该周任意一天。',
    { date: date.optional(), summary: z.string().max(1000).optional(), best: z.string().max(200).optional(), next: z.string().max(200).optional() },
    ({ date: d, ...input }) => asUser((uid) => svc.saveWeek(uid, d, input)),
  );

  tool(
    'get_body_trend',
    '体重和体脂率趋势（默认最近 90 天，最多一年）：points 每天一个值（当天最后一次），weeks 周一起的周均，latest、change（区间内首末之差）和目标。',
    { from: date.optional(), to: date.optional() },
    (input) => asUser((uid) => svc.getBody(uid, input), false),
  );

  // ---------- 计划 ----------
  tool(
    'save_plan',
    '保存一版计划（每次改动出新版本，旧版保留）。kind: workout 运动 / meal 饮食 / life 作息。content 用 Markdown 写完整计划；change_note 写改了什么。',
    { submission_id, base_version: z.number().int().min(0).optional().describe('上一版版本号，首次为 0。CONFLICT 时重读'),
      sessions: sessionsSchema.optional().describe('仅运动计划，完整快照。每次训练一项，改期保留 key。省略保留原安排，空数组清空'),
      kind: z.enum(svc.PLAN_KINDS), title: z.string().min(1).max(60), content: z.string().min(1).max(6000), change_note: z.string().max(200).optional() },
    (input) => asUser((uid) => svc.savePlan(uid, input)),
  );
  tool('get_plans', '读取当前计划（每种的最新版），history=true 时附带历史版本列表。', { kind: z.enum(svc.PLAN_KINDS).optional(), history: z.boolean().optional() }, (input) =>
    asUser((uid) => svc.getPlans(uid, input), false),
  );

  // Join is a single explicit consent to share future activity with one group.
  tool('create_leaderboard', '创建运动量榜，创建不会自动加入。榜名唯一，知道名称的人可以加入。',
    { name: z.string().min(1).max(40), timezone: z.string().min(1).max(64).describe('IANA 时区') },
    (input) => asUser((uid) => lb.createLeaderboard(uid, input)));
  tool('join_leaderboard', `主人明确同意后按名加入运动榜，默认榜「${lb.DEFAULT_BOARD_NAME}」。只展示加入后的运动积分、名次、昵称。`,
    { ...boardRef, display_name: z.string().min(1).max(40).describe('主人选定的昵称') },
    (input) => asUser((uid) => lb.join(uid, input)));
  tool('leave_leaderboard', '退出并立即从榜上移除。', boardRef, (input) => asUser((uid) => lb.leave(uid, input)));
  tool('list_my_leaderboards', '列出正在参加的运动榜。', {}, () => asUser((uid) => lb.myBoards(uid), false));
  tool('get_leaderboard', '成员查看运动积分，强度乘实际分钟累加，me=true 是主人。',
    { ...boardRef, period: z.enum(['day', 'week']) }, (input) => asUser((uid) => lb.getLeaderboard(input, uid), false));

  return server;
}

const handler = createMcpHandler(
  (ctx) => {
    const sub = ctx.authInfo?.extra?.sub;
    if (typeof sub !== 'string' || !sub) throw new Error('authenticated subject required');
    return buildServer(sub);
  },
  { responseMode: 'json' },
);

export async function handleMcp(request) {
  // 503 未配置 / 401 + WWW-Authenticate / 403 跨站 Origin；通过后 authInfo.extra.sub = Agent 身份
  const r = await auth.agent.authenticate(request);
  if (r.response) return r.response;
  return handler.fetch(request, { authInfo: r.authInfo });
}
