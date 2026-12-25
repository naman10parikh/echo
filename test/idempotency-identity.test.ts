/**
 * The client picks the Idempotency-Key, so two users can send the same one. The emitted code must never replay one
 * user's response to another. Runs the code `echo idempotency` prints, against an in-memory stand-in for Redis.
 */
import { describe, it, expect } from "vitest";
import * as crypto from "node:crypto";
import ts from "typescript";
import { runIdempotency } from "../src/commands/idempotency.js";
import { capture } from "../src/eval/lib/capture.js";

type WithIdempotency = (req: Request, exec: () => Promise<Response>, identity: string) => Promise<Response>;

/** Compile the emitted code and return its `withIdempotency`, wired to a fresh in-memory store. */
function loadEmitted(): WithIdempotency {
  const store = new Map<string, string>();
  const redis = {
    set: async (key: string, value: string, opts: { nx?: boolean }) => {
      if (opts.nx && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    get: async (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) : null),
  };
  const { code } = JSON.parse(capture(() => runIdempotency("POST /charge", { json: true })).code) as { code: string };
  const js = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {} as { withIdempotency: WithIdempotency };
  const load = (name: string): unknown => (name === "@upstash/redis" ? { Redis: { fromEnv: () => redis } } : crypto);
  new Function("exports", "require", js)(exports, load);
  return exports.withIdempotency;
}

const charge = (key: string): Request =>
  new Request("https://shop.test/charge", { method: "POST", headers: { "Idempotency-Key": key }, body: "amount=50" });

describe("emitted idempotency code: one user never sees another's response", () => {
  it("runs the request of a second user who sends the same key and body", async () => {
    const withIdempotency = loadEmitted();
    const a = await withIdempotency(charge("order-1"), async () => new Response("receipt of A"), "user-a");
    const b = await withIdempotency(charge("order-1"), async () => new Response("receipt of B"), "user-b");
    expect(await a.text()).toBe("receipt of A");
    expect(await b.text()).toBe("receipt of B");
  });

  it("still replays to the same user", async () => {
    const withIdempotency = loadEmitted();
    await withIdempotency(charge("order-1"), async () => new Response("first"), "user-a");
    const replay = await withIdempotency(charge("order-1"), async () => new Response("second"), "user-a");
    expect(await replay.text()).toBe("first");
  });
});
