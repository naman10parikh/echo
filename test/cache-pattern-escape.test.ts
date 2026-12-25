/**
 * `echo cache <pattern>` emits code. The pattern is free text, so it must stay text in that code.
 */
import { describe, it, expect } from "vitest";
import { runCache } from "../dist/commands/cache.js";
import { capture } from "../dist/eval/lib/capture.js";

/** Run the emitted `cacheKey` body for tenant "t" and id "1". */
function emittedKey(pattern: string): unknown {
  const { code } = JSON.parse(capture(() => runCache(pattern, { json: true })).stdout) as { code: string };
  const lines = code.split("\n");
  // The header comment stays on one line, so the import comes right after it.
  expect(lines[1]).toBe('import { Redis } from "@upstash/redis";');
  const body = lines.find((l) => l.includes("// PER-TENANT")) ?? "";
  return new Function("tenantId", "id", body)("t", "1");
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
});
