/**
 * The emitted single-flight code must reach the origin ONCE under a cold-cache burst (O-15/S-04), also when the
 * fill is slow or fails. Runs the code `echo stampede expensive` prints, against an in-memory stand-in for Redis.
 */
import { describe, it, expect } from "vitest";
import * as crypto from "node:crypto";
import ts from "typescript";
import { runStampede } from "../src/commands/stampede.js";
import { capture } from "../src/eval/lib/capture.js";

type SingleFlight = <T>(key: string, fetchOrigin: () => Promise<T>, cacheGet: () => Promise<T | null>) => Promise<T>;

/** Compile the emitted code and return its `singleFlight`, wired to a fresh in-memory lock store. */
function loadEmitted(): SingleFlight {
  const locks = new Map<string, string>();
  const redis = {
    set: async (key: string, token: string) => {
      if (locks.has(key)) return null;
      locks.set(key, token);
      return "OK";
    },
    get: async (key: string) => locks.get(key) ?? null,
    eval: async (lua: string, [key]: string[], [token]: string[]) => {
      if (locks.get(key!) !== token) return 0;
      if (lua.includes('"failed"')) locks.set(key!, "failed");
      else locks.delete(key!);
      return 1;
    },
  };
  const { code } = JSON.parse(capture(() => runStampede("expensive", { json: true })).code) as { code: string };
  const js = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {} as { singleFlight: SingleFlight };
  const load = (name: string): unknown => (name === "@upstash/redis" ? { Redis: { fromEnv: () => redis } } : crypto);
  new Function("exports", "require", js)(exports, load);
  return exports.singleFlight;
}

describe("emitted single-flight code (O-15/S-04)", () => {
  it("queries a slow origin once for 10 concurrent cold-cache callers", async () => {
    const singleFlight = loadEmitted();
    let cached: string | null = null;
    let originCalls = 0;
    const fetchOrigin = async (): Promise<string> => {
      originCalls += 1;
      await new Promise((r) => setTimeout(r, 400)); // slower than one wait of the callers that lost the lock
      cached = "fresh";
      return "fresh";
    };
    const results = await Promise.all(
      Array.from({ length: 10 }, () => singleFlight("report", fetchOrigin, async () => cached)),
    );
    expect(results).toEqual(Array(10).fill("fresh"));
    expect(originCalls).toBe(1);
  });

  it("asks an origin that fails once for 10 callers, and fails them all then", async () => {
    const singleFlight = loadEmitted();
    let originCalls = 0;
    const fetchOrigin = async (): Promise<string> => {
      originCalls += 1;
      await new Promise((r) => setTimeout(r, 200));
      throw new Error("the origin is down");
    };
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => singleFlight("report", fetchOrigin, async () => null)),
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill("rejected"));
    expect(originCalls).toBe(1);
  });
});
