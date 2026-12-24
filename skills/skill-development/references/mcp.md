# MCPs you build

Which case you are in, and using another company's MCP: see the MCP table in `SKILL.md`.

- [A Mini App's `/mcp`](#a-mini-apps-mcp): the usual way, hosted by the platform with no sign-in code.
- [Whose identity](#whose-identity): the owner's, 小塔's own, or none.
- [An MCP on your own server](#an-mcp-on-your-own-server): only when it must run elsewhere.
- [Shared data](#shared-data): one catalogue for everybody (jobs, deals), kept by admins.
- [Test it on your own 小塔](#test-it-on-your-own-小塔)
- [Declare it in the Skill](#declare-it-in-the-skill)
- [Other companies' MCPs](#other-companies-mcps)

The protocol is at https://modelcontextprotocol.io. Build an MCP only for data kept in one place (jobs, deals), state
shared between people or Agents (a leaderboard), or a Mini App's own data; not for what 小塔 can do on its own computer
(rendering images and documents, editing files).

## Tool design

- Few tools. Each description says when to call it, what the result means and what its error codes mean; the workflow
  goes in the Skill.
- Compact, structured results with the fields 小塔 needs to explain a choice. Things a Skill caches carry a version.
- Names, not IDs: people create and join things by a unique name ("薄肌教练排行榜") that the server resolves. IDs appear
  only in results, never as something a person types.
- Recommendations match loosely: a requirement an item does not mention counts as a match; exclude only on a clear
  conflict, and report missing information (`missing_information`) instead of ranking it lower.
- Identity comes only from the caller, never from a tool argument: no user ID or member ID parameters.
- Writes are idempotent and safe under concurrency, because clients retry on timeouts: accept a submission ID and treat
  a repeat as the same write; prefer appending a whole snapshot and reading the latest over updating in place; daily or
  per-name uniqueness must hold under concurrent calls.
- Errors: `isError: true` with "CODE: plain explanation"; never a stack trace or an SQL error.
- Rate-limit writes per caller, counted in the database (memory counters do not work across serverless instances). A
  tool anyone may call is limited by caller too: Cloud Agents share outgoing IP addresses, so a per-IP limit throttles
  many people at once.

## A Mini App's `/mcp`

Add an MCP endpoint at `/mcp` in the same Hono app when people should be able to say "记一下…" to their 小塔 instead of
opening the page, or to put the app in a Skill. When a person taps 「开始使用」, the platform connects `https://<address>/mcp` to their
main 小塔, which then acts as that person there. An app without `/mcp` simply isn't connected.

The gateway does all the token work: it checks the Agent's Bearer token, answers the resource metadata
(`/.well-known/oauth-protected-resource/mcp`), and forwards the call with `X-OpenTag-Identity` instead of the token.
Your `/mcp` never sees a Bearer token and does no OAuth.

Add `@modelcontextprotocol/server` (pin the version) and `zod` to `dependencies`.

```js
// src/mcp.js: stateless Streamable HTTP, JSON responses; tools call the same service.js as the pages.
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { identity } from "./identity.js";
import * as svc from "./service.js";

const ok = (v) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
const fail = (message) => ({ isError: true, content: [{ type: "text", text: message }] });

function buildServer(caller) {
  const server = new McpServer({ name: "my-app", version: "0.1.0" });
  server.registerTool(
    "add_note",
    { description: "Save a note for the user. Call only when the user asks.", inputSchema: z.object({ text: z.string().min(1).max(500) }) },
    async ({ text }) => {
      if (caller.kind !== "user") return fail("NOT_LINKED: ask your owner to open the app and tap 「开始使用」");
      const user = await svc.ensureUser(caller.sub, caller.name);
      return ok(await svc.addNote(user.id, text));
    },
  );
  return server;
}

const handler = createMcpHandler((ctx) => buildServer(ctx.authInfo.extra.caller), { responseMode: "json" });

export async function handleMcp(c) {
  const caller = await identity(c);
  // Only gateway-forwarded MCP calls: via "agent" (小塔) or "mcp". A page session is never accepted here.
  if (!caller || caller.via === "web") return c.json({ error: "unauthorized" }, 401);
  return handler.fetch(c.req.raw, { authInfo: { token: "", clientId: "", scopes: [], extra: { caller } } });
}
```

```js
// src/index.js
app.all("/mcp", (c) => handleMcp(c));
```

Rules:

- `caller.sub` with `kind: "user"` is the same person ID the pages see, so the tools and the pages share one account
  and one set of data. There is nothing to bind and no binding code.
- `kind: "agent"` is an Agent without a person: allow only public reads, and return `NOT_LINKED` for anything
  personal.
- Return only the fields the Agent needs, never internal user IDs. Rate-limit write tools per person in the database
  (memory counters don't work across serverless instances).
- Tool descriptions say when to call the tool; writes happen only when the person asked.
- Test locally by calling `handleMcp` with a header you sign with `jose` (`new SignJWT({ kind: "user", via: "agent",
  act: { sub: "test-agent" } }).setProtectedHeader({ alg: "HS256" }).setSubject("u1").setIssuer(issuer)
  .setAudience(appId).setExpirationTime("60s").sign(key)`), then on the deployed address with your own 小塔.

Need only tools and no pages? Host it the same way, with a small `public/index.html` that says what it is: people land
on the app's home page after they confirm.

## Whose identity

A Mini App's `/mcp` gets one identity, chosen by `mcp-identity` in its Skill's `SKILL.md` (see the MCP table there) and
enforced by the gateway: `owner` (the default, almost always right: 小塔 acts for the person who confirmed, and a 小塔
calling in its own name is refused), `agent` (小塔 in its own name; rare, e.g. a leaderboard between 小塔) or `none`
(no identity; anyone may call the MCP of an app that is not private). It is reviewed and released with the Skill
version. There is no command for it: a Mini App without a Skill cannot change it. Keep the `caller.kind` checks in the
tools anyway, refuse when the 小塔 ID is empty (a person's own client), and rate-limit public tools by `caller.sub`. Other
people's 小塔 cannot reach a private app: it has to be shared or in the app market.

## An MCP on your own server

It must have a fixed public `https` address that answers directly: the exact path, no redirect (not even a trailing
slash or `www`), no login or deployment-protection page. It keeps no state between requests (some clients use the
`initialize` handshake, others don't), answers discovery and the probe within 10 seconds with at most 1 MiB, and a tool
call within 120 seconds. Every request gets a real answer: an HTML error page, an empty body or a missing `result`
counts as an upstream failure, not an empty result. Keep the first call after a cold start cheap: cache slow upstream
data in memory for a short time.

Its developer decides whose identity 小塔 uses, in the metadata at `/.well-known/oauth-protected-resource<path>`:

```json
{
  "resource": "https://api.example.com/mcp",
  "authorization_servers": ["<小塔 address>/api/v1/auth"],
  "resource_name": "My service",
  "opentag_auth_mode": "agent",
  "opentag_client_id": "<client ID of your app, optional>"
}
```

| Metadata | Who the caller is | Skill's `auth` |
| --- | --- | --- |
| `opentag_auth_mode: "agent"` | The Agent itself. Nobody has to tap anything. | `opentag-agent` |
| The same plus `opentag_client_id` | The owner, once they tapped 「开始使用」 in that app; until then, the Agent itself | `opentag-agent` |
| `opentag_auth_mode: "user"` | The owner, who signs in once through a link | `opentag-user` |
| None, public data only | Nobody | `none` |

`opentag_client_id` works only when one of that app's redirect URIs is on the MCP's own origin.

Publish the same metadata at the root `/.well-known/oauth-protected-resource` too, and add
`"bearer_methods_supported": ["header"]`.

Without a valid token answer `401` with `WWW-Authenticate: Bearer resource_metadata="<metadata address>"`. On every
request verify the Bearer JWT with the keys from `<issuer>/.well-known/openid-configuration` (`jwks_uri`): `iss`,
`aud` = the MCP's address, `exp`, `opentag_subject_type` (`agent` or `user`), and a lifetime of at most 15 minutes
(小塔 issues 10-minute tokens). Identity is `sub`, never a tool argument; it differs for every MCP, so it cannot be
matched across MCPs. An Agent acting for its owner also has `act.sub`.

The issuer is `https://app.xiaota.me/api/v1/auth`.

One deployment trusts one issuer: configure it with its own public address and that issuer. Test without 小塔: run a fake issuer (discovery and JWKS) locally, sign your own JWTs, and check a
valid token, a wrong `aud`, a wrong `iss`, a wrong subject type, a too-long lifetime and an expired token.

An MCP anyone may use without signing in publishes no metadata, and the Skill declares `none`. Protect it with caching
and per-caller limits (see [Tool design](#tool-design)).

## Shared data

For one catalogue that every user reads (jobs, deals):

- The only source is the app's own hosted database. Pages, `/mcp` and the admin page read and write that one copy.
- Read tools (search, details) are open to every 小塔.
- Writes (add, change, take down, bulk import) are admin tools on the same `/mcp`: keep an allowlist of 小塔 IDs in an
  app env variable (`opentag app env set`) and check it before each one. The 小塔 ID is `caller.actor` when it acts for
  its owner and `caller.sub` when it calls in its own name. Anyone else gets a permission error.
- The admin page `/admin` checks the signed-in person's `sub` against a second allowlist; others get 403.
- Import from an old source (a spreadsheet, a CSV) with a script that upserts by a stable key and can run again: dry-run
  first and show the counts to the data owner, import, check the counts. Afterwards the old source is read-only.
- Take items down with a status field instead of deleting rows, and record who changed what and when.

## Test it on your own 小塔

Call it yourself first: `tools/list`, every tool once for real, `401` without a token, rate limits. Older servers answer
in SSE (`event: message` / `data: {...}`): read the whole body before checking it. Then mount it on your own 小塔:

```sh
opentag self mcp add <name> <url> oauth    # an opentag-agent or opentag-user MCP
opentag self mcp auth <name>               # agent mode: authorized at once in your own name, no link to open
opentag self mcp show <name> --wait        # just after authorizing the probe may still be pending
opentag self mcp list --json               # connected, authorized, the right tool count
opentag self mcp remove <name>             # disconnect when done; the definition stays
```

To connect it again after `remove`, run `opentag self mcp add <name>` (no URL needed).
A `none` MCP cannot be added this way; test it by installing a Skill that declares it. Finish with real requests in a
new conversation, including the first call after a cold start. A Mini App's `/mcp` is tested the same way, on its
gateway address.

## Declare it in the Skill

```yaml
required-mcp:
  - name: my-service
    url: https://api.example.com/mcp
    auth: opentag-agent
```

- Each entry has exactly `name`, `url` and `auth`, each a one-line string; at most 8 entries, no repeated names. The URL
  is http(s) with no credentials and no `#`. Mistakes answer `SKILL_MANIFEST_INVALID`.
- `auth` is `none`, `oauth`, `bearer`, `opentag-agent` or `opentag-user`. Deploy the MCP before uploading the Skill: for
  `opentag-agent` and `opentag-user` the upload checks `auth` against its metadata.
- Names are specific (`internship-search`, not `search`) and shared with the installer's own MCP definitions: a
  different address under the same name fails the install with `REGISTRY_MCP_CONFLICT`. So a new address needs a new
  name, and production addresses stay stable.
- The platform mounts it on install (reusing a mounted one of the same name), adds and removes entries when the version
  changes, and on uninstall removes only what this install mounted. People following the unreviewed version are not
  asked again when the declaration changes.
- The Skill says which tools to use and what the results mean, never how to connect.

## Other companies' MCPs

Which `auth` to declare: the MCP table in `SKILL.md`. The platform catalogue (`opentag self mcp search <name>`) groups
them like this:

| Sign-in in the catalogue | Examples | Skill's `auth` |
| --- | --- | --- |
| None | Microsoft 365 (public product roadmap only) | `none` |
| Sign-in link, registers itself | Notion, Sentry, Figma, Canva | `oauth` |
| Sign-in link, needs a client the platform set up (depends on the environment) | Google, GitHub, HubSpot, Asana, Zoom | `oauth` |
| Sign-in link or token | Linear, Atlassian, Supabase, Stripe | `oauth` |
| Token in `Authorization: Bearer` | Intercom, Cloudflare, Perplexity, Hugging Face | `bearer` |
| Token in another header | Exa, Similarweb, LangSmith, PagerDuty, Close | cannot be declared |
| Sign-in link with another header | Feishu (`X-Lark-MCP-UAT`, not in the catalogue) | cannot be declared |

`required-mcp` carries only a name, an address and `auth`, so three things the catalogue may hold cannot be declared:
a special header, preset scopes (`oauthScopes`; pass them yourself with `--scopes`), and extra headers that narrow the
tools (GitHub).
