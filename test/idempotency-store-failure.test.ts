/**
 * When the work succeeded but saving its response failed, the emitted idempotency code must still return the real
 * response, and a retry must not run the work again. Runs the code `echo idempotency` prints.
 */
import { describe, it, expect, vi } from "vitest";
import * as crypto from "node:crypto";
import ts from "typescript";
import { runIdempotency } from "../src/commands/idempotency.js";
import { capture } from "../src/eval/lib/capture.js";

type WithIdempotency = (req: Request, exec: () => Promise<Response>, identity: string) => Promise<Response>;

/** Compile the emitted code, wired to a store that takes the claim but fails every later write. */
function loadEmitted(): WithIdempotency {
  const store = new Map<string, string>();
  const redis = {
    set: async (key: string, value: string, opts: { nx?: boolean }) => {
      if (!opts.nx) throw new Error("redis unreachable");
      if (store.has(key)) return null;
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

describe("emitted idempotency code: the response cannot be saved", () => {
  it("returns the real response, and a retry does not charge again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const withIdempotency = loadEmitted();
      let runs = 0;
      const exec = async (): Promise<Response> => {
        runs += 1;
        return new Response("charged", { status: 200 });
      };
      const first = await withIdempotency(charge(), exec, "user-a");
      expect(first.status).toBe(200);
      expect(await first.text()).toBe("charged");
      expect((await withIdempotency(charge(), exec, "user-a")).status).toBe(409);
      expect(runs).toBe(1);
      expect(log).toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
