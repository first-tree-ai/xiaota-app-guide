# UI sweeps (Playwright, not part of the deployed app)

Needs `npm i playwright-core@1.65.2` somewhere on NODE_PATH and the Chromium build in `~/Library/Caches/ms-playwright/chromium-1255`.

- `sweep.js http://localhost:3000 <shots>`: full sweep against `npm run dev:gateway` (real Hono app + local DB, fresh user per device, `?now` / `x-daka-now` time travel: overdue, due banner, next day, missed, 补录, week/calendar, 清空重来). 390x844 / 375x667 / desktop.
- `xss.js`: user text with HTML payloads renders as text (local).
- `check.js`: invariants checked after every step (no `undefined`/`NaN`, sheets fit, sort order, tap sizes, stat tiles = sheet rows).
