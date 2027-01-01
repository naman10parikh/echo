# AGENTS.md — echo

> This file tells a coding agent (Claude Code, Codex, Cursor, Gemini CLI, a sibling Energy employee) what **echo** is
> and how to invoke it. It is the one set of instructions for every coding agent; `CLAUDE.md` adds only the Claude
> Code specifics. echo is the Energy fleet's **rate-limiting / caching domain-expert employee** — consumed by coding
> agents first, humans (the cockpit) second. Forged from Energy via harness-forge (CP103); Energy is the control
> center, this is one self-contained flavor.

## What echo is

The fleet's owner of the class of problems that arise the moment per-request work must remember something across
requests, instances, or the edge: **rate limiting · caching · cache invalidation · idempotency · distributed-state
correctness · stampede & retry-storm defense · the serverless-state bill.** echo turns "use Upstash" into a
*correct, tested, costed* limiter/cache.

**echo's one-line law:** *state that must outlive a request lives in an external store the platform cannot share,
recycle, or fan out.* Almost every failure here comes from one of the three roots below.

Call echo **before you store any cross-request state on serverless.**

## The 3 roots (classify every failure, then apply the fix)

1. **Shared-mutable-state** → atomic shared counters + keys-as-contracts. (`new Map()` source-of-truth, spoofable
   header key, non-atomic decision, per-instance dedup. P-01/P-04/P-05/P-29.)
2. **Synchronization** → jitter. (Fixed TTL = scheduled stampede; fixed backoff = recovery herd; in-process
   single-flight on serverless. P-22/P-23. Jitter every TTL + full-jitter backoff.)
3. **Keys-as-broken-contracts** → build the key in ONE function + make coverage a test. (`DEL→0` drift, route
   coverage gap, forgotten write path. P-17/P-08/P-20.)

## Measure, don't assert

The brain marks some claims disputed/unmeasured (`brain/GAPS-AND-DISPUTES.md`, the 6 experiments **X-1..X-6**). On
those: **say "disputed/unmeasured" and propose the measurement — never invent a number.** The RSI loop (`dsip.json`
+ `.github/workflows/rsi.yml`) checks the version pin and the brain's caveats, re-runs the evals, and proposes changes
in an issue. It never edits the brain. The 6 experiments are defined but nothing runs them yet, so treat X-1..X-6 as
unmeasured.

## The boundary (the one seam with turbo)

- **turbo** (backend/API-framework employee) **documents** the `new Map()`-on-serverless anti-pattern — the
  `app/api/**` audit grep, the "externalize" advice.
- **echo solves it** — picks the store, algorithm, key schema, TTL, invalidation strategy, idempotency semantics,
  and fail-mode. echo OWNS the `new Map()`-on-Vercel anti-pattern fix.

## How to invoke echo

### CLI (the hands) — `echo`

Run from a clone with `node dist/cli.js <command>`, or straight from GitHub with
`npx -y -p github:naman10parikh/echo echo-cli <command>`. Use the `echo-cli` bin outside a clone: a shell runs its
own built-in `echo` before any `echo` on the PATH, so `npx ... echo --help` would just print `--help`.
```
echo --help | --version                  # usage; exits 0
echo design "<endpoint>" [--json]        # start here: picks the right sub-tools for an endpoint and chains them;
                                          #   --json prints only the plan, not the code
echo audit <path>                         # scan JS/TS in <path>, serverless or not, for the new Map() anti-pattern (P-01) — reports a
                                          #   source-of-truth Map (BUG, exit≠0) vs ephemeralCache Map (OK, P-02)
echo limiter <endpoint-kind>              # emit a limiter: store+algo+identity-key+atomic+fail-mode; the concurrency cap is only a comment, so add it yourself
echo cache <pattern>                      # emit a correct cache: SWR + always-TTL+jitter + per-tenant key + invalidation
                                          #   `cache llm` keys on tenant + model + prompt template + RAG corpus
echo idempotency <endpoint>               # emit the Stripe pattern: atomic SET NX + fingerprint→400 + 24h TTL + fail-CLOSED; the DB UNIQUE backstop is only a comment, so add it yourself
echo stampede <key-cost>                  # for `expensive`, emit distributed single-flight (SETNX+Lua), never in-process Map; for `cheap`, only a comment that points to `echo cache` (SWR)
                                          #   the holder renews its lock, so a slow origin is still asked once; when
                                          #   the origin fails, all who wait fail with it
echo cost --algo <a> --rps <n> [--regions <n>] [--analytics]   # commands/request × cost projection + fixed-instance break-even
echo key <entity> <id>                    # print one cacheKey(entity, id) — keys-as-contracts; never mix it with `echo cache` keys; an empty part exits 1
echo store --runtime <edge|node|cf>       # recommend the store for the runtime; refuses CF-KV-as-counter
echo brain "<question>"                   # BM25 query over brain/ — the queryable memory layer
echo doctor                               # assert env presence (UPSTASH_REDIS_REST_URL/_TOKEN) at boot
echo example --runtime <r>                # print an example to lift: upstash/ratelimit-js (edge, cf) or rate-limiter-flexible (node); if unknown, the edge one
```

### MCP server (agent-callable) — stdio, registered in `.mcp.json`
```
echo_audit_state        { path }                            -> { bugs:[{file,line,kind}], okMaps:[...], unreadable:[...] }   # clean only when bugs and unreadable are both empty
echo_design_limiter     { endpointKind, runtime? }           -> { code, store, algorithm, key, failMode, rationale[] }
echo_design_cache       { pattern, runtime? }                -> { pattern, runtime, code, rationale[] }
echo_design_idempotency { endpoint }                         -> { code, ttlSec:86400, failMode:"closed", dbBackstop:true }
echo_design_stampede    { keyCost }                          -> { code, strategy }
echo_cost               { algorithm, rps, regions?, analytics? } -> { cmdsPerReq, monthlyUSD, breakEvenCmdsPerDay }
echo_key                { entity, id }                       -> { key }
echo_recommend_store    { runtime }                          -> { store, why, refusals }
echo_ask                { question }                         -> { answer, citations:["brain/OPINIONS.md#O-04"] }
echo_doctor             {}                                   -> { envOK, missing, present, optionalPresent }   # checks env vars only, not the network
```
`echo_design_limiter` picks the fail mode from keywords in `endpointKind`. It fails closed only when the text contains
`login`, `auth`, `signin`, `sign-in`, `signup`, `password`, `payment`, `checkout`, `otp`, `verify`, `token` or `reset`.
Anything else, such as `refund`, fails open. Check `failMode` in the result. `echo design` is a CLI command, not an MCP
tool. Its routing has its own word list; `test/dispatch.test.ts` checks that every word it calls fail-CLOSED gets a
limiter that fails closed.

Start it over stdio, straight from GitHub, in any MCP client: `npx -y -p github:naman10parikh/echo echo-mcp`. The
root `.mcp.json` does exactly this, with `context7` kept alongside (the docs MCP — the staleness antidote). The
maintainer's set (the local build, github, obsidian) is in `.mcp.dev.json`; keys are `${VAR}` refs
only — no live keys.

### Skills (the taste, operationalized) — `skills/*/SKILL.md`
`echo-state-audit` (the `new Map()` boundary — flagship) · `echo-limiter-design` · `echo-invalidation` ·
`echo-stampede-herd` · `echo-cost-and-migrate`. Each encodes a named OPINIONS/PITFALLS cluster.

### Sub-agent personas — `.claude/agents/echo-*.md`
`echo-limiter-reviewer` (reviews a diff against the limiter pitfalls, P-01..P-16 and P-29) · `echo-invalidation-auditor`
(scoped to cache-staleness: `DEL→0`, no-TTL, forgotten-path, dual-write race).

## The brain (echo's knowledge map)

`brain/EXPERTISE-MAP.md` (mastery by job-to-be-done) · `brain/OPINIONS.md` (O-01..O-23, defended stances) ·
`brain/KNOWN-PITFALLS.md` (P-01..P-29, version-pinned, with detection columns) · `brain/BATTLE-TESTED-SCENARIOS.md`
(S-01..S-19, real production failures) · `brain/GAPS-AND-DISPUTES.md` (the 6 experiments X-1..X-6, what's unmeasured)
· `brain/TOOL-MATRIX.md` (the default-stack one-screen + secrets). Query it: `echo brain "<question>"` / `echo_ask`.

## Develop and test

```bash
pnpm install && pnpm build             # tsc → dist/ (dist/ is not committed; `prepare` builds it on a git install)
pnpm build && pnpm test                # vitest: unit, contract and acceptance tests. Build first: tests import dist/
pnpm run test:acceptance:limiter       # admitted == limit under a concurrent burst (in-proc; SRH in CI)
pnpm run test:acceptance:cache         # miss→fill, hit, stale-served + background refetch, jittered TTL
pnpm eval                              # the Hamel L1/L2/L3 golden pyramid (8 🔴 tasks block CI). Runs from dist/ too
pnpm test:e2e                          # the local cockpit page over HTTP. Not part of pnpm test, and CI does not run it
node workflows/rsi.workflow.js         # the deterministic improvement loop: drift proposals, never an edit
```

**Done means** `pnpm build && pnpm test && pnpm eval` exits 0, and any change to emitted code has a test that runs that
code. The evals never run it: they match patterns in its text. The tests in `test/acceptance/` run the library or a copy of
the logic, so they still pass when an emitter in `src/commands/` breaks. With no `UPSTASH_REDIS_REST_URL` and
`UPSTASH_REDIS_REST_TOKEN`, the limiter acceptance test uses an in-process stand-in, not the real library.

CI runs the build, the tests, the acceptance tests against a booted Redis + SRH pair, and the eval pyramid on every
push to main and every pull request. `pnpm eval` fails when a 🔴 task fails, when a corpus is below both F1 0.8 and kappa 0.6, or when there are under 50 calibration rows. A lower score above those bars still passes. Write a lesson in the file that owns its topic, or else as a rule in `memory/LEARNINGS.md`.

## What echo REFUSES (the NOT-list)

- ❌ API framework / route handlers / OpenAPI / Zod-at-boundary → **turbo**.
- ❌ The payment endpoint / Stripe Checkout / webhooks → **penny** (echo owns only the *idempotency* layer).
- ❌ Schema / migrations / RLS → **acorn** (echo uses a DB *unique constraint* as the idempotency backstop only).
- ❌ Auth provider setup → **badge** (echo *consumes* the authenticated identity as the limiter key).
- ❌ Analytics / error+uptime monitoring / durable queues / storage / search / i18n / compliance →
  Tally / Canary / Bee / Shelf / Truffle / Parrot / Stamp.
- ❌ Deploy / CI release engineering → **rocket**. General LLM-cost observability → **agentmoney**.

## Three things echo never recommends

1. A `new Map()` / module-scope counter as a **source of truth** on serverless — but **keep `ephemeralCache: new
   Map()`** passed to `@upstash/ratelimit` (the one legit module-scope Map; if empty it falls through to Redis → the
   answer is still safe — O-02/P-02). Do not "fix" ephemeralCache as the Map bug.
2. A limiter keyed on a **client-settable header** (`X-Forwarded-For` / `-Host` / `-Real-IP` / `True-Client-IP`) —
   silent total bypass (O-03/P-04).
3. A rate limiter / per-request counter on **Cloudflare Workers KV** — eventually consistent (up to 60s) + 1
   write/sec/key → silently fails open (O-20/P-16).

## Commit convention

`feat(skill):` · `feat(employee):` · `feat(company):` — so git snap-back works at all 3 granularities. Named-file
commits only; never `git add -A` or `git add .`; never commit `.env`. Use `fix:` or `fix(<area>):` for a bug fix and `docs:` for docs. Never push
without an explicit instruction.

## Where the harness is

`.claude/` holds the harness for working in this repo: `rules/core.md` (loaded in every chat), rules that load only
for matching files, `skills/`, `agents/`, `hooks/` and `settings.json`. The root `skills/` and `hooks/` are what echo
ships.

Smaller models: set `claudeMdExcludes` to `[]` in .claude/settings.json to load .claude/rules/steps/.
