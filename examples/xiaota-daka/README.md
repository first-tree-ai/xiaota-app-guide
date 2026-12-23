# 示例：小塔🦦打卡（xiaota-daka）

提醒备忘 + 习惯打卡。主人在聊天里说「提醒我下午三点给物业打电话」「我要每天早睡」，小塔记下、到点提醒；主人在手机上打开网页，看到的是同一份数据。

这个示例展示一个完整的小塔应用由哪几部分组成：

| 部分 | 在哪 | 看什么 |
| --- | --- | --- |
| 技能（聊天里用） | [`skill/SKILL.md`](skill/SKILL.md) | `required-mcp` 声明应用自带的 MCP；工具对照表；提醒全部由小塔用平台日程发（应用自己不发消息）；到点先查状态再提醒、最多跟进一次；微信服务号 48 小时 5 条的额度怎么省 |
| 技能脚本 | [`skill/scripts/day_card.cjs`](skill/scripts/day_card.cjs) | 小塔每晚把 `day_card` 工具的结果画成一张打卡图 |
| 网页 | [`app/public/`](app/public/) | 纯 HTML/JS，没有构建步骤；`npm run stamp` 给 css/js 地址加内容哈希，防 webview 缓存 |
| 后端 + MCP | [`app/src/`](app/src/) | Hono：网页 API `/api/*` 和小塔用的 MCP `/mcp` 共用同一个业务层（`service.js`、`rules.js`） |
| 身份 | [`app/src/auth.js`](app/src/auth.js)、[`app/src/vendor/miniapp-auth/`](app/src/vendor/miniapp-auth/) | 网关模式：平台网关负责登录和「开始使用」，应用只认网关签名的 `X-OpenTag-Identity` 头。小塔代表主人调用 `/mcp` 时看到的就是主人的数据，不需要绑定码 |
| 数据库 | [`app/migrations/0001_init.sql`](app/migrations/0001_init.sql) | 待办、打卡项、打卡记录、补录照片（只给本人看）、时区设置。按 `user_id` 隔离，表名统一前缀 `daka_` |
| 测试 | [`app/tests/`](app/tests/)、[`tests/ui/`](tests/ui/) | 单测自己签身份头、用 `x-daka-now` 模拟时钟；UI 测试用 Playwright 在本地跑 |

## 本地跑

```bash
cd app
npm install
npm run migrate        # 把 migrations/*.sql 迁到 ./local.db
npm test
npm run dev:gateway    # http://localhost:3000，模拟平台网关（本地用户 dev-user），页面可用 ?now= 模拟时钟
```

`?now`、`x-daka-now` 这些测试钩子只在本地生效，线上无效。

## 让小塔部署

本地跑通后，把整个 `xiaota-daka/` 文件夹交给你的小塔（本机路径或它能拉取的 Git 仓库），说「把这个文件夹部署成应用」。小塔按[指南的部署步骤](../../skills/skill-development/references/mini-app.md)做：

1. 换成你自己的名字：应用名、数据库名、MCP 名、技能名用同一个（示例里都是 `xiaota-daka`，应用市场里全局唯一，要换掉），表前缀也可以跟着改。
2. `opentag db create`、`opentag app create`、`opentag app db bind`，然后 `opentag app deploy <app> <folder>`：平台先跑 `app/migrations/` 里新的文件，再部署 `app/`，并把 `skill/` 作为测试版装上。
3. 把 `skill/SKILL.md` 里发给主人的链接换成 `opentag app deploy` 打印的 `Link`（应用页），MCP 地址换成 `https://<slug>.apps.xiaota.me/mcp`（网页地址看 `opentag app show`），再部署一次。
4. 部署后跑冒烟测试：`node scripts/smoke.js https://<slug>.apps.xiaota.me`。

示例的 `skill/SKILL.md` 用 `required-mcp` 指向应用自己的 `https://<slug>.apps.xiaota.me/mcp`（`auth: opentag-agent`），平台同样认作这个应用自带的 MCP；新写的应用按指南用更短的 `required-mini-app: <slug>`。
