import { all, one, run } from './db.js';
import { t } from './config.js';
import { AppError } from './service.js';
import { cycleStart, isTimezone, localDate } from './time.js';

export const DEFAULT_BOARD_NAME = '每日薄肌运动榜';

export const normalizeName = (name) => String(name || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

const req = (v, label, max = 200) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new AppError('INVALID', `${label} is required`);
  if (s.length > max) throw new AppError('INVALID', `${label} must be at most ${max} characters`);
  return s;
};

async function boardById(id) {
  const b = await one(`SELECT * FROM ${t('lb_leaderboards')} WHERE id = ? AND status = 'active'`, [String(id || '')]);
  if (!b) throw new AppError('NOT_FOUND', `leaderboard not found: ${id}`, 404);
  return b;
}

// 用户靠名字选榜；Agent 也可以传之前拿到的 ID。
export async function resolveBoard(ref = {}) {
  if (typeof ref.leaderboard_id === 'string' && ref.leaderboard_id.trim()) return boardById(ref.leaderboard_id.trim());
  const key = normalizeName(ref.name);
  if (!key) throw new AppError('INVALID', 'name or leaderboard_id is required');
  const b = await one(`SELECT * FROM ${t('lb_leaderboards')} WHERE name_key = ? AND status = 'active' ORDER BY id LIMIT 1`, [key]);
  if (!b) {
    throw new AppError(
      'NOT_FOUND',
      `no leaderboard named "${String(ref.name || '').trim()}"; check the name with the user, or offer to create one with create_leaderboard`,
      404,
    );
  }
  return b;
}

export async function createLeaderboard(userId, { name, timezone }) {
  const clean = req(name, 'name', 40).normalize('NFKC').replace(/\s+/g, ' ');
  const tz = req(timezone, 'timezone', 64);
  if (!isTimezone(tz)) throw new AppError('INVALID', `Invalid IANA timezone: ${tz}`);
  const id = `lb_${crypto.randomUUID()}`;
  const activeFrom = cycleStart(localDate(new Date(), tz));
  const now = Date.now();
  try {
    await run(`INSERT INTO ${t('lb_leaderboards')} (id, name, name_key, timezone, cycle_anchor_date, status, creator_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`, [id, clean, normalizeName(clean), tz, activeFrom, userId, now]);
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) throw new AppError('NAME_TAKEN', `a leaderboard named "${clean}" already exists; join it or choose another name`, 409);
    throw e;
  }
  return { leaderboard_id: id, name: clean, timezone: tz };
}

// 系统默认榜：第一次有人加入时自动建（创建者记为 system）。
async function ensureDefaultBoard() {
  const key = normalizeName(DEFAULT_BOARD_NAME);
  const existing = await one(`SELECT id FROM ${t('lb_leaderboards')} WHERE name_key = ? AND status = 'active'`, [key]);
  if (existing) return;
  try {
    await createLeaderboard('system', { name: DEFAULT_BOARD_NAME, timezone: 'Asia/Shanghai' });
  } catch (e) {
    if (!(e instanceof AppError && e.code === 'NAME_TAKEN')) throw e;
  }
}

export async function join(userId, { name, leaderboard_id, display_name }) {
  if (!leaderboard_id && normalizeName(name) === normalizeName(DEFAULT_BOARD_NAME)) await ensureDefaultBoard();
  const b = await resolveBoard({ name, leaderboard_id });
  const dn = req(display_name, 'display_name', 40);
  // Opt in at the same instant we capture the last event ID. Renaming does not reset consent.
  const today = localDate(new Date(), b.timezone);
  await run(
    `INSERT INTO ${t('lb_members')} (membership_id, leaderboard_id, user_id, display_name, status, joined_at, activity_after, activity_since)
     VALUES (?, ?, ?, ?, 'active', ?, (SELECT COALESCE(MAX(id), 0) FROM ${t('checkins')} WHERE user_id = ?), ?)
     ON CONFLICT(leaderboard_id, user_id) DO UPDATE SET display_name = excluded.display_name, status = 'active',
       joined_at = CASE WHEN activity_after IS NULL THEN excluded.joined_at ELSE joined_at END, left_at = NULL,
       activity_after = COALESCE(activity_after, excluded.activity_after), activity_since = COALESCE(activity_since, excluded.activity_since)`,
    [`mem_${crypto.randomUUID()}`, b.id, userId, dn, Date.now(), userId, today],
  );
  return { leaderboard_id: b.id, name: b.name, display_name: dn, status: 'active' };
}

export async function leave(userId, ref) {
  const b = await resolveBoard(ref);
  const rs = await run(
    `UPDATE ${t('lb_members')} SET status = 'left', activity_after = NULL, activity_since = NULL, left_at = ? WHERE leaderboard_id = ? AND user_id = ? AND status = 'active' RETURNING membership_id`,
    [Date.now(), b.id, userId],
  );
  if (!rs.rows.length) return { name: b.name, status: 'left', idempotent: true };
  return { name: b.name, membership_id: rs.rows[0].membership_id, status: 'left', idempotent: false };
}

export async function myBoards(userId) {
  return all(
    `SELECT b.id AS leaderboard_id, b.name, b.timezone, m.display_name
       FROM ${t('lb_members')} m JOIN ${t('lb_leaderboards')} b ON b.id = m.leaderboard_id
      WHERE m.user_id = ? AND m.status = 'active' AND m.activity_after IS NOT NULL AND b.status = 'active'
      ORDER BY m.joined_at DESC`, [userId]);
}

async function activityEntries(b, viewer, start, today) {
  // Aggregate inside the DB. Neither the viewer nor the ranking API sees workout details.
  const rows = await all(
    `WITH participant AS (
       SELECT 1 FROM ${t('lb_members')} WHERE user_id = ? AND leaderboard_id = ? AND status = 'active' AND activity_after IS NOT NULL
     ), totals AS (
       SELECT m.user_id, m.display_name,
              ROUND(SUM(json_extract(c.data,'$.met') * json_extract(c.data,'$.minutes')), 1) AS points
         FROM ${t('lb_members')} m JOIN ${t('checkins')} c ON c.user_id = m.user_id
        WHERE m.leaderboard_id = ? AND m.status = 'active' AND c.id > m.activity_after
          AND c.kind = 'workout' AND c.local_date BETWEEN ? AND ? AND c.local_date >= m.activity_since
          AND json_type(c.data,'$.met') IN ('integer','real') AND json_extract(c.data,'$.met') > 0
          AND json_extract(c.data,'$.met') <= 100 AND json_type(c.data,'$.minutes') = 'integer'
          AND json_extract(c.data,'$.minutes') BETWEEN 1 AND 1440
          AND EXISTS (SELECT 1 FROM participant)
        GROUP BY m.user_id, m.display_name
     )
     SELECT RANK() OVER (ORDER BY points DESC) AS place, display_name, points, user_id = ? AS me
       FROM participant LEFT JOIN totals ON 1 ORDER BY points DESC, user_id`,
    [viewer, b.id, b.id, start, today, viewer],
  );
  if (!rows.length) throw new AppError('NOT_MEMBER', '运动量榜仅对本榜成员可见', 403);
  return rows.filter((r) => r.points != null).map((r) => ({
    rank: Number(r.place), display_name: r.display_name, score: Number(r.points), me: Boolean(r.me),
  }));
}

export async function getLeaderboard(ref, viewerUserId = null) {
  const period = ref.period === 'day' ? 'day' : 'week';
  if (!ref.leaderboard_id && normalizeName(ref.name) === normalizeName(DEFAULT_BOARD_NAME)) await ensureDefaultBoard();
  const b = await resolveBoard(ref);
  const today = localDate(new Date(), b.timezone);
  const weekStart = cycleStart(today);
  if (!viewerUserId) throw new AppError('NOT_MEMBER', '运动量榜仅对本榜成员可见', 403);
  return {
    leaderboard_id: b.id, name: b.name, timezone: b.timezone, period,
    mode: 'activity', scoring: 'sum_met_minutes', date: period === 'day' ? today : undefined,
    cycle_start: period === 'week' ? weekStart : undefined,
    entries: await activityEntries(b, viewerUserId, period === 'day' ? today : weekStart, today),
  };
}
