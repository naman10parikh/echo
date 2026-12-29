/**
 * `echo stampede <key-cost>` — the herd defense (O-15/O-16; S-04/S-09; GT-4). NEVER in-process Map on serverless.
 *
 * The most common "stampede fix" (an in-memory `Map<key, Promise>` dedup) is a LIE on serverless — across 50 warm
 * instances it's a 50-request stampede, not single-flight (O-15/S-04). echo emits the correct defense:
 *   - expensive fill → DISTRIBUTED single-flight: `SET lock:{key} <uuid> NX EX <ttl>`, exactly one fetches the
 *     origin, others serve stale / poll. It renews the lock while it fetches, and releases it via a Lua script that
 *     DELs only if the UUID matches (owner-only). When the origin fails, those who poll fail with it.
 *   - cheap fill → SWR from the shared cache (no caller blocks).
 *   - always JITTER the TTL/backoff (the one line that fixes both herds — O-16/S-09).
 */
import chalk from "chalk";

function emitDistributed(): string {
  return `// echo stampede — DISTRIBUTED single-flight (expensive fill). Exactly one instance hits the origin (O-15/S-04).
import { Redis } from "@upstash/redis";
import { randomUUID } from "node:crypto";
const redis = Redis.fromEnv();

// ✅ owner-only — DEL, EXPIRE or "failed" only while our UUID holds the lock (atomic, no other instance's lock is touched).
const RELEASE_LUA = \`if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end\`;
const RENEW_LUA = \`if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("EXPIRE", KEYS[1], ARGV[2]) else return 0 end\`;
const FAIL_LUA = \`if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("SET", KEYS[1], "failed", "EX", 2) else return 0 end\`;

// The others wait for fetchOrigin: it must store its value where cacheGet reads it, and have a timeout of its own.
// Let it throw when it fails: they fail with it, so put any retry inside it. When it returns null or stores nothing,
// they ask one after the other, for a minute at most.
export async function singleFlight<T>(key: string, fetchOrigin: () => Promise<T>, cacheGet: () => Promise<T | null>): Promise<T> {
  const cached = await cacheGet();
  if (cached !== null) return cached;

  const lockKey = \`lock:\${key}\`;
  const token = randomUUID();
  const ttl = 5 + Math.floor(Math.random() * 2); // jittered lock TTL (O-16)

  const giveUpAt = Date.now() + 60_000; // longer than your slowest fill
  let holder: string | null = null;
  while (holder || (await redis.set(lockKey, token, { nx: true, ex: ttl })) !== "OK") {
    // someone else is filling — poll (jittered) for what they write; take the lock over if they let go of it or die.
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
    const after = await cacheGet();
    if (after !== null) return after;
    holder = await redis.get<string>(lockKey);
    // ✅ fail with the one who asked, or all who wait ask a broken origin, one after the other.
    if (holder === "failed" || Date.now() > giveUpAt) throw new Error(\`no value for \${key}: the origin failed or took too long\`);
  }
  // ✅ a fill can outlive the lock's TTL (a long LLM answer does): renew the lock, or every caller that waits fills too.
  const renew = setInterval(() => void redis.eval(RENEW_LUA, [lockKey], [token, ttl]).catch(() => 0), (ttl * 1000) / 3);
  try {
    const filled = await cacheGet(); // the last holder may have filled it just before we got the lock
    if (filled !== null) return filled;
    return await fetchOrigin(); // ✅ exactly one instance reaches the origin
  } catch (err) {
    await redis.eval(FAIL_LUA, [lockKey], [token]).catch(() => 0); // those who wait fail with us; for 2 s nobody asks again
    throw err;
  } finally {
    clearInterval(renew);
    await redis.eval(RELEASE_LUA, [lockKey], [token]); // owner-only release
  }
}
// ❌ NEVER a module-scope Map<key, Promise> as the dedup on serverless — that's a per-instance lie (O-15/S-04).`;
}

function emitSwr(): string {
  return `// echo stampede — SWR (cheap fill). Serve stale instantly, refetch in the background; no caller blocks (O-15).
// Always-TTL + JITTER so a batch of keys never expires in the same second (the scheduled stampede, O-16/S-09).
// (Same SWR engine as \`echo cache\` — reuse readSWR; a cheap fill doesn't need a distributed lock.)`;
}

export function runStampede(keyCost: string, opts: { json?: boolean } = {}): number {
  const expensive = /expensive|heavy|origin|llm|aggregat/i.test(keyCost);
  const strategy = expensive ? "distributed-single-flight" : "swr";
  const code = expensive ? emitDistributed() : emitSwr();
  const rationale = [
    expensive
      ? "expensive fill → distributed single-flight (SETNX + UUID-Lua release); origin queried ONCE (O-15/S-04)"
      : "cheap fill → SWR from the shared cache; no caller blocks (O-15)",
    "JITTER the TTL/backoff — fixes both the expiry herd and the retry herd (O-16/S-09)",
    "NEVER in-process Map<key,Promise> on serverless — a 50-instance stampede, not single-flight (O-15/S-04)",
  ];
  if (opts.json) {
    process.stdout.write(JSON.stringify({ keyCost, strategy, code, rationale }, null, 2) + "\n");
    return 0;
  }
  process.stderr.write(chalk.bold(`echo stampede — ${keyCost} → ${strategy}\n`) + rationale.map((r) => chalk.dim(`  • ${r}`)).join("\n") + "\n\n");
  process.stdout.write(code + "\n");
  return 0;
}
