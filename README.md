# 小塔应用开发指南

给 AI 编程助手（Claude Code、Codex、DeepSeek 等）用的小塔应用开发指南。一个小塔应用可以包括聊天里用的部分（技能）、网页和小塔用的工具（MCP），由小塔平台托管，不需要自己的服务器、Vercel 或数据库账号。

指南本身就是一个 [Agent Skill](https://agentskills.io/specification)，在 [skills/skill-development/](skills/skill-development/)：

- `SKILL.md`：一个应用由哪几部分组成、用户确认、私有和公开、审核和发布、MCP 怎么选
- `references/skill.md`：写技能文档、测试、发布、changelog
- `references/mini-app.md`：做网页、数据库、身份、上线前检查
- `references/mcp.md`：做 MCP、身份、接第三方 MCP
- `references/service.md`：聊天、网页、卡片、提醒怎样配合
- `references/other-agents.md`：用 Codex、DeepSeek 等其他 Agent 做，同步代码，交给小塔部署和提交
- `CHANGELOG.md`：每一版改了什么

## 示例应用

[examples/](examples/) 里有两个完整的小塔应用，每个都有聊天里用的部分（技能）、网页、小塔用的工具（MCP）和数据库，可以照着做，也可以复制改名后让你的小塔部署：

- [小塔打卡](examples/xiaota-daka/)：提醒备忘 + 习惯打卡。结构简单，适合第一次看。
- [每日薄肌](examples/meiri-baoji/)：运动、饮食、睡眠记录和运动榜。技能拆成多份 references，聊天里出图，迁移一版一版加。

每个示例的 README 写了它展示什么、本地怎么跑、怎样交给小塔部署。

## 用 Codex、DeepSeek 等其他 Agent 做

Codex（ChatGPT 里写代码用的也是它）、DeepSeek 等编程 Agent 装上这份指南、照着做，就能做小塔应用。指南里的 `opentag` 命令只有小塔能运行，你的电脑上没有，也不用装：其他 Agent 负责写代码和本地测试，部署、试用、提交由你自己的小塔来做。

1. **给 Agent 装上指南**：技能文件夹是本仓库的 [skills/skill-development/](skills/skill-development/)。Codex 读 `~/.agents/skills/` 和项目里的 `.agents/skills/`；DeepSeek 跟着你用的编程 Agent 走（DeepSeek Harness，或在 Claude Code、Codex 里填 DeepSeek 的 key）。最省事的是把下面这段发给它：「把 https://github.com/first-tree-ai/xiaota-app-guide 克隆到 ~/xiaota-app-guide，把 skills/skill-development 装成你能用的技能，装好告诉我技能名。」
2. **让它做**：说清你要什么应用，让它先读指南、按指南的文件夹结构写、本地跑通测试。
3. **同步代码**：推荐推到 GitHub 仓库（可以是私有的）。别的办法也行，只要小塔拿到最新代码：小塔在你电脑上就告诉它文件夹路径，或把压缩包发到聊天里。
4. **交给小塔**：跟小塔说「连接 GitHub」，确认并登录一次；再说「从 <仓库地址> 拉最新代码，部署成应用」。小塔把试用链接发给你。
5. **发布**：试用满意了说「提交到应用市场」，在确认页点确认；审核通过后上架。以后更新：让 Agent 改好推上去，跟小塔说「拉最新代码，更新这个应用」。

每一步的详细做法和可以直接复制的提示词，见 [references/other-agents.md](skills/skill-development/references/other-agents.md)。

密码、token、API key 不要写进代码或发在聊天里。应用要用的密钥，让小塔用 `opentag app env set` 存到平台上，它会告诉你怎么安全地填。

## 在 Claude Code 里用

作为插件市场添加，安装插件：

```text
/plugin marketplace add first-tree-ai/xiaota-app-guide
/plugin install xiaota-app-guide@xiaota-app-guide
```

### 打开自动更新

第三方插件市场默认不自动更新，要手动打开一次：

1. 在 Claude Code 里运行 `/plugin`。
2. 切到「Marketplaces」页。
3. 选中 `xiaota-app-guide`。
4. 选「Enable auto-update」。

打开后，Claude Code 每次启动都会检查新版并自动更新插件（更新后按提示重启生效）。想马上更新，运行 `/plugin marketplace update xiaota-app-guide`。

## 保持最新

小塔平台会变，指南跟着改。以本仓库 `main` 分支为准：Claude Code 打开自动更新，其他 Agent 每次做小塔应用前在克隆目录里 `git pull`。

---

## English

**Xiaota App Guide** is an [Agent Skill](https://agentskills.io/specification) that teaches coding agents (Claude Code, Codex, DeepSeek and others) to build apps for 小塔 (Xiaota): a chat part (Skill), an optional web page and tools (MCP), all hosted by the platform. The guide lives in `skills/skill-development/` (written mostly in Chinese; `references/mini-app.md` and `references/mcp.md` are in English).

- **No `opentag` CLI on your machine:** you write and test the app locally; your own 小塔 runs `opentag app deploy` / `opentag app submit`. Recommended: push the code to GitHub, tell 小塔 「连接 GitHub」 (connect GitHub) once, then ask it to pull the latest code and deploy, and later to submit to the app market. Any other hand-off works as long as 小塔 gets the latest code (a local path, a zip in chat).
- **Examples:** `examples/xiaota-daka` (reminders + habit check-ins) and `examples/meiri-baoji` (workouts, meals, sleep, leaderboard) are complete apps: Skill, web page, MCP and database migrations, with tests.
- **Claude Code:** `/plugin marketplace add first-tree-ai/xiaota-app-guide`, then `/plugin install xiaota-app-guide@xiaota-app-guide`. Turn on auto-update once: `/plugin` → Marketplaces → `xiaota-app-guide` → Enable auto-update.
- **Codex, DeepSeek and other agents:** install `skills/skill-development/` as a skill (Codex reads `~/.agents/skills/` and `.agents/skills/`; DeepSeek follows the agent you run it in), `git pull` the clone before each task. Steps and prompts: `references/other-agents.md`.
