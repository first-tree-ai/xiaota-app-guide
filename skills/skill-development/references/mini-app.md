# Mini App (小程序) development

With people, this is just the app (应用) or its web page (网页); never say 小程序, Mini App or MCP to them.

You build the app in your workspace, then the platform hosts it: `opentag db` creates the database, `opentag app`
creates the app, deploys your directory and gives it an address. In front of every app is the platform's **apps
gateway**: it signs people in with their 小塔 account, asks each person once to tap 「开始使用」, and tells your app who
is calling. Your app has no sign-in code, no OAuth client, no passwords and no binding codes. You never hold a Vercel
or Turso credential, and you never put a secret in code, a file you upload, or a message.

## Stack

| Part | Use |
| --- | --- |
| Pages | Plain HTML + JS (ES modules) + CSS in `public/`. No framework, no bundler, no TypeScript build. |
| Server | Hono, `src/index.js` with `export default app`. The platform deploys it as a Node function. |
| Data | `@libsql/client`: a local file `local.db` while developing, the hosted database online. Same code. One database per app. |
| Who is calling | The gateway's signed `X-OpenTag-Identity` header, checked with `jose` ([Who is calling](#who-is-calling)). |
| For 小塔 (optional) | An MCP endpoint `/mcp` in the same Hono app, so the user's 小塔 can use the app for them ([mcp.md](mcp.md)). |
| Secrets | `opentag app env set` (stored only on the host). The database URL and token are set for you by `opentag app db bind`. |

Rules the platform enforces on deploy: `package.json` at the top of `app/`; no `api/` directory (it would route `/api/*` around
Hono; put handlers in `src/`); `vercel.json` keeps only `headers`, `cleanUrls`, `trailingSlash`, `images`, local
`rewrites`/`redirects`, `functions.maxDuration` (≤ 60 s) and build commands, and the framework is always Hono
(`crons`, `regions`, `routes`, `env` and the like are removed). `node_modules`, `.env` files, `*.db` files and symbolic
links are never uploaded. `/` is redirected to `public/index.html` for you unless your app routes `/`. Env names
starting with `TURSO_`, `VERCEL_`, `OPENTAG_` or `NOW_` are reserved; the platform writes `OPENTAG_APP_ID`,
`OPENTAG_APP_URL` and `OPENTAG_IDENTITY_KEY` before each deploy.

## Layout

Use one name everywhere: the app (`opentag app create`), its database, its MCP name and its Skill name, in lowercase
words joined by `-` (`luckin-order`). The subdomain defaults to the app name (`--slug` to change it).

```text
my-app/
├── skill/SKILL.md          # required-mini-app: my-app (see SKILL.md)
└── app/
    ├── package.json        # "type": "module"; dependencies hono, @libsql/client, jose; dev: @hono/node-server
    ├── .env.example        # names only; real values never go in files
    ├── migrations/         # 0001_init.sql, 0002_add_streak.sql: run by the platform at deploy, add only
    ├── public/             # index.html, app.js, style.css (served by the CDN)
    ├── src/
    │   ├── index.js        # Hono app: page API routes (+ /mcp); export default app
    │   ├── identity.js     # reads X-OpenTag-Identity (below)
    │   ├── db.js           # the client below
    │   └── service.js      # business rules, keyed by user ID; page routes and MCP tools only call these
    └── scripts/
        ├── dev.js          # local server with static files
        └── migrate-local.js # applies migrations/*.sql to local.db once each, for local development only
```

Two complete apps follow this layout: [xiaota-daka](https://github.com/first-tree-ai/xiaota-app-guide/tree/main/examples/xiaota-daka) (reminders and habit check-ins, small) and
[meiri-baoji](https://github.com/first-tree-ai/xiaota-app-guide/tree/main/examples/meiri-baoji) (workouts, meals, sleep and a leaderboard, larger, four migrations).

`package.json`:

```json
{
  "name": "my-app",
  "private": true,
  "type": "module",
  "engines": { "node": "24.x" },
  "scripts": {
    "dev": "node --env-file-if-exists=.env scripts/dev.js",
    "migrate": "node scripts/migrate-local.js"
  },
  "dependencies": { "@libsql/client": "^0.18.0", "hono": "^4.13.0", "jose": "^6.3.0" },
  "devDependencies": { "@hono/node-server": "^2.1.0" }
}
```

`src/db.js`:

```js
import { createClient } from "@libsql/client";

let client;
export function db() {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL || "file:local.db";
    if (process.env.VERCEL && url.startsWith("file:")) throw new Error("No database is bound to this app");
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  }
  return client;
}
// Always pass values as ? arguments; never build SQL from user input.
export const all = async (sql, args = []) => (await db().execute({ sql, args })).rows;
export const run = (sql, args = []) => db().execute({ sql, args });
```

Several writes that must succeed together go in one `db().batch([...], "write")`. A check-and-change is one
conditional `UPDATE … WHERE … RETURNING`, not a `SELECT` then an `UPDATE`. Never create tables on a request path.
Table names are fixed in code, never built from input. Store times as millisecond integers (`Date.now()`) and IDs as
`crypto.randomUUID()` or integers. The hosted database refuses `ATTACH`, `DETACH`, `VACUUM INTO` and `load_extension`.

**Schema changes are SQL files in `app/migrations/`**, named `0001_init.sql`, `0002_add_streak.sql` (four digits, an
underscore, lowercase words). Every `opentag app deploy` runs the new ones on
the database bound without a prefix, before the build, each file once and as one transaction; you never run them on
the hosted database yourself. The released version and the new draft share that database, so a migration may only
**add**: `CREATE TABLE`, `CREATE INDEX`, `CREATE VIEW`, `ALTER TABLE … ADD COLUMN`, `INSERT`, and an `UPDATE` that
fills only a column the same files add, written `UPDATE t SET c = … WHERE c IS NULL`. Dropping, renaming or retyping
anything, `DELETE`, other `UPDATE`s, triggers and `PRAGMA` are refused before anything runs, with a hint: to rename a
column, add the new one, fill it, switch the code to it and leave the old one. A file that already ran never changes;
put the next change in a new file. Keep the code that is live now working on the new schema. `scripts/migrate-local.js`
applies the same files to `local.db` (record applied names in a `_migrations` table).

`src/index.js` serves only the API; `public/` is served by the host. `scripts/dev.js` serves both locally:

```js
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import api from "../src/index.js";

const app = new Hono();
app.route("/", api);
app.use("/*", serveStatic({ root: "./public" }));
serve({ fetch: app.fetch, port: 3000 });
```

## Who is calling

The gateway removes any `X-OpenTag-*` header a client sends and, when it knows the caller, adds `X-OpenTag-Identity`:
an HS256 JWT signed with `OPENTAG_IDENTITY_KEY` (base64url), `iss` = the origin of `OPENTAG_APP_URL`, `aud` =
`OPENTAG_APP_ID`, valid 60 seconds. No header means an anonymous caller.

| Claims | Caller |
| --- | --- |
| `kind: "user"`, `via: "web"` | A person signed in on the pages. `sub` = their ID in this app (stable; other apps see a different ID). |
| `kind: "user"`, `via: "agent"`, `act.sub` | Their 小塔 acting for them at `/mcp`. Same `sub` as on the pages. |
| `kind: "user"`, `via: "mcp"` | Their own token at `/mcp`. |
| `kind: "agent"`, `via: "agent"` | An Agent in its own name (no person, no `act`). |
| `name`, `picture` | Their nickname and avatar, when present. |

`src/identity.js`:

```js
import { jwtVerify } from "jose";

const env = process.env;
const key = env.OPENTAG_IDENTITY_KEY ? Buffer.from(env.OPENTAG_IDENTITY_KEY, "base64url") : null;
const issuer = env.OPENTAG_APP_URL ? new URL(env.OPENTAG_APP_URL).origin : null;

// → { kind, sub, via, actor, name } or null (anonymous, or not behind the gateway, e.g. local dev).
export async function identity(c) {
  const token = c.req.header("x-opentag-identity");
  if (!token || !key || !issuer) return null;
  try {
    const { payload: p } = await jwtVerify(token, key, { algorithms: ["HS256"], issuer, audience: env.OPENTAG_APP_ID });
    return { kind: p.kind, sub: p.sub, via: p.via, actor: p.act?.sub ?? null, name: p.name ?? null };
  } catch {
    return null;
  }
}
// Page API: only via "web" is a signed-in person.
export async function webUser(c) {
  const id = await identity(c);
  return id && id.kind === "user" && id.via === "web" ? id : null;
}
```

Keep your own `users` table keyed by `sub` (create the row the first time a `sub` shows up, take the nickname from
`name`), and pass only that user ID into `service.js`. Pages call `GET /api/me` first. Sign-out is a link to
`/_opentag/logout`; the gateway owns `/_opentag/*` and `/.well-known/oauth-protected-resource/mcp`.

## Silent events

Use a silent event to tell the **user's main 小塔** that something changed outside chat. For example, someone
finishes a task on the page and later asks “今天还剩什么？” Their next eligible private conversation can carry
the change. An event never wakes 小塔, sends a message or schedules a [reminder](service.md#让提醒有机会取消自己).
The receiving 小塔 gets the Skill name, event type, event ID and data. It needs no webhook handler.
You can [describe how to use the data](skill.md#技能里放什么) in the Skill body.

### Send after a successful write

From the folder containing `app/` and `skill/`, run `opentag app events-sdk > app/src/opentag.mjs`.
Call `notify` on the backend. Choose a descriptive event name in code. No subscription, event list or extra
setup in the Skill is needed.

**`userId` is the affected person's verified `sub` for this app.** For a page action use
`const user = await webUser(c)` from [Who is calling](#who-is-calling). For an MCP call on a person's behalf,
use the verified caller with `kind === "user"`. For a background job, look up the verified subject saved for
the record's owner. If it is missing, skip the event. Never fall back to your database's user ID, an Agent ID
(`act.sub`), a subject from another app or a recipient supplied by the browser.

```js
// app/src/completion.js
import { notify } from "./opentag.mjs";

export async function notifyCompletion(user, completion) {
  if (user?.kind !== "user" || !user.sub || completion.ownerSub !== user.sub) return;
  return notify({
    userId: user.sub,
    event: "todo.completed",
    eventId: `todo.completed:${completion.id}`,
    data: { todoId: completion.todoId },
  });
}
```

Pass the signed-in user and the saved completion record to `notifyCompletion` after committing the change.
Handle errors separately so a failed notification cannot undo the completed task.

- `event` starts with a lowercase letter. Use lowercase letters, digits, underscores or hyphens in dot-separated
  parts, up to 64 characters total. The SDK sends it as `type`.
- `eventId` identifies one change. Reuse it on retries, including after a timeout. Completing a reopened task
  creates a new completion ID. Start with a letter or digit and use only letters, digits, dots, colons,
  underscores and hyphens, up to 128 characters.
- `data` is a flat JSON object up to 2 KiB with string, number, boolean or null values. Prefer a record ID.
  Leave out task text, credentials and instructions.

### Test and troubleshoot

[Deploy the app and Skill together](#steps). The user must authorize the app and enable the matching version
on their main 小塔. For a draft, have the tester install it from the link the deploy printed. An existing
Skill linked to the publisher's own Mini App through its gateway `required-mcp` can use that link.

| Result | What to do |
| --- | --- |
| Missing credentials or 401 | Check that this deployment received `OPENTAG_APP_EVENTS_URL` and `OPENTAG_APP_EVENTS_TOKEN`. Redeploy older builds that lack them. Keep both on the backend. Never print or copy the token. |
| 400 | Check the event name, ID and data above. Use `event` with the SDK and `type` in raw HTTP. |
| 403 | Check that `userId` is this app's verified user `sub`. Reopen the app signed in to refresh an older grant. Check consent and the enabled Skill on that user's main 小塔. A released installation cannot receive events from a different draft. |
| 429 | Back off and retry with the same ID. |
| 202 | Queued or already accepted. Pending events expire after seven days. The user can revoke access before delivery. |

Send the same change twice. Expect two acknowledgments, no immediate message and one event in the user's
next eligible private conversation. Check that a different user's chat and group chats see nothing.

## Pages and API

- `secureHeaders()`, `csrf()` for every non-GET request, and `bodyLimit`. No CORS: pages and API share one origin, so
  other sites cannot call your write endpoints. Accept only `content-type: application/json` bodies (this blocks
  `text/plain` form posts from other sites).
- In `onError`, return `err.getResponse()` for an `HTTPException` first, or a CSRF 403 turns into a 500.
- Check every input's type, length and range on the server; answer errors as `{ error: "CODE", message: "…" }`, never a
  stack trace or SQL.
- Write endpoints are rate-limited per person, counted in the database.
- Data sent to the page carries no internal IDs (`mine: true` instead of a user ID).
- Render user content with `textContent` / `createElement`, never `innerHTML`. Call the API with same-origin relative
  paths (`fetch("/api/…")`). A third-party library, if you really need one, is a single small module from a CDN with
  its version pinned.

If you use Hono's `csrf()`, accept both the gateway address and the origin the app sees:
`csrf({ origin: (o, c) => o === issuer || o === new URL(c.req.url).origin })`. Local development has no gateway: give
`identity()` a fixed test user when `OPENTAG_IDENTITY_KEY` is unset, or sign test headers with `jose` yourself.

## Who can open it

- **The link you send is the `Link` (or `Test link`) that `opentag app deploy` prints**: the app's page (`…/s/<app>`),
  with its icon, its introduction and the way into the web page. If you no longer have it, `opentag app show <app>`
  prints it again.
- The web page's own address, `https://<slug>.apps.xiaota.me`, is for your checks, even when `opentag app create` or
  `opentag app visibility` prints it as the link to send. Never use the `*.vercel.app` origin, not even to check: it
  bypasses the gateway (no identity, `/mcp` refused) and does not load in mainland China.
- New apps are **private**: only your owner (and their own Agents) can use them, with nothing to tap. Once your owner
  agrees (see [SKILL.md](../SKILL.md#私有和公开)), `opentag app visibility <app> shared` lets in anyone with the link,
  after signing in and tapping 「开始使用」 once (at most 100 people while the app is unreviewed). Anyone else who opens
  a private app only sees that it is private.
- **Signing in.** Opened inside WeChat, the app signs the person in automatically through the 小塔 服务号 (first-time
  visitors allow once on WeChat's page). In other browsers the gateway shows the 小塔 sign-in page. There are no
  one-time sign-in links or codes; never tell anyone to ask 小塔 for one. If someone can't sign in outside WeChat, tell
  them to open the link in WeChat.
- **「开始使用」.** The first time a person opens someone else's app they see one page: its icon, name and developer,
  what it learns about them (nickname, avatar and user ID), and 「开始使用」 or 「拒绝」. 「开始使用」 also lets their own
  小塔 use the app as them, and installs the app's Skill: the released version, or the newest test version while
  the app is not in the app market. The developer is never asked about their own app.
- **No anonymous access yet.** For a shared app every request needs a signed-in person: page loads go to sign-in,
  anything else gets `401`. Webhooks, scheduled calls, iPhone Shortcuts and guest share links can't reach the app,
  and `vercel.json` `crons` are removed. Design without them for now, and tell the user if their idea depends on one.

## Steps

1. **Develop locally.** `npm install`, `npm run migrate`, `npm run dev`, and test with `curl` (or the browser tool)
   against `http://localhost:3000`. Without `TURSO_*` the app uses `local.db`. Pages work on a phone screen first
   (single column, big buttons, `viewport` meta) and inside WeChat's browser.
2. **Create the database** (one per app): `opentag db create <app-name>`.
3. **Create the app**: `opentag app create <name> [--slug <subdomain>]`. It shows the web page's address right
   away; that one is for your checks, and the link to send comes from the deploy in step 5.
4. **Bind the database**: `opentag app db bind <app> <db>` (no prefix: migrations run on this one). Other secrets:
   `opentag app env set <app> KEY --value-stdin`.
5. **Deploy app and Skill together**: `opentag app deploy <app> <folder>` (the folder holding `skill/` and `app/`). It
   checks `migrations/`, deploys `app/` (running the new migrations), waits for the build, uploads `skill/` and prints the
   one link to send the owner. A failed build prints the end of its log: fix and run it again. Env changes and new
   bindings take effect on the next deploy. For a quick look at the data:
   `opentag db exec <db> --sql "select name from sqlite_master where type='table'"`.
6. **Check it** at the web page's address (`opentag app show <app>` shows it), then send the user the link the deploy
   printed, in the same reply ([SKILL.md](../SKILL.md#一个应用是一套)). Calls without a
   sign-in get the gateway's sign-in, so check pages with the browser tool. When it answers with an error, run
   `opentag app logs <app> --wait 30s` in the background and call the app meanwhile: logs are live only.
7. **Share it** if others should use it: ask your owner, then `opentag app visibility <app> shared`, and send
   the same link the deploy printed.

Later changes: edit, test locally, raise `version` in `skill/SKILL.md`, deploy again and let the owner try it, then
submit (`opentag app submit <app> --changelog "…"`, see [SKILL.md](../SKILL.md#应用审核)). Once the app is in the app
market, `app deploy` makes the test version; people on the released version get a change when it is approved.

Never start the local server or tests with `TURSO_*` set in your shell: the local app would write to the hosted
database.

## The Skill that goes with it

An app 小塔 should use comes with a Skill in `skill/` whose `required-mini-app` names the app (see [SKILL.md](../SKILL.md)). It
says, in this order:

1. When to use the app (in `description`).
2. How people open it: the app's page (`…/s/<app>`, the `Link` that `opentag app show <app>` prints; never the test
   link, which ends in `/test`), which 小塔 sends in chat. The web page's own address is only for a link straight to one
   view inside it (`https://<slug>.apps.xiaota.me/#week`).
3. How 小塔 uses it: what people say → which tool; what each error code means (`NOT_LINKED`: send your owner the app's
   page to open and tap 「开始使用」; `RATE_LIMITED`: try again later).

Technical details are for 小塔 only; people hear results.

## Before you send the link

- [ ] Opening the web page's address signed out leads to sign-in; after 「开始使用」 the app opens and its `/mcp` is on the owner's 小塔.
- [ ] `/mcp` without a token answers `401` (the gateway); a forged `X-OpenTag-Identity` header counts as anonymous.
- [ ] Ordinary writes at the gateway address pass CSRF; signed out, writes answer 401; nobody can change another
      person's data.
- [ ] Empty and over-long input answers 400; a cross-site form post (foreign `Origin`, `text/plain`) answers 403.
- [ ] Your own 小塔 sees the tools (`opentag self mcp list --json`) and reads the same data as the pages.
- [ ] Sign-out goes to `/_opentag/logout`.
- [ ] Opened on a phone, ideally inside WeChat, and tapped through.
- [ ] No secret in code or files; `.env`, `*.db` and `node_modules` are in `.gitignore`.

## Known pitfalls

| What you see | Why, and what to do |
| --- | --- |
| `/` answers 404, `/index.html` works | Your Hono app routes something but not `/`: add `app.get("/", (c) => c.redirect("/index.html"))` |
| `serveStatic` does nothing online | Static files are served from `public/`; `serveStatic` is for local development only |
| The entry file is picked wrongly | Keep one Hono entry (`src/index.js`); no other `src/app.js` |
| A CSRF refusal answers 500 | `onError` does not pass `HTTPException` through |
| Calls to a mainland China service (瑞幸, 麦当劳) time out | That service blocks the region's outgoing addresses. `hnd1` (the default) works for both today; choose the region at `opentag app create --region` and try each region once |
| Local data shows up online | The dev server started with `TURSO_*` in the shell |
| The MCP answer cannot be parsed | An SSE answer: read the `data:` lines |
| Tests hit `RATE_LIMITED` after a few runs | The limit works: use a different test caller each run |
| The same person has different IDs in two apps | Normal: every app sees its own `sub`; never match people across apps |
| Someone who uses 小塔 only in WeChat cannot sign in | Ask them to open the link inside WeChat |

## Limits and housekeeping

- Per account: 20 apps, 20 databases; 5 deploys per 5 minutes and 50 per day; 25 MiB per upload (1000 files);
  100 MB per database; a monthly write allowance across your databases (past it, writes stop until the 1st of next
  month; reads keep working).
- `opentag app delete` takes the whole app offline, with the Skills that carry it; it and `opentag db delete` wait for
  your owner's confirmation and can be undone for 7 days (`opentag app restore <app>`). Your
  owner can also see and delete apps and databases on the 小塔 Web App.
- `opentag app list`, `opentag db list` and `opentag db usage <db>` show what exists and how much it is used.
- Taking an app down: export what you need first, then `opentag app delete <app>` and, if unused, `opentag db delete
  <db>`.
  `opentag db exec` runs statements in order, stops at the first failure and returns at most 1000 rows.
- Do not host anything that imitates another site, collects passwords for other services, or that the user could not
  show publicly; the platform takes such apps down. A suspended app or blocked database says so (with the reason) in
  `opentag app show` / `opentag db show`; only the platform can lift it.
