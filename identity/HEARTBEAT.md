# echo — Heartbeat

> echo is a CLI/MCP **tool-employee**, not an autonomous opportunity-scanner — its recurring schedule is the
> **deterministic RSI loop** (`dsip.json` `loop.cadence: nightly`, run by `.github/workflows/rsi.yml`), which
> keeps the brain current and the evals green. Each entry: what to check · frequency · action on anomaly.

## Schedule (the deterministic $0 RSI half — tokenless, D8)

| Check | Frequency | Action on anomaly |
| --- | --- | --- |
| **Version-currency** — `npm view @upstash/ratelimit version` vs the pinned **2.0.8** | Nightly | Write a proposal, which `rsi.yml` opens as an issue |
| **Doc-currency** — the brain's flagged caveats (Fluid-Compute magnitudes, Vercel-KV provisioning, version pins) still carry a marker such as likely, secondhand or re-verify | Nightly | Write a proposal when a caveat loses its marker |
| **Eval-regression** — the nightly loop runs `pnpm eval` (the golden tasks and the calibration). The acceptance tests run only in `echo-ci.yml` | Nightly + every PR/push | The run goes red and no proposal is written; CI red-blocks the 🔴 tasks |
| **Link-check** — counts the links in the brain. It fetches none, so it cannot find a dead link | Nightly | None |

## Health indicators

- **Healthy:** `darwin-check dsip.json` ≥ L1; the latest `rsi.yml` run is green; no version drift unflagged.
- **Warning:** version drift detected (pinned 2.0.8 ≠ latest) OR a brain caveat that lost its marker.
- **Critical:** the acceptance test is red OR a 🔴 golden task regressed → CI blocks the merge.

## The deferred Claude half (planned, not built, D8)

Setting `CLAUDE_CODE_OAUTH_TOKEN` only repeats the checks above, because `workflows/rsi.workflow.js` ignores the
`--claude-half` flag. The plan: the nightly loop additionally runs the **6 experiments** (X-1 multi-instance + HTTP/2 hold ·
X-2 measured cmds/request + break-even · X-3 `revalidateTag` laziness on the pinned Next version · X-4 distributed
SETNX+Lua serializes origin · X-5 GCRA memory/drift · X-6 CF-KV-fails-open negative result), writes each measured
result to `brain/ORG_MEMORY.md`, and proposes a brain edit (a settled dispute moves from `GAPS-AND-DISPUTES.md` into
`OPINIONS.md` with the measured backing). This is echo dogfooding its own "measure, don't assert" stance.

## Recovery

1. Read the failing check from the latest `rsi.yml` run / `logs/runs.jsonl`.
2. Check `brain/KNOWN-PITFALLS.md` (detection columns) + `memory/LEARNINGS.md` for a known fix.
3. If fixable (a version bump, a re-pin, a fixture refresh): apply, re-run the eval pyramid, commit named files.
4. If not (a genuine brain dispute surfaced): record it in `brain/GAPS-AND-DISPUTES.md` and defer the measurement
   to the Claude-half experiment that owns it.
