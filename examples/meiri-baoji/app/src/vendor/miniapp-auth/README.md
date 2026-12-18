# miniapp-auth 0.3.0（共用登录模块的副本）

两个示例里的 `src/vendor/miniapp-auth/` 完全相同：小塔应用共用的登录和 `/mcp` 鉴权模块。平台托管时走网关模式（`gateway.js`：只认网关签名的 `X-OpenTag-Identity` 头）；`login.js` 和 `index.js` 里的「用 openTag 登录」是不在网关后面时的旧模式，托管应用用不到。自己的应用可以直接复制这个目录。
