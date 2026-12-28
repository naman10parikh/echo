/**
 * `echo cache`, `echo limiter` and `echo idempotency` emit code. The pattern or endpoint is free text, so it must stay
 * text in that code.
 */
import { describe, it, expect } from "vitest";
import ts from "typescript";
import { runCache } from "../dist/commands/cache.js";
import { runIdempotency } from "../dist/commands/idempotency.js";
import { runLimiter } from "../dist/commands/limiter.js";
import { capture } from "../dist/eval/lib/capture.js";

/** Run the emitted `cacheKey` body. */
function emittedKey(pattern: string, tenantId = "t", id = "1"): unknown {
  const { code } = JSON.parse(capture(() => runCache(pattern, { json: true })).stdout) as { code: string };
  const lines = code.split("\n");
  // The header comment stays on one line, so the import comes right after it.
  expect(lines[1]).toBe('import { Redis } from "@upstash/redis";');
  const body = lines.find((l) => l.includes("// PER-TENANT")) ?? "";
  return new Function("tenantId", "id", body)(tenantId, id);
}

describe("echo cache: the pattern stays text in the emitted code", () => {
  it.each([
    ["profile", "profile:t:1"],
    ["users/${userId}", "users/${userId}:t:1"],
    ["a`b", "a`b:t:1"],
    ["a\\b", "a\\b:t:1"],
    ["list\nprocess.exit(1)", "list process.exit(1):t:1"],
  ])("%j", (pattern, key) => {
    expect(emittedKey(pattern)).toBe(key);
  });

  it("does not let a colon in a tenant id give two tenants one key", () => {
    expect(emittedKey("orders", "acme:users", "1")).not.toBe(emittedKey("orders", "acme", "users:1"));
  });
});

/** Load the emitted code with stand-ins for its imports. Returns the options its limiter was built with, if it has one. */
function load(run: () => number): { prefix?: string } {
  let options: { prefix?: string } = {};
  class Ratelimit {
    static slidingWindow = (): null => null;
    constructor(given: { prefix?: string }) {
      options = given;
    }
  }
  const { code } = JSON.parse(capture(run).stdout) as { code: string };
  const js = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  new Function("exports", "require", js)({}, () => ({ Ratelimit, Redis: { fromEnv: () => null } }));
  return options;
}

describe("echo limiter and echo idempotency: the endpoint stays text in the emitted code", () => {
  it.each(['GET /search?q="shoes"', "files\\", "POST /pay\nthrow new Error('the endpoint ran as code') //"])("%j", (endpoint) => {
    expect(load(() => runLimiter(endpoint, { json: true })).prefix).toBe("rl:" + endpoint.replace("\n", " "));
    expect(load(() => runIdempotency(endpoint, { json: true }))).toEqual({});
  });
});
