# 小塔应用开发指南

给 AI 编程助手（Claude Code、Codex、ChatGPT 等）用的小塔应用开发指南。一个小塔应用可以包括聊天里用的部分（技能）、网页（小程序）和小塔用的工具（MCP），由小塔平台托管，不需要自己的服务器、Vercel 或数据库账号。

指南本身就是一个 [Agent Skill](https://agentskills.io/specification)，在 [skills/skill-development/](skills/skill-development/)：

- `SKILL.md`：一个应用由哪几部分组成、用户确认、私有和公开、审核和发布、MCP 怎么选
- `references/skill.md`：写技能文档、测试、发布、changelog
- `references/mini-app.md`：做网页、数据库、身份、上线前检查
- `references/mcp.md`：做 MCP、身份、接第三方 MCP
- `references/service.md`：聊天、网页、卡片、提醒怎样配合
- `CHANGELOG.md`：每一版改了什么

部署、试用、发布用 `opentag` 命令，在你的小塔上运行（见 `SKILL.md`「应用审核」）。

## 在 Claude Code 里用

作为插件市场添加，安装插件：

```text
/plugin marketplace add first-tree-ai/xiaota-app-guide
/plugin install xiaota-app-guide@xiaota-app-guide
```

保持最新：在 `/plugin` →「Marketplaces」里给 `xiaota-app-guide` 打开自动更新（第三方市场默认关闭），Claude Code 启动时会拉取新版。也可以手动运行 `/plugin marketplace update xiaota-app-guide`。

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

- **Claude Code:** `/plugin marketplace add first-tree-ai/xiaota-app-guide`, then `/plugin install xiaota-app-guide@xiaota-app-guide`. Turn on auto-update for this marketplace in `/plugin` → Marketplaces.
- **Codex:** clone the repo, reference `skills/skill-development/SKILL.md` from your project's `AGENTS.md`, and run `git pull` in the clone before each task.
- **ChatGPT:** upload `SKILL.md` and `references/*.md` to a Project; re-upload when `CHANGELOG.md` shows a new version.
