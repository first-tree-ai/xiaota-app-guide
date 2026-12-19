# AGENTS.md

本仓库是「小塔应用开发指南」，只有一份内容：[skills/skill-development/](skills/skill-development/)。

做小塔应用（聊天里用的部分、网页、小塔用的工具）之前：

1. 先读 [skills/skill-development/SKILL.md](skills/skill-development/SKILL.md)。
2. 再按需要读 `references/`：
   - [references/skill.md](skills/skill-development/references/skill.md)：写技能文档、测试、发布、changelog、常见错误
   - [references/mini-app.md](skills/skill-development/references/mini-app.md)：做网页、平台托管、上线前检查
   - [references/mcp.md](skills/skill-development/references/mcp.md)：做 MCP、身份、在技能里声明、接第三方 MCP
   - [references/service.md](skills/skill-development/references/service.md)：聊天、网页、卡片、提醒怎样配合
   - [references/other-agents.md](skills/skill-development/references/other-agents.md)：用 Codex、DeepSeek 等其他 Agent 做，代码同步到 GitHub，交给小塔部署和提交

`opentag` 命令只有小塔能运行，你这里没有，也不要装。写好、测好以后把代码推到 GitHub（或用别的办法交给主人），由主人的小塔部署和提交。

想看完整的应用怎么写，看 [examples/](examples/)：[小塔打卡](examples/xiaota-daka/)（简单）和[每日薄肌](examples/meiri-baoji/)（较大），都是技能 + 网页 + MCP + 数据库。

如果你是在别的项目里通过克隆本仓库来用它：每次开始任务前先在本仓库目录里运行 `git pull`，保证读的是最新版。
