# Magicbooklet MCP server — build plan

Note, 2026-11-26: the OAuth server is now the app's own, not Supabase Auth's
(`docs/archive/agent-token-broker-plan-2026-11-26.md`). What this plan says of Supabase's OAuth
server, the `client_id` claim the routes required and Supabase's grants API behind Connected apps
is how phases 0 to 4 were built, not how the server signs agents in today.

Status, 2026-11-10: phases 0 to 4 are shipped and live. Phase 1 is PR #747, phase 2 PR #749 and
phase 3 PR #748; their last release reached production on 2026-11-09 at 20:24 UTC, the tools, the
setup page and Connected apps were checked there the same hour (runbook, "Production switch-on
checks"), and the registry entry `com.magicbooklet/mcp` 1.1.0 was published at 20:28 UTC. Phase 4
(an agent posts media made elsewhere, and text posts with prompts, guides or skills attached,
free or at a price the person set; the owner asked for each on 2026-11-10) is PR #751: server
1.2.0, twelve tools, released on 2026-11-10 at about 16:10 UTC, checked on production the same
hour with a private post from an upload and a private text post with a guide card, and
published to the registry as 1.2.0 at 16:57 UTC. The plan
stays in `plans/` for what is still open: whether to revoke the grants approved before phase 4
so each creator sees the new consent line (the owner's decision),
ChatGPT's client (after the owner creates its connector), a first run and a first new post made
through an agent (the owner's to start; that post is then reviewed in the moderation queue), the
owner's two submissions (the Anthropic directory exception and the ChatGPT directory; runbook,
"Distribution"), one real Codex sign-in, retention for `agent_tool_calls`, and `run_template`
after a usage check.

Update, 2026-11-26: several of those have closed.
- The registry entry is at 1.2.1 (published 2026-11-24), with the plugin repository as its
  `repository`.
- The only grant approved before phase 4 is the owner's own, so nothing needs revoking.
- ChatGPT's client is registered, and the owner's own ChatGPT plugin is connected and checked.
  The setup page keeps ChatGPT as coming soon until another account is known to get the same
  callback id (runbook, "Registered clients").
- Agents have made runs and public posts: a batch on 2026-11-15 hit the old cap of ten a day.

Update, 2026-11-27: the move to the app's own authorization server signed the owner's ChatGPT
plugin out, and Reconnect kept the old endpoints, so the plugin was deleted, added again and
checked with `list_models`. Its callback id did not change, so the id does not depend on the
authorization server. Whether another account gets the same id is still not known (runbook,
"Registered clients").

Update, 2026-12-10: it does. The id is a hash of the site's origin alone (the first 9 bytes of
the SHAKE-256 of `https://magicbooklet.com`, base64url), recomputed to the registered
`R0qoU77QhExz`, so every ChatGPT account sends the registered redirect. ChatGPT's client id is
in `MCP_CLIENT_IDS` and the setup page shows its steps. A second account's sign-in has not
been watched yet (runbook, "Registered clients").

Still open:
- before the setup page can offer ChatGPT, one of three (runbook, "Registered clients"): a
  second ChatGPT account showing the same callback id, which is the one to try first; a listing
  in ChatGPT's directory; or RFC 9207 support on the app's authorization server, untested here;
- the two directory submissions, held by the owner since 2026-11-11;
- one real Codex sign-in;
- retention for `agent_tool_calls`;
- `run_template`, after a usage check.

Decided on 2026-11-09 after the competitor analysis in
[`../research/agent-mcp-competitor-analysis-2026-11-09.md`](../research/agent-mcp-competitor-analysis-2026-11-09.md).
Phase 0 ran the same day and came back GO: every check and its result is in
[`../research/mcp-oauth-spike-2026-11-09.md`](../research/mcp-oauth-spike-2026-11-09.md).

## What we build

A remote MCP server at `https://magicbooklet.com/api/mcp` that lets an agent (Claude.ai,
Claude Desktop, Claude Code, ChatGPT, Codex, Cursor) do the product's two jobs as a signed-in
Magicbooklet creator:

1. **Create media** — pick a model, get a free quote, start a run with the creator's own
   credits, wait for the result.
2. **Publish** — turn a finished creation into a post on the creator's profile and the showcase,
   with the recipe and remix rules the app applies. Since phase 4 the post can also be made of
   media the person made elsewhere, staged by the agent, or of text alone, both published through
   the composer's own path, and may carry a resource (prompts, guides, links) that is free or
   sold at a price the person set.

Authorization is OAuth 2.1 through Supabase Auth's OAuth server, so the agent holds an ordinary
Supabase user token: every existing service, RLS policy and rate limit applies unchanged. No
mobile change; nothing ships over the air.

## Decisions

The four questions the research left open, answered as the owner asked ("decide the open
questions and plan the build", 2026-11-09). Each is a recommendation the owner can overturn.

| # | Question | Decision | Why |
|---|---|---|---|
| 1 | Credit confirmation | **Quote, then create.** `create_media` requires `expected_cost_credits`; the start service already refuses to charge above the price shown (`unified-generation-start-service.ts`, "never charged more than that"), so a drifted price comes back as `COST_CHANGED` with the fresh quote and the agent confirms again. `create_media` also carries `destructiveHint: true`, but the spike found that Claude Code's permission prompts ignore tool annotations, so the required `expected_cost_credits` is the guard and the hint is only a label. `quote_generation` is free and returns `affordable`. | Krea's `preflight` and fal's "each submit bills" pattern, with no server state of our own. |
| 2 | Publish default | **Live by default**, `visibility` of `public` or `private` (the publish service's own values). Guards: the existing publish limit (20 per 10 min), a new agent cap of 10 public posts per account per day (60 since 2026-11-15, the owner's word), the moderation queue as for any post, and an audit row per agent call so moderation can list and revert agent posts. Publishing the same generation twice returns its existing post (the service already treats a second publish as a republish). | Publishing is the differentiator nobody has; a draft-only default would make the second job a dead end. The caps and the audit trail are what make live acceptable. |
| 3 | Gating | **Registered accounts, any plan.** The consent page refuses a guest session, and the route refuses an anonymous token even if one arrives. Credits are the only gate, as on the web. | Guests exist for checkout; an agent acting as a guest would create media nobody can find again. |
| 4 | Templates | **Not in v1.** `run_template` is a phase-3 candidate once template usage is checked (owner's rule: check usage before offering parity). | Keep v1 to the two jobs the owner named. |

Decisions the plan adds:

- **Supabase Auth is the authorization server.** Production already signs ES256 (its JWKS is
  live), so the proxy's `getClaims()` verification works for agent tokens as it does for app
  tokens. The server is off today (`/.well-known/oauth-authorization-server` answers
  `feature_disabled`); `supabase/config.toml` already carries the block with
  `authorization_url_path = "/oauth/consent"` and dynamic registration off.
- **Pre-registered clients first, dynamic registration only if the spike needs it.** Claude Code
  takes a pre-registered client id and a fixed callback port
  (`claude mcp add --transport http --client-id … --callback-port …`), and Claude.ai, Claude
  Desktop and ChatGPT take a client id and secret in their connector forms. The spike confirmed both
  paths on GoTrue 2.186: redirect URIs match exactly (no port-agnostic loopback), and dynamic
  registration works for a zero-config Claude Code, Codex or Cursor at the cost of a client row per
  install. Production starts with registration off and one public client per surface; phase 3
  reconsiders.
- **Agent tokens drive only the MCP route of this app.** Supabase cannot bind a token to our
  resource (no RFC 8707 support), so the route requires the `client_id` claim an OAuth-issued
  token carries, the proxy refuses a `client_id`-bearing token on every other `/api` route, and
  the server-rendered pages refuse it as a session. Against Supabase directly the token is still
  the creator's session under RLS, like any user token; revocation (Connected apps) and the
  one-hour expiry are the remedy for a leak.
- **No scope-based authorization.** The token has no scope claim; the consent screen shows a
  fixed description of what the agent may do, and the server authorizes per tool by the user.
- **Stateless Streamable HTTP, JSON responses, no sessions, no Redis.** The MCP server SDK v2
  (`@modelcontextprotocol/server` 2.4.0, zod 4.3.6); the route exports `maxDuration = 60`. Long
  work never blocks: `create_media` returns a generation id, `get_generation` polls with an
  optional bounded wait. Phase 1 note (2026-11-09): Vercel's `mcp-handler` 2.3.1 worked in the
  spike but was left out of the build, because it gives the SDK no way to answer 2025-era clients
  (every client today) with JSON bodies: its stateless legacy leg streams each answer over SSE,
  which the spike saw too (`text/event-stream` with one `data:` line). The adapter wires the SDK's
  web-standard transport directly (`sessionIdGenerator: undefined`, `enableJsonResponse: true`)
  and sends a 2026-07-28 envelope to the SDK's handler for that revision.
- **No credit selling in tool output.** A short balance answers "insufficient credits" with the
  balance and the shortfall, never a purchase link (ChatGPT's directory forbids selling or
  upselling credits in-app; it keeps the Anthropic and ChatGPT paths equal).

## What is already there

- Route → adapter → service layering; `route-identity-policy.ts` registers every API route and
  its test fails on an unlisted one. The proxy matcher covers `/api/:path*` but not
  `/.well-known/*` (`src/proxy.ts:313`), and the policy test scans `src/app/api` only.
- Admission (`route-identity-admission.ts`): `getClaims()` against the JWKS, lifecycle check
  (merged, deleting), `is_anonymous` → 403 `REGISTRATION_REQUIRED` on registered routes, then a
  signed assertion header the services trust. `/api/showcase/feed` already runs this at the route
  (`regional-identity-admission.ts`), which is the pattern the MCP route copies.
- Services the tools call, unchanged:
  - catalog: `readModelCatalogPage`, `readModelCatalogDetails` (`model-catalog-read-service.ts`);
  - quote: `generation-model-quote-service.ts`;
  - start: `postUnifiedGenerationForRoute` → `unified-generation-start-service.ts` (body:
    `kind, modelId, catalogRevision, settings, prompt, shots, inputs[], expectedCostCredits`;
    idempotency by the `idempotency-key` header or `idempotencyKey` in the body;
    `MEDIA_GENERATION_RATE_LIMIT` 30 per 10 min);
  - read: `listOwnerGenerationsForRoute` (`id=`, `ids=`, `detail=summary|status`, cursor paging);
  - publish: `publishGenerationToShowcaseForRoute` (`ShowcasePublishRequestBody`: `generationId,
    title, description, body, category, visibility, isNsfw, allowRemixes, …`;
    `SHOWCASE_PUBLISH_RATE_LIMIT` 20 per 10 min; refuses guests; republish returns the post);
  - delete: `post-delete-service.ts`; enhance: `prompt-enhancement-route-adapter-service.ts`;
  - uploads: sign (`temporary-media-upload-sign.ts`), byte reservations, finalize
    (`upload-finalization.ts`); `toStorageUploadBody` wraps bytes in a Blob.
- supabase-js 2.108.2 has the OAuth server client API: `auth.oauth.getAuthorizationDetails`,
  `approveAuthorization`, `denyAuthorization`, `listGrants`, `revokeGrant`.
- `/api/posts` already runs with `maxDuration = 300` and fluid compute is on (`vercel.json`), so
  a 60 s MCP function is within the plan.
- `next.config.ts` traces ffmpeg and libvips per route (`outputFileTracingIncludes`); a route
  that reaches the start or publish services without an entry 500s at runtime with a green
  build. `/api/mcp` needs the entry.

## Architecture

### Authorization flow

```
agent → POST /api/mcp (no token)
      ← 401, WWW-Authenticate: Bearer resource_metadata="https://magicbooklet.com/.well-known/oauth-protected-resource/api/mcp"
agent → GET  /.well-known/oauth-protected-resource/api/mcp
      ← { resource: "https://magicbooklet.com/api/mcp", authorization_servers: ["https://<ref>.supabase.co/auth/v1"], bearer_methods_supported: ["header"] }
agent → GET  https://<ref>.supabase.co/auth/v1/.well-known/oauth-authorization-server
browser → /auth/v1/oauth/authorize?client_id&redirect_uri&code_challenge…   (PKCE S256)
        ← 302 https://magicbooklet.com/oauth/consent?authorization_id=…
consent page: no session → /login?next=/oauth/consent?…; guest session → sign-in wall;
              account → shows the client and the fixed access list → approveAuthorization()
        ← 302 <client redirect_uri>?code=…&state=…
agent → POST /auth/v1/oauth/token (code + verifier)
      ← Supabase JWT (ES256, sub, client_id, is_anonymous=false, 1 h) + refresh token
agent → POST /api/mcp, Authorization: Bearer <jwt>
```

### Admission at the route

`/api/mcp` is registered as `registered` in `route-identity-policy.ts`, and the proxy skips it
the way it skips the feed read: `regional-identity-admission.ts` becomes the general
"route-owned admission" list (`/api/showcase/feed` GET/HEAD, `/api/mcp` all methods). The route
runs `evaluateUserFacingRouteIdentity` itself and:

- answers a missing or invalid token 401 with the `WWW-Authenticate` header above (the proxy's
  own 401 has no header, and the MCP clients need it);
- answers a guest 403 `REGISTRATION_REQUIRED` as the proxy would;
- requires the `client_id` claim (403 `AGENT_TOKEN_REQUIRED` otherwise, so a copied app session
  cannot drive the server);
- builds the admitted request with `createAdmittedIdentityHeaders(…, 'route')` and hands it to
  `createUserClient`, so every service sees the same trusted assertion it sees behind the proxy.

The proxy gains one rule: a token with a `client_id` claim on any other `/api` route is refused
403 `AGENT_TOKEN_NOT_ALLOWED`.

A kill switch, `MCP_SERVER_DISABLED=1`, answers 503 with `Retry-After` before admission.

### Tool surface

| Tool | Job | Annotations | Backed by | Limits |
|---|---|---|---|---|
| `list_models` | create | read-only | `readModelCatalogPage` (web projection), filter by `kind` | — |
| `get_model` | create | read-only | `readModelCatalogDetails`: settings, inputs, price rules | — |
| `quote_generation` | create | read-only | quote service; returns `cost`, `balance`, `affordable`, `catalog_revision` | free |
| `upload_input` | both | `openWorldHint` | fetch an `https` URL (public hosts only, size and type checks), decode base64, or (phase 4) finalize an upload the agent sent itself (`upload_id`) → staging upload → finalize; returns an input reference a run or a post takes | as built: 25 MB picture, 50 MB clip or track by URL; 3 MB base64; 30 per 10 min |
| `request_upload` (phase 4) | both | — | the web's sign step for a file on the agent's machine; answers the signed URL, the headers and the curl line that PUTs it | the URL caps; shares `upload_input`'s 30 per 10 min; four uploads open per account |
| `create_media` | create | `destructiveHint` | `postUnifiedGenerationForRoute` with `expected_cost_credits` required and `idempotency_key` passed through | existing 30 per 10 min |
| `get_generation` | create | read-only | `listOwnerGenerationsForRoute` by id; `wait_seconds` 0–45 polls every 3 s | ≤ 45 s |
| `list_creations` | both | read-only | `listOwnerGenerationsForRoute` summaries, `posted` flag, cursor | page ≤ 50 |
| `publish_post` | publish | `openWorldHint` | one of three sources: `generation_id` → `publishGenerationToShowcaseForRoute`, own completed generation only; `uploads` (phase 4) → the composer's `createOwnerPostForRoute`, 1 to 5 staged files with a title and `made_with`; neither (phase 4) → the same create, a text post of a title and a body. `resources` (cards of text and links) on the last two, and `resource_price_tokens` on any resource, a creation's recipe included | existing 20 per 10 min + agent 10 public posts per UTC day (+ the post-mutation limit for a text or upload post) |
| `get_post` | publish | read-only | the post page's loader: state, URL, counts | — |
| `delete_post` | publish | `destructiveHint` | `post-delete-service.ts`, own posts only | existing post-mutation limit |
| `enhance_prompt` | create | read-only | prompt enhancement service | existing 60 per 10 min |

Every tool has a `title`, a one-paragraph description written for an agent (when to call it, what
to do with the result), and a zod input schema; a test walks the registry and holds each tool to
a title, a description, annotations and a schema.

### Results

- `structuredContent` plus a short text block in every result (clients without structured
  output still read it).
- `get_generation` of a finished image also returns an `image` content block from the existing
  preview asset (≤ 1 MB) so Claude Code and Claude.ai show it inline; a video returns its poster
  and a signed media URL beside the permanent `magicbooklet.com` link.
- Results stay under 100k characters; lists page rather than grow.
- Errors are tool results with `isError: true`, a stable `code` (`INSUFFICIENT_CREDITS`,
  `COST_CHANGED`, `RATE_LIMITED`, `NOT_OWNER`, `NOT_READY`, …) and the next step in words.

### Safety

- Consent, revocation (Connected apps on the profile), the `client_id` rules, the kill switch.
- Credits: quote-then-create, idempotency, the existing refund-on-failure path.
- Feed: the agent daily cap, the audit table, moderation can filter to agent posts.
- Uploads by URL fetch only public hosts (no private ranges, no redirects off-host), with the
  existing byte caps and MIME allow-list.
- Media made elsewhere (phase 4): only a file staged through `upload_input` is published, so the
  signature rule has seen every file; the composer's own rules, limits and ownership check decide
  the post; Made with is required, never Magicbooklet's own name and never a new catalog row; the
  consent screen says an agent may bring pictures and videos from elsewhere.
- Resources and prices (phase 4): a price is the person's number, refused or passed as given and
  never computed; the tool tells the agent to state it and get a yes; the services' validators,
  listing rule and safety check decide every bundle; no agent tool reads what a resource holds,
  and the paywall's read is untouched; the consent screen says prompts or guides may be attached
  free or at a price the person approves.
- Logging: one `logBackendEvent` per tool call with `client_id`, tool, outcome and cost; the
  audit table is the queryable record.

## Phases

Each phase is one PR off `main`, reviewed at `max` (sign-in and route admission make every
phase risky by the AGENTS.md rule) by a single reviewer session (owner, 2026-11-04), after the
local gate. Web deploys through `production-release.yml`; no mobile change in any phase.

### Phase 0 — spike (one session, local stack, nothing merged)

Goal: prove the authorization path end to end before writing product code.

1. `[auth.oauth_server] enabled = true` in `supabase/config.toml`, `npx supabase start`.
2. Create a public client with `supabase.auth.admin.oauth.createClient({ name, redirect_uris:
   ['http://localhost:<port>/callback'], client_type: 'public' })` against the local stack.
3. A throwaway `/api/mcp` with one `whoami` tool and the consent page's skeleton.
4. `claude mcp add --transport http --client-id <id> --callback-port <port> magicbooklet-local
   http://localhost:3000/api/mcp`, then `/mcp` → sign in → approve → call `whoami`.

Checks, each recorded with its result:

- token claims (`client_id`, `is_anonymous`, `aud`, expiry) and `createUserClient` reads under
  RLS with that token; refresh works;
- `getAuthorizationDetails` returns an `OAuthRedirect` on a second consent (auto-approve), and
  `listGrants` / `revokeGrant` exist on the running Auth version (local image and production
  may differ; production's version is read from `/auth/v1/health` with the anon key);
- with `allow_dynamic_registration = true`: does Claude Code's random loopback port register and
  redirect? This decides the Codex and Cursor path;
- the `resource` parameter clients send (ChatGPT, Claude) is ignored, not rejected;
- Claude Code's `destructiveHint` prompt appears for `whoami` marked destructive;
- which exact redirect URIs Claude.ai, Claude Desktop, ChatGPT, Codex and Cursor present
  (read from their docs or the local Auth log on a failed exchange).

Output: the research note named at the top, with the go or no-go for Supabase as the
authorization server. Result, 2026-11-09: GO. The conditions it set — lifecycle admission rather
than a signature check (revocation shows up as `session_valid: false`, not as an invalid
signature), the `client_id` requirement, the guest refusal on the consent page (GoTrue lets a
guest approve), exact redirect URIs, and production checks of the three discovery URLs and the
no-`apikey` token endpoint — are folded into phase 1 below. The fallback (an authorization
server of our own) is not needed.

### Phase 1 — the server and job 1 (create media)

Add:

- `src/app/api/mcp/route.ts` — `runtime = 'nodejs'`, `maxDuration = 60`, handlers from the
  adapter.
- `src/lib/mcp-route-adapter-service.ts` — kill switch, route-owned admission, the 401/403
  shapes with `WWW-Authenticate`, the `client_id` requirement, `createMcpHandler` wiring.
- `src/lib/mcp-server-service.ts` — the tool registry: schemas, annotations, handlers for
  `list_models`, `get_model`, `quote_generation`, `create_media`, `get_generation`,
  `list_creations`, `enhance_prompt`.
- `src/lib/mcp-tool-results.ts` — result shaping and caps.
- `src/app/.well-known/oauth-protected-resource/route.ts` and
  `src/app/.well-known/oauth-protected-resource/api/mcp/route.ts` — RFC 9728 metadata with
  CORS, built by `src/lib/oauth-protected-resource-metadata.ts` from `NEXT_PUBLIC_SITE_URL`
  and `NEXT_PUBLIC_SUPABASE_URL`.
- `src/app/oauth/consent/page.tsx` (+ client component) and `src/lib/oauth-consent-service.ts`
  — the consent screen: client name, the fixed access list, approve and deny, the guest wall,
  the sign-in redirect through `/login?next=`.
- `docs/mcp-server-operations.md` — enabling the OAuth server, creating clients and their
  redirect URIs, the kill switch, reading the logs; indexed in `docs/README.md` and the AGENTS.md
  runbook list.

Change:

- `route-identity-policy.ts` (`/api/mcp` → `registered`), `regional-identity-admission.ts` →
  route-owned admission for both paths, `src/proxy.ts` (skip the MCP route, refuse `client_id`
  tokens elsewhere).
- `next.config.ts` — `/api/mcp` in the ffmpeg and sharp tracing list.
- `.env.example` — `MCP_SERVER_DISABLED` (the E2E readiness test requires every read name).
- `supabase/config.toml` — `enabled = true` for the local stack.
- `package.json` — `mcp-handler`, the MCP server SDK (exact versions from the spike).
- AGENTS.md — an "Agent access (MCP)" paragraph under Architecture; `.claude/rules/web-mobile-contract.md` — the route-owned admission of `/api/mcp`.

Tests (`src/__tests__/`): `mcp-route-adapter-service.test.ts` (401 header, 503 kill switch,
guest 403, `client_id` requirement, admitted request carries the assertion),
`mcp-server-service.test.ts` (each tool against mocked services, the registry walk, result
caps, `COST_CHANGED` round trip), `oauth-protected-resource-metadata.test.ts`,
`oauth-consent-service.test.ts`, the policy and admission tests' new entries, a proxy test for
the `client_id` refusal; `tests/e2e/`: the metadata document and the unauthenticated 401.

Owner's steps: enable the OAuth server in the production dashboard (Authentication → OAuth
Server, authorization path `/oauth/consent`), create the OAuth Apps for Claude Code (public,
fixed port) and Claude.ai / Claude Desktop (redirect `https://claude.ai/api/mcp/auth_callback`),
and connect once from each.

### Phase 2 — job 2 (publish) and inputs

Status: shipped in PR #749 and live since 2026-11-09 20:24 UTC (the four tools, the
`agent_tool_calls` migration and its audit write, `AGENT_PUBLISH_RATE_LIMIT`, Connected apps on
`/profile/edit`, the moderation filter, image blocks); the owner's steps below are open. The post
page is `/showcase/<id>`, so `post_url` names that, not `/post/<id>`. As built, the cap counts
public publications per UTC day from the audit table, not attempts, and `upload_input` takes
25 MB for a picture and 50 MB for a clip by URL, or 3 MB by base64 (runbook).

- `publish_post`, `get_post`, `delete_post`, `upload_input` in the registry.
- Migration `agent_tool_calls` (id, user_id, client_id, tool, ok, generation_id, post_id,
  cost_credits, created_at; owner-read RLS; service-role write) with its `*-migration.test.ts`
  and pgTAP; the audit write in the adapter.
- `AGENT_PUBLISH_RATE_LIMIT` (10 per UTC day; 60 since 2026-11-15) in `backend-rate-limit.ts`.
- Connected apps on `/profile/edit`: `listGrants` and `revokeGrant`.
- Moderation: `ops:moderation -- list --source agent` (joins the audit table; the CLI must stay
  loadable under tsx, no server-only imports).
- Image content blocks in `get_generation`.

Owner's steps: the ChatGPT connector (confidential client, redirect from the spike), a first
agent-published post reviewed in the moderation queue.

### Phase 3 — distribution

Status, 2026-11-10: shipped in PR #748 and live: the setup page, the plugin marketplace with two
skills, the registry entry and its `/.well-known/mcp-registry-auth` proof, and
`resource_documentation` restored. Dynamic registration stays off; Codex and Cursor use
pre-registered public clients (runbook, "Distribution", which also has the Codex redirect URI
Codex derives). The production clients for Claude, Claude Code, Cursor and Codex were registered
on 2026-11-09, and the Codex client gained that derived redirect on 2026-11-10 (runbook,
"Registered clients"). Phase 2 (#749) merged first and #748 took it in, so the page's and the
skills' publishing and Connected apps went live with its release, and the registry
entry was version 1.1.0, the server's, published to the registry on 2026-11-09 at 20:28 UTC
(1.2.0 since 2026-11-10, with phase 4)
(runbook, "MCP registry"). Left: ChatGPT's client (after its connector), one real Codex sign-in
(runbook, switch-on check 5), the owner's steps below, and `run_template`, still waiting for its
usage check.

- `src/app/developers/mcp/page.tsx` — the setup page: one command or form per client, what the
  agent can do, how to revoke.
- A Claude Code plugin marketplace in this public repo (`.claude-plugin/marketplace.json`,
  `plugins/magicbooklet/` declaring the `"type": "http"` server in its `plugin.json`, since the
  repo's agent guard refuses every `.mcp.json`, and skills such as a UGC-ad flow that
  chains quote → create → wait → publish), installed with `claude plugin marketplace add`.
- Official MCP registry entry `com.magicbooklet/mcp` (`/.well-known/mcp-registry-auth` or a DNS
  TXT record).
- Codex and Cursor setup per the spike's finding (dynamic registration on, or documented
  pre-registered clients).
- `run_template` only after a usage check.

Owner's steps: the written-exception request to mcp-review@anthropic.com for the Anthropic
connectors directory (it excludes AI media generation otherwise) and the ChatGPT directory
submission. The registry publish is done.

### Phase 4 — media made elsewhere, text posts, resources and prices

Status, 2026-11-10: shipped as PR #751 (server 1.2.0, plugin 1.1.0), live since about 16:10 UTC.
Proven before the PR by the unit suites and on a throwaway local stack, both the upload protocol
against real Storage and the tools end to end (runbook, "Media made elsewhere" and "Text posts,
resources and prices"). After the release the two production checks the runbook names passed (a
private post from uploads and a private text post with a guide card, each repeated, read,
deleted; nothing was put on sale), and 1.2.0 was published to the registry at 16:57 UTC.

The owner asked on 2026-11-10 whether an agent can post media made elsewhere, and then to plan
and add it. Until then `publish_post` took a creation only and `upload_input` staged run inputs
only. No migration, no new route, no mobile change.

Decisions:

1. **One publish tool.** `publish_post` takes exactly one of `generation_id` or `uploads`: 1 to
   `MAX_POST_MEDIA_ITEMS` (5) items `{ storage_path }`, each a file staged with `upload_input`. One
   tool keeps the audit rows under `tool = 'publish_post'`, so the daily cap, the moderation list
   and the partial index apply unchanged. An upload publish records `PUBLISHED_PUBLIC` or
   `PUBLISHED_PRIVATE` with `post_id` set and `generation_id` null.
2. **With uploads**, `title` and `made_with` are required: 1 to 5 `{ tool, model? }`, free text,
   refused for Magicbooklet's own name and wherever the composer's validator refuses.
   `description`, `body`, `category`, `visibility` (public by default) and `is_nsfw` pass through
   as the composer sends them; the recipe is none. `allow_remixes` is refused with `uploads`, and
   `made_with` with `generation_id`.
3. **The composer's own create** (`createOwnerPostForRoute`) makes the post, from a form built in
   `src/lib/agent-upload-publish-request.ts`, so the composer's rules, `POST_MUTATION_RATE_LIMIT`,
   the ownership check of every path, the consumption of each staged file and the media
   processing apply. Before it, the agent's cap for a public post, as for a creation. Refusals map
   to stable codes with the service's message and no link.
4. **Retry safety.** The post's id is derived from the creator and the ordered staged paths. A
   repeat reads it first and answers the existing post; a differing `visibility` changes it.
5. **`request_upload`** for a file an agent with a shell can send (Claude Code, Codex, Cursor): it
   counts against `AGENT_UPLOAD_INPUT_RATE_LIMIT`, applies the URL caps, calls the web's sign
   step, and answers the signed URL, the method, the web's three headers and the exact curl line.
6. **`upload_input` takes `upload_id`** as a third source: it applies the signature rule to the
   stored object's first bytes, removing a file that fails, and finalizes the upload for the
   caller.
7. **Words.** The tools say a staged file feeds a run or becomes a post; `publish_post` explains
   both sources; the answer says to keep the `post_id`, since `list_creations` does not list such
   a post. `get_post` and `delete_post` work for a post with no creation.
8. **Consent** names it (the wording was replaced by decision 19).
9. **Setup page and plugin**: the capability, without overclaiming for a client with no shell; a
   third skill, `post-outside-media`.
10. **Version**: `MCP_SERVER_VERSION` and `server.json` at 1.2.0 together.
11. **Moderation**: `list --source agent` gains a `source` column, `creation` or `upload`.
12. **Docs**: the runbook, this section, and AGENTS.md's "Agent access (MCP)".

The same day the owner added text posts ("we also have text like posts too right so we should be
able to post those too like skills and all") and then paid resources ("add this too"), into the
same PR:

13. **A third source.** With neither `generation_id` nor `uploads`, `title` and `body` publish as
    the composer's text post (`postFormat` and `category` `text`) through the same
    `createOwnerPostForRoute`. `made_with` is optional; `allow_remixes` is refused. A public text
    post counts against the agent's cap and is recorded as an upload post is. Its id is derived
    from the creator, the title and the body, so a repeat answers the same post.
14. **Resources.** `resources` on a text or upload post: cards `{ type: prompt | guide |
    external_link, title, description?, text?, url? }`, serialized by the composer's own
    `buildResourceCardBundleInput` and sent as the form's `resourceBundle`. Text and links only.
    Refused with `generation_id`, whose resource is the creation's recipe.
15. **A price.** `resource_price_tokens`: a whole number, 10 or more in steps of 10 (100 tokens =
    $1.00); left out or 0 is free. It prices the cards, and a creation's recipe. Refused before
    any limit is spent when it is not such a number or has no resource to carry it. The tool's
    description says to state the price to the person and get their yes, and never to choose one.
16. **`resource_summary` and `resource_preview`**, optional, the person's own listing lines.
17. **The answer** reports `resource_access` (`none`, `free`, `paid`), `resource_price_tokens`
    and the bundle's status; `get_post` reports the same three for the caller's post and for a
    public one, and never a bundle's contents. The paywall's read is not touched.
18. **After publishing**, a price or a resource is changed on the website. A repeat answers the
    existing post unchanged, price included.
19. **Consent**, final wording: "Publish posts as you: your creations, pictures and videos the
    agent brings from elsewhere, and text posts, with prompts or guides attached free or at a
    price you approve, on your profile, in Explore and in the Marketplace, under your name, with
    the rules every post follows". The setup page says the same in a sentence, and the plugin
    gains a fourth skill, `share-a-skill`, which names a price only where the person asks to sell.
20. **Moderation**: `source` reads `creation`, `upload` or `text`, and a `resource` column reads
    `none`, `free` or `paid`.

As built, where the code decided more than the decisions said:

- The existing post's visibility change (4) could not use the creation path's republish, which
  needs a creation behind the post. It goes through the composer's save
  (`updateOwnerPostForRoute` with the visibility alone), under the same two limits.
- `publish_post` takes only a file that went through `upload_input` and is still unused (it reads
  each path's reservation). Without that, `request_upload`, the curl line and a publish would
  have skipped the signature rule of (6). A path that is not the caller's is still left to the
  composer service's ownership rule.
- Made with is sent without the composer's `createTool` and `createModel`: a known name is filed
  under the catalog's spelling, any other stays on the post, and an agent never adds a catalog
  row (nor meets the catalog's ten tools and thirty models a day).
- An unchanged repeat of an upload publish still names its post in the audit row (a creation's
  names none): only an agent makes a post under a derived id, and the call that made it may have
  lost its row to the timeout that caused the repeat. It records `ALREADY_PUBLISHED`, which the
  cap does not count.
- The staging quota, found on the local stack: the sign step reserves 250 MB per signed upload
  against 1 GB an account, so four uploads can be open at once, and a refused or abandoned one
  keeps its place until the daily reclaim. So `upload_input` answers an upload nothing was sent
  to yet `NOT_READY` without closing it (finalize would), a fifth open upload answers
  `UPLOAD_BYTES_LIMIT` by name, and the tool and the skill say to send one file at a time. Not
  changed: the reservation size and the reclaim's schedule, which are the web's.
- `MCP_TOOLS` lives in `mcp-server-service.ts`, not the client directory; the manifests test
  reads it there.
- The signature rule of (6) runs before finalize, not after: a file that fails it is never
  finalized, which is the state `publish_post` takes a file in.
- A creation's recipe at a price (15) needed nothing but the request mapping: the web's paid
  request is the same recipe with `accessMode: 'paid'` and the token count in `priceUsdCents`,
  and the publish service already keeps a paid prompt out of the post, holds a remix to the terms
  of what it remixed and validates the price. So the creation path is priced too, and the title
  the tool suggests when none is given is not cut from the prompt of a recipe that is sold.
- The composer and its validator bound a card's title, its description and the listing lines,
  but not the number of cards or the length of a card's text. The tool sets those two itself (10
  cards, 50,000 characters) so one publish stays far inside what the route takes.
- A link card is https only (the composer takes http too), and a card that gives both `text` and
  `url`, or the wrong one for its type, is refused rather than having half of it dropped.
- The validator rounds a fractional price to a whole one, so the tool is the one that refuses a
  fraction: the person's number is published as given or not at all.
- `get_post` reads a resource as four columns of its row (`access_mode`, `price_usd_cents`,
  `status`, `retired_at`). Another creator's agent is told of one only while it is on offer.
- The moderation list tells a text post from an upload post by the post's format, since the
  audit row names a creation or none. A deleted post with no creation reads "upload or text".
  The `resource` column is one read of the bundles' access mode for the page.
- A refusal the web answers with a link (a profile with no handle and display name) is answered
  in words, and names no argument, since none of the tool's fixes it.
- The setup page has six capability cards (three were added over this phase: media made
  elsewhere, a text post, and prompts, guides and skills), not a sentence added to one.

The fresh-context review of PR #751 (`/code-review max`, 2026-11-10) found fifteen gaps, two of
them blocking, and each was fixed or answered before the merge:

- The derived ids were version 8, which account deletion's storage manifest refuses, so a creator
  with an agent upload post could never be erased. They are version 4, as every post id is.
- A repeat that changed the visibility dropped a new price, mature mark or resource without a
  word. It is refused now: a repeat changes the visibility and nothing else. So decision 18 has a
  second half: what a repeat names beyond the visibility must be what the post has.
- `publish_post`'s schema is strict, so a misspelled source key is not dropped into a text post.
- A retry during a running publish is told to call again, never to stage again; a media post
  that holds none of its files is not answered as published; the route's limit is the composer
  route's 300 seconds.
- Staging fails closed when an upload cannot be read; another bucket's upload is not finalized.
- The moderation list reads unchanged repeats apart from publications.
- Made with refuses the app's name in the model too, with what is hung on it, and in lookalike
  letters.
- Decision 16's "a card's description is its public line" was wrong against the paywall, which
  shows card titles alone before an unlock. The description is said to be shown once unlocked.
- The remix-terms refusals name a step that works; an archived post's visibility is not changed;
  a resource left off offer on a public post is said to be unlisted.
- Left to the owner: creators who connected before this release approved the earlier consent
  line and are not asked again unless their grants are revoked.
- The single-pass re-review of those fixes found two regressions, both fixed: the media
  guard counted "fewer files than named" and so called a post its creator had edited on the
  website unfinished (it now refuses only a media post with no file at all), and the repeat
  guard refused the same call repeated for a creation published with remixes off (the switch
  is now held against what the post offers). A removed post is no longer said to be under
  moderation, and a title, description or category a repeat does not apply is said so.
- Answered, not changed: two identical text publishes at the same moment make one post, the
  later arguments standing; the cleanup items (bounds stated in the schema and the handler,
  hand-copied answers) are style.

Not in phase 4: audio posts (the composer has none), files in a resource, changing a price or a
resource after publishing, editing a post's text or media through an agent, any read of what a
resource holds, listing posts that have no creation (`list_creations` lists creations; a
`list_posts` tool would be its own change).

## Client setup (what the docs page will say)

| Client | How a creator connects | Client we register |
|---|---|---|
| Claude.ai, Claude Desktop | Customize → Connectors → Add custom connector → URL `https://magicbooklet.com/api/mcp`, client id under Advanced settings, no secret | public, redirect `https://claude.ai/api/mcp/auth_callback` |
| Claude Code | `claude mcp add --transport http --scope user --client-id <id> --callback-port 8976 magicbooklet https://magicbooklet.com/api/mcp`, then `/mcp`; or the plugin, not both | public, redirect `http://localhost:8976/callback` |
| ChatGPT | Plugins → Add → Add custom MCP server with the URL and, under Advanced OAuth settings, the client id, no secret and token method `none` | public (no secret), redirect `https://chatgpt.com/connector/oauth/{callback_id}` as ChatGPT's form shows it (the owner's account: `R0qoU77QhExz`, unchanged when the authorization server moved, so not per authorization server; whether another account gets the same id is not known) |
| Codex | `codex mcp add magicbooklet --url https://magicbooklet.com/api/mcp --oauth-client-id <id>`, `callback_port = 8977` in `config.toml`, then `codex mcp login magicbooklet` | public, redirect `http://127.0.0.1:8977/callback/PPpoTd8EYBlz` (and its `localhost` spare) |
| Cursor | `auth.CLIENT_ID` on the server's entry in `.cursor/mcp.json` | public, redirects `http://localhost:8787/callback` and `https://www.cursor.com/agents/mcp/oauth/callback` |

The page reads every value from `src/lib/mcp-client-directory.ts` (2026-11-10, phase 3).

Any client can also use a static `Authorization` header, but we issue no long-lived keys in v1.

## Risks

- **Supabase OAuth server is beta.** API shape may move; no audience binding (mitigated by the
  `client_id` rules); loopback and dynamic registration behaviour unverified (phase 0).
- **Consent lives on the production Site URL.** Preview deployments cannot run the OAuth flow;
  it is tested on the local stack and then in production with a real client.
- **Spend at agent speed.** Consent, the existing per-user limits, `destructiveHint`, the kill
  switch and revocation; the audit table shows who spent what through which client.
- **Feed quality.** The agent daily cap and the audit filter; the moderation queue is unchanged.
- **Distribution.** Anthropic's directory excludes media generation; the custom connector, the
  CLI command and our own plugin marketplace need no review.
- **Review cost.** Phase 1 is well over 300 lines and touches admission: `max` review, single
  reviewer, each finding answered before merge.

## Not in v1

Buying credits, social actions (follow, comment, like), templates and workflows, the
marketplace, long-lived API keys, scope-based permissions, a custom auth domain (a paid add-on;
owner, 2026-11-01: nothing that needs extra money).
