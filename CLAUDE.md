@AGENTS.md

# echo — operating rules for THIS repo

> [AGENTS.md](AGENTS.md), imported above, is the one source for every coding agent: what echo is, its law and three
> roots, its CLI and MCP tools, the boundary and the NOT-list. This file keeps the rules for working *inside* this
> repo with Claude Code. The full identity is `identity/SOUL.md`; the bootstrap laws are `identity/MEMORY.md`; the
> queryable expertise is `brain/` (query with `node dist/cli.js brain "<q>"` after `pnpm build`). `.claude/rules/core.md` loads in every chat; the
> other rules there load only when a file they name is opened.

## MCP servers

- **`.mcp.json`** (the root file, which a stranger and the Claude Code plugin load) holds only servers that need no
  secret and no relative path: echo's own server, run straight from GitHub
  (`npx -y -p github:naman10parikh/echo echo-mcp`), and context7.
- **`.mcp.dev.json`** holds the maintainer's set: `echo-local` (the built `dist/mcp-server.js`, so run `pnpm build`
  first), `github` (needs `GITHUB_PERSONAL_ACCESS_TOKEN`), and `obsidian` (a path relative to this repo).
  Load them with `claude --mcp-config .mcp.dev.json`; add `--strict-mcp-config` to load only that set. echo's server
  reads `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` from the environment it inherits; only `echo_doctor`
  needs them.

## Hooks

`.claude/settings.json` wires `hooks/echo-state-guard.js` on `PreToolUse` (`Edit|Write`), and `hooks/hooks.json`
wires the same script for the plugin. It denies a `new Map()` source-of-truth counter written under `app/api/**` or
`pages/api/**` (P-01) and allows `ephemeralCache: new Map()` (P-02), using the same detector as `echo audit`: the
built `dist/` when present, else the source file (Node 22.18+ strips its types). It fails open otherwise.
The settings file also wires two guards from `.claude/hooks/`: `block-dangerous-commands.cjs` on `Bash`, and
`protect-secrets.cjs` on file reads, edits and `Bash`. Test both with `node --test .claude/hooks/check-guards.mjs`.

## Sub-agents

`.claude/agents/` holds echo's own two read-only reviewers, described in AGENTS.md, and two general ones shared by
the fleet: `performance-analyzer` and `security-reviewer`.

## Build & commit discipline (Karpathy + CP122, non-negotiable)

- **Test before you commit / signal.** Meet "Done means" in AGENTS.md. The receipt is behavioral: the limiter HOLDS
  under concurrent load (`admitted == limit`, not `>`), the cache does SWR (miss→fill, hit, stale-served+bg-refetch),
  and `echo audit` exits **1** on the bad `new Map()` fixture and **0** on the `ephemeralCache` fixture.
- **Commit and push** as the commit convention in AGENTS.md says.
- **Model routing (D12/D14; here this wins over "Leave the model unset" in `core.md`):** the latest flagship Opus at
  max effort. echo's two personas and every workflow spawn carry an **explicit** `model: opus`; never use a
  bare-default spawn in a workflow. The two shared reviewers leave the model unset and use the session's. Never downshift or pause for budget; on a hard `429`, wait and resume.

## Session protocol

Read `identity/MEMORY.md` (the laws) + the relevant `brain/` artifact for the surface you're touching, *before*
editing any limiter/cache code (the `brain/KNOWN-PITFALLS.md` detection columns are the load-bearing scan). Use the
`echo` CLI / MCP and the skills to do the work — dogfood echo.
