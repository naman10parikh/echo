/**
 * The emitted idempotency code must replay the ORIGINAL response (S-13), including its HTTP status.
 * Runs the code `echo idempotency` prints, against an in-memory stand-in for Redis.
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

const charge = (): Request =>
  new Request("https://shop.test/charge", { method: "POST", headers: { "Idempotency-Key": "k1" }, body: "amount=50" });

describe("emitted idempotency code: replay (S-13)", () => {
  it("replays a declined charge as declined, not as a 200, and does not run it again", async () => {
    const withIdempotency = loadEmitted();
    let runs = 0;
    const exec = async (): Promise<Response> => {
      runs += 1;
      return new Response("card declined", { status: 402 });
    };
    expect((await withIdempotency(charge(), exec, "user-a")).status).toBe(402);
    const replay = await withIdempotency(charge(), exec, "user-a");
    expect(replay.status).toBe(402);
    expect(await replay.text()).toBe("card declined");
    expect(runs).toBe(1);
  });

  it("replays an empty 204 as a 204, not as a conflict", async () => {
    const withIdempotency = loadEmitted();
    const exec = async (): Promise<Response> => new Response(null, { status: 204 });
    await withIdempotency(charge(), exec, "user-a");
    expect((await withIdempotency(charge(), exec, "user-a")).status).toBe(204);
  });
});
