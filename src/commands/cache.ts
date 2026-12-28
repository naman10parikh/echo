/**
 * `echo cache <pattern> [--runtime]` — emit a correct cache (O-10..O-14; S-09/S-18; GT-4/5/10).
 *
 * Every emitted cache carries the required properties:
 *   - stale-while-revalidate (serve stale instantly, refetch in background) — the default refresh (TOOL-MATRIX §3)
 *   - ALWAYS a TTL, and JITTER it (a fixed TTL across a fleet is a scheduled stampede) — O-10/S-09
 *   - a PER-TENANT key built by the ONE cacheKey() contract (no cross-tenant bleed) — O-13/S-06
 *   - delete-don't-update + DB-first-then-DEL + invalidate in `finally` — O-11/O-12
 *   - `cache llm` keys on the tenant too, and VERSION-KEYS on model + prompt-template + RAG-corpus (a stale LLM
 *     answer has no error signature) — O-14/S-18/GT-10
 */
import chalk from "chalk";

function emitGenericCache(pattern: string, runtime: string): string {
  // The pattern is free text: keep it on one line for the comment, and escape it for the template literal.
  const label = pattern.replace(/[\r\n\u2028\u2029]+/g, " ");
  const keyPrefix = label.replace(/[\\`$]/g, "\\$&");
  // Off Node the platform drops loose promises when the response returns, so background work needs waitUntil (P-10).
  const onNode = runtime === "node";
  const ctxParam = onNode ? "" : ", ctx: { waitUntil(p: Promise<unknown>): void }";
  const refetch = onNode ? "void revalidate(key, fetchFresh);" : "ctx.waitUntil(revalidate(key, fetchFresh));";
  const secondDelete = onNode
    ? "setTimeout(() => void redis.del(key), 500);"
    : "ctx.waitUntil(new Promise((r) => setTimeout(r, 500)).then(() => redis.del(key)));";
  return `// echo cache — ${label}. SWR + always-TTL+jitter + per-tenant key + delete-don't-update invalidation.
import { Redis } from "@upstash/redis";
const redis = Redis.fromEnv();

// ✅ the ONE key contract — reader + invalidator import the SAME function (O-13/S-06).
export function cacheKey(tenantId: string, id: string): string {
  if (!tenantId.trim()) throw new Error("no tenant id: every caller without one would share this entry");
  // Encode a ":" in the tenant id, or tenant "a:b" with id "c" shares the key of tenant "a" with id "b:c".
  return \`${keyPrefix}:\${tenantId.replace(/[%:]/g, encodeURIComponent)}:\${id}\`; // PER-TENANT — never leak across tenants
}

// ✅ always a TTL, and JITTER it — a fixed TTL across keys is a scheduled stampede (O-10/S-09).
function jitteredTtl(baseSec = 300): number {
  return baseSec + Math.floor(Math.random() * baseSec * 0.2); // ±20% spread
}

// ✅ stale-while-revalidate: serve stale instantly, refetch in the background (TOOL-MATRIX §3).
export async function readSWR(tenantId: string, id: string, fetchFresh: () => Promise<unknown>${ctxParam}) {
  const key = cacheKey(tenantId, id);
  const wrapped = await redis.get<{ v: unknown; soft: number }>(key);
  const now = Date.now();
  if (wrapped) {
    if (now < wrapped.soft) return wrapped.v;            // HIT (fresh)
    ${refetch}                    // STALE → serve stale, refetch in bg
    return wrapped.v;
  }
  return fill(key, fetchFresh);                          // MISS → fill
}

async function fill(key: string, fetchFresh: () => Promise<unknown>) {
  const v = await fetchFresh();
  const ttl = jitteredTtl();
  await redis.set(key, { v, soft: Date.now() + ttl * 0.5 * 1000 }, { ex: ttl });
  return v;
}
async function revalidate(key: string, fetchFresh: () => Promise<unknown>) {
  try { await fill(key, fetchFresh); } catch { /* keep serving stale on refetch failure */ }
}

// ✅ invalidate: DELETE (don't update), DB FIRST then DEL, in a finally (O-11/O-12).
export async function onWrite(tenantId: string, id: string, writeDb: () => Promise<void>${ctxParam}) {
  const key = cacheKey(tenantId, id);
  try { await writeDb(); }
  finally {
    const deleted = await redis.del(key);
    if (deleted === 0) console.warn("[cache] expected DEL returned 0 — prefix drift? (S-06)", key);
    ${secondDelete} // delayed double-delete closes the repopulate race (S-07)
  }
}`;
}

function emitLlmCache(runtime: string): string {
  // node:crypto is missing on the edge; Web Crypto gives the same hash there, but only async.
  const onNode = runtime === "node";
  const hashImport = onNode ? `import { createHash } from "node:crypto";\n` : "";
  const hash = onNode
    ? `  const h = createHash("sha256").update(opts.prompt).digest("hex").slice(0, 16);`
    : `  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(opts.prompt));
  const h = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);`;
  return `// echo cache llm — VERSION-KEYED on model + prompt-template + RAG-corpus (O-14/S-18). A stale LLM answer
// has NO error signature; version-keying means old entries simply never match after an upgrade (no DEL sweep).
import { Redis } from "@upstash/redis";
${hashImport}const redis = Redis.fromEnv();

// ✅ the key includes the tenant and EVERY external-state version — model, prompt-template, RAG-corpus (O-13/O-14).
export ${onNode ? "" : "async "}function llmCacheKey(opts: {
  tenantId: string;            // one fixed word, e.g. "public", only if the answer is the same for everyone
  modelVersion: string;        // e.g. "claude-opus-4-8"
  promptTemplateVersion: string;
  ragCorpusVersion: string;
  prompt: string;
}): ${onNode ? "string" : "Promise<string>"} {
  if (!opts.tenantId.trim()) throw new Error("no tenant id: every caller without one would share this answer");
${hash}
  // Encode a ":" in a part, or tenant "a:b" with model "c" shares the key of tenant "a" with model "b:c".
  const parts = [opts.tenantId, opts.modelVersion, opts.promptTemplateVersion, opts.ragCorpusVersion];
  return \`llm:\${parts.map((part) => part.replace(/[%:]/g, encodeURIComponent)).join(":")}:\${h}\`; // PER-TENANT
}

export async function cachedLlm(key: string, call: () => Promise<string>) {
  // wrapped in { v }: the client JSON-parses every reply, so a bare JSON answer would come back as an object.
  const hit = await redis.get<{ v: string }>(key);
  if (hit?.v !== undefined) return hit.v;                  // HIT (an old, unwrapped entry is a MISS)
  const fresh = await call();
  const ttl = 86400 + Math.floor(Math.random() * 3600);    // always-TTL + jitter (safety net, O-10)
  await redis.set(key, { v: fresh }, { ex: ttl });
  return fresh;
}
// After a model/template/corpus bump, NO pre-bump response is ever served — the key no longer matches (GT-10).`;
}

export function runCache(pattern: string, opts: { runtime?: string; json?: boolean } = {}): number {
  const isLlm = pattern.toLowerCase() === "llm";
  const runtime = opts.runtime ?? "node";
  const code = isLlm ? emitLlmCache(runtime) : emitGenericCache(pattern, runtime);
  const rationale = isLlm
    ? ["per-tenant key: one tenant never gets another's answer (O-13)", "version-key on model+prompt-template+RAG-corpus (O-14/S-18)", "always-TTL+jitter as the safety net (O-10)"]
    : [
        "stale-while-revalidate default (TOOL-MATRIX §3)",
        "always-TTL + JITTER — fixed TTL across keys is a scheduled stampede (O-10/S-09)",
        "per-tenant key via the ONE cacheKey() contract (O-13/S-06)",
        "delete-don't-update, DB-first-then-DEL, invalidate in finally, delayed-double-delete (O-11/O-12/S-07)",
      ];

  if (opts.json) {
    process.stdout.write(JSON.stringify({ pattern, runtime: opts.runtime ?? "node", code, rationale }, null, 2) + "\n");
    return 0;
  }
  process.stderr.write(
    chalk.bold(`echo cache — ${pattern} (${opts.runtime ?? "node"})\n`) +
      rationale.map((r) => chalk.dim(`  • ${r}`)).join("\n") + "\n\n",
  );
  process.stdout.write(code + "\n");
  return 0;
}
