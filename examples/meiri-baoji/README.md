# 示例：每日薄肌（meiri-baoji）

陪主人安排运动、饮食和恢复。主人在微信里发一张午饭照片、说一句「今天跑了 5 公里」，小塔估算、记录、调整计划；网页打开先看到今天，想多看再展开本周、运动榜和身体趋势。

比[小塔打卡](../xiaota-daka/)更大的应用，适合看：一个技能怎样拆成多份 references、怎样在聊天里出图、数据表怎样一版一版加。

| 部分 | 在哪 | 看什么 |
| --- | --- | --- |
| 技能（聊天里用） | [`skill/SKILL.md`](skill/SKILL.md) | 短主文件 + 按需读的 [references](skill/references/)：工具字段和场景（`operations.md`）、可以主动提的时机、运动榜、苹果健康截图、陪伴话题 |
| 技能脚本 | [`skill/scripts/`](skill/scripts/) | `share_card.py`、`card_studio.py` 把应用返回值画成分享卡和 15 款本地卡片；小塔也可以用 `--facts` 拿最少字段自己画 |
| 网页 | [`app/public/`](app/public/) | 一个入口 `index.html`；分享图在浏览器本地生成，用户选的照片不上传 |
| 后端 + MCP | [`app/src/`](app/src/) | Hono：网页 API 和同站 `/mcp` 共用业务层（`service.js`、`fitness.js`、`leaderboard.js`、`targets.js`） |
| 身份 | [`app/src/auth.js`](app/src/auth.js)、[`app/src/vendor/miniapp-auth/`](app/src/vendor/miniapp-auth/) | 和小塔打卡同一个共用模块；平台托管时走网关模式 |
| 数据库 | [`app/migrations/`](app/migrations/) | 4 个只追加的迁移：基础表 → 目标和提交防重 → 运动目标 → 按生效日的目标（含从旧表导入）。说明见 [`docs/data-model.md`](docs/data-model.md) |
| 测试 | [`app/test/`](app/test/)、[`tests/`](tests/) | Node 单测用临时 SQLite 和本地签发的身份；Python 测试覆盖出图脚本 |

数据要点：

- `baoji_checkins` 每件发生过的事记一次（餐、运动、睡眠、体重、饮水），量化指标按类型校验，没给的值保持未知。
- `baoji_targets` 按人、指标、生效日保存目标，只读当时有效的那个。`baoji_plans` 追加版本。
- `baoji_lb_leaderboards`、`baoji_lb_members`：运动榜和每人同意加入时的起点，退出即撤下。
- 提醒由小塔的定时任务管理，长期偏好放小塔记忆，应用不发消息。

## 本地跑

```bash
cd app
npm ci
npm run migrate        # 把 migrations/*.sql 迁到 ./local.db（记在 _opentag_migrations，和平台同样的记法）
npm test
npm run dev            # http://localhost:3000
cd .. && python3 -m unittest discover -s tests
```

不要在带着 `TURSO_*` 环境变量或线上凭证的 shell 里跑。

## 让小塔部署

把整个 `meiri-baoji/` 文件夹交给你的小塔，说「把这个文件夹部署成应用」。小塔按[指南的部署步骤](../../skills/skill-development/references/mini-app.md)做：建库、建应用、绑库，然后 `opentag app deploy <app> <folder>`，平台先跑 `app/migrations/` 里新的文件再部署。

- 换成你自己的名字：示例的应用叫 `meiri-baoji`，MCP 叫 `xiaota-meiri-baoji`（历史原因没统一；新应用请按指南用同一个名字），技能名在应用市场全局唯一，要换掉。
- 把 `skill/SKILL.md` 里的网页地址和 MCP 地址换成 `opentag app show` 给出的 `https://<slug>.apps.xiaota.me`。这里的网页地址只用来直达网页里的某一处（如 `#plan`）；让人试用、分享应用时，发 `opentag app deploy` 打印的 `Link`（应用页）。
- 迁移只追加：要改表就加 `0005_….sql`，不要改已经跑过的文件。

示例的 `skill/SKILL.md` 用 `required-mcp` 指向应用自己的 `https://<slug>.apps.xiaota.me/mcp`（`auth: opentag-agent`），平台同样认作这个应用自带的 MCP；新写的应用按指南用更短的 `required-mini-app: <slug>`。
