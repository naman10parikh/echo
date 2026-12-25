/**
 * Runs the code `echo cache llm` really emits, over the real @upstash/redis client with an in-memory requester.
 * A cache hit must return the same string the miss returned, also when the model answer is itself JSON.
 */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import ts from "typescript";
import { Redis } from "@upstash/redis";
import { runCache } from "../dist/commands/cache.js";
import { capture } from "../dist/eval/lib/capture.js";

type CachedLlm = (key: string, call: () => Promise<string>) => Promise<string>;

/** Compile the emitted TypeScript and return its cachedLlm(), wired to an in-memory Redis. */
function loadEmitted(data = new Map<string, unknown>()): CachedLlm {
  const request = async (req: { body?: unknown }) => {
    const [cmd, key, value] = req.body as [string, string, unknown];
    if (cmd.toLowerCase() === "set") {
      data.set(key, value);
      return { result: "OK" };
    }
    return { result: data.get(key) ?? null };
  };
  const redis = new Redis({ request } as never);
  const js = ts.transpileModule(capture(() => runCache("llm")).code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const fakeRequire = (name: string) =>
    name === "@upstash/redis" ? { Redis: { fromEnv: () => redis } } : { createHash };
  const exports: { cachedLlm?: CachedLlm } = {};
  new Function("require", "exports", js)(fakeRequire, exports);
  return exports.cachedLlm!;
}

describe("cache llm: the emitted code", () => {
  it.each(['{"ok":true}', "[1,2]", "42", "null", "plain text"])("a hit returns the same string as the miss: %s", async (answer) => {
    const cachedLlm = loadEmitted();
    let calls = 0;
    const call = async () => {
      calls += 1;
      return answer;
    };
    expect(await cachedLlm("k", call)).toBe(answer); // MISS
    expect(await cachedLlm("k", call)).toBe(answer); // HIT
    expect(calls).toBe(1);
  });

  it.each(['{"ok":true}', "plain text"])("an entry stored bare by older emitted code is a miss, not undefined: %s", async (old) => {
    const cachedLlm = loadEmitted(new Map<string, unknown>([["k", old]]));
    expect(await cachedLlm("k", async () => "fresh")).toBe("fresh");
  });
});
