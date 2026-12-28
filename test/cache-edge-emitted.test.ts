/**
 * Runs the code `echo cache --runtime edge` really emits. The edge drops loose promises when the response returns and
 * has no node:crypto, so background work must go through ctx.waitUntil and the hash through Web Crypto.
 */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import ts from "typescript";
import { runCache } from "../dist/commands/cache.js";
import { capture } from "../dist/eval/lib/capture.js";

type Emitted = Record<string, (...args: unknown[]) => Promise<unknown>>;

/** Compile the emitted edge code over a stand-in Redis. Any import but @upstash/redis fails, as on the edge. */
function loadEdge(pattern: string, redis: object): Emitted {
  const js = ts.transpileModule(capture(() => runCache(pattern, { runtime: "edge" })).code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const edgeRequire = (name: string) => {
    if (name !== "@upstash/redis") throw new Error(`not available on the edge: ${name}`);
    return { Redis: { fromEnv: () => redis } };
  };
  const exports: Emitted = {};
  new Function("require", "exports", js)(edgeRequire, exports);
  return exports;
}

/** A ctx that records what the platform was asked to keep alive. */
function makeCtx() {
  const pending: Promise<unknown>[] = [];
  return { pending, waitUntil: (p: Promise<unknown>) => void pending.push(p) };
}

describe("cache --runtime edge: the emitted code", () => {
  it("a stale read hands its background refetch to waitUntil", async () => {
    const written: unknown[] = [];
    const { readSWR } = loadEdge("profile", {
      get: async () => ({ v: "old", soft: 0 }),
      set: async (_key: string, value: { v: unknown }) => void written.push(value.v),
    });
    const ctx = makeCtx();
    expect(await readSWR!("t", "1", async () => "new", ctx)).toBe("old");
    expect(ctx.pending).toHaveLength(1);
    await Promise.all(ctx.pending);
    expect(written).toEqual(["new"]);
  });

  it("a write hands its second delete to waitUntil", async () => {
    let deletes = 0;
    const { onWrite } = loadEdge("profile", { del: async () => (deletes += 1) });
    const ctx = makeCtx();
    await onWrite!("t", "1", async () => undefined, ctx);
    expect(deletes).toBe(1);
    expect(ctx.pending).toHaveLength(1);
    await Promise.all(ctx.pending);
    expect(deletes).toBe(2);
  });

  it("the llm key needs no Node module and equals the Node key", async () => {
    const { llmCacheKey } = loadEdge("llm", {});
    const h = createHash("sha256").update("hi").digest("hex").slice(0, 16);
    const key = await llmCacheKey!({ tenantId: "t", modelVersion: "m", promptTemplateVersion: "p", ragCorpusVersion: "r", prompt: "hi" });
    expect(key).toBe(`llm:t:m:p:r:${h}`);
  });
});
