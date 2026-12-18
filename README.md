# 小塔应用开发指南

给 AI 编程助手（Claude Code、Codex、ChatGPT 等）用的小塔应用开发指南。一个小塔应用可以包括聊天里用的部分（技能）、网页（小程序）和小塔用的工具（MCP），由小塔平台托管，不需要自己的服务器、Vercel 或数据库账号。

指南本身就是一个 [Agent Skill](https://agentskills.io/specification)，在 [skills/skill-development/](skills/skill-development/)：

- `SKILL.md`：一个应用由哪几部分组成、用户确认、私有和公开、审核和发布、MCP 怎么选
- `references/skill.md`：写技能文档、测试、发布、changelog
- `references/mini-app.md`：做网页、数据库、身份、上线前检查
- `references/mcp.md`：做 MCP、身份、接第三方 MCP
- `references/service.md`：聊天、网页、卡片、提醒怎样配合
- `CHANGELOG.md`：每一版改了什么

## 示例应用

[examples/](examples/) 里有两个完整的小塔应用，每个都有聊天里用的部分（技能）、网页、小塔用的工具（MCP）和数据库，可以照着做，也可以复制改名后让你的小塔部署：

- [小塔打卡](examples/xiaota-daka/)：提醒备忘 + 习惯打卡。结构简单，适合第一次看。
- [每日薄肌](examples/meiri-baoji/)：运动、饮食、睡眠记录和运动榜。技能拆成多份 references，聊天里出图，迁移一版一版加。

每个示例的 README 写了它展示什么、本地怎么跑、怎样交给小塔部署。

## 部署、试用、发布交给你的小塔

指南里的 `opentag` 命令（`opentag app deploy`、`opentag app submit` 等）只在小塔上能运行，你的电脑上没有这个命令，也不用装。分工是：你用 Claude Code、Codex 或 ChatGPT 写代码、在本地测试；部署、试用、发布由你自己的小塔来做。小塔预装了同一份「小塔应用开发指南」。

1. **写好应用文件夹**，按指南的结构：只在聊天里用的放 `my-app/skill/SKILL.md`；带网页的再加 `my-app/app/`。带网页的先在本地跑通（`npm install`、`npm run migrate`、`npm run dev`，打开 `http://localhost:3000`）。
2. **把文件夹交给小塔**：
   - 小塔装在你自己的电脑上：把文件夹的完整路径告诉它。
   - 小塔在云端：把代码放进小塔能拉取的 Git 仓库（公开仓库，或你给它开了访问权限的仓库），把仓库地址发给它。
3. **部署**：在聊天里跟小塔说「把这个文件夹部署成应用」。小塔会运行 `opentag app deploy`，把应用链接发给你。
4. **试用**：点开链接自己用。要发给朋友试，小塔会先问你要不要把应用公开。
5. **发布**：说「提交到应用市场」。小塔会运行 `opentag app submit`，你在确认页点确认；审核通过后上架，谁都能搜到、安装。
6. **以后更新**：改好代码，再交给小塔，说「更新这个应用」。审核通过后，装过的人一起换到新版。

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

## 在 Codex 里用

```sh
git clone https://github.com/first-tree-ai/xiaota-app-guide.git ~/xiaota-app-guide
```

在你项目的 `AGENTS.md` 里加上：

```markdown
## 小塔应用
做小塔应用前，先在 ~/xiaota-app-guide 运行 `git pull`，再读 ~/xiaota-app-guide/skills/skill-development/SKILL.md，按需要读同目录 references/ 里的文件。
```

这样每次任务都先更新到最新版。

## 在 ChatGPT 里用

1. 下载本仓库（GitHub 页面 Code → Download ZIP），解压。
2. 新建一个 Project，把 `skills/skill-development/` 里的 `SKILL.md` 和 `references/*.md` 上传到 Project 的文件里。
3. 在 Project 说明里写：「做小塔应用时，先读 SKILL.md，按需要读 references 里的文件。」

ChatGPT 不会自动更新：看到 `CHANGELOG.md` 有新版本时，重新下载并替换 Project 里的文件。

## 保持最新

小塔平台会变，指南跟着改。以本仓库 `main` 分支为准：Claude Code 打开自动更新，Codex 每次任务前 `git pull`，ChatGPT 定期重新上传。

---

## English

**Xiaota App Guide** is an [Agent Skill](https://agentskills.io/specification) that teaches coding agents (Claude Code, Codex, ChatGPT) to build apps for 小塔 (Xiaota): a chat part (Skill), an optional web page (Mini App) and tools (MCP), all hosted by the platform. The guide lives in `skills/skill-development/` (written mostly in Chinese; `references/mini-app.md` and `references/mcp.md` are in English).

- **No `opentag` CLI on your machine:** you write and test the app locally; your own 小塔 runs `opentag app deploy` / `opentag app submit`. Give it the folder (a local path if 小塔 runs on your computer, or a Git repository it can pull), then ask it to deploy, and later to submit to the app market.
- **Examples:** `examples/xiaota-daka` (reminders + habit check-ins) and `examples/meiri-baoji` (workouts, meals, sleep, leaderboard) are complete apps: Skill, web page, MCP and database migrations, with tests.
- **Claude Code:** `/plugin marketplace add first-tree-ai/xiaota-app-guide`, then `/plugin install xiaota-app-guide@xiaota-app-guide`. Turn on auto-update once: `/plugin` → Marketplaces → `xiaota-app-guide` → Enable auto-update.
- **Codex:** clone the repo, reference `skills/skill-development/SKILL.md` from your project's `AGENTS.md`, and run `git pull` in the clone before each task.
- **ChatGPT:** upload `SKILL.md` and `references/*.md` to a Project; re-upload when `CHANGELOG.md` shows a new version.
