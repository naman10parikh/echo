/**
 * `echo key` prints a key and the function that builds it. The two must agree, and two ids must never share a key (O-13).
 */
import { describe, it, expect } from "vitest";
import ts from "typescript";
import { echoKey, runKey } from "../src/commands/key.js";
import { capture } from "../src/eval/lib/capture.js";

/** Compile the `cacheKey` that `echo key` prints. */
function loadPrinted(): (entity: string, id: string) => string {
  const { code } = capture(() => runKey("user", "1"));
  const js = ts.transpileModule(code.slice(code.indexOf("export function cacheKey")), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {} as { cacheKey: (entity: string, id: string) => string };
  new Function("exports", js)(exports);
  return exports.cacheKey;
}

describe("echo key: one contract", () => {
  it.each([
    ["User", "123"],
    ["user", "a+b@x.com"],
    ["user", "org/7"],
    [" user ", " 42 "],
    ["user", "tenant:9"],
    ["org:team", "7"],
    ["user", "Zoe \u{d83d}"], // an emoji cut in half
  ])("the printed key and the printed function agree for '%s' / '%s'", (entity, id) => {
    expect(loadPrinted()(entity, id)).toBe(echoKey(entity, id));
  });

  it("gives different ids different keys", () => {
    expect(echoKey("user", "a+b@x.com")).not.toBe(echoKey("user", "ab@x.com"));
  });

  it("gives a name cut in the middle of an emoji a key of its own", () => {
    expect(echoKey("user", "Zoe \u{d83d}")).toBe("user:Zoe%20%ud83d");
    expect(echoKey("user", "Zoe \u{d83e}")).not.toBe(echoKey("user", "Zoe \u{d83d}"));
  });

  it("does not let a colon in the entity collide with a colon in the id", () => {
    expect(echoKey("a:b", "c")).not.toBe(echoKey("a", "b:c"));
  });

  it.each([
    ["user", ""],
    ["user", " \n "],
    ["", "42"],
    [" ", "42"],
  ])("refuses an empty part, which would give every caller without one the same key: '%s' / '%s'", (entity, id) => {
    expect(() => echoKey(entity, id)).toThrow(/empty/);
    expect(() => loadPrinted()(entity, id)).toThrow(/empty/);
    for (const json of [false, true]) {
      const { rc, stdout, stderr } = capture(() => runKey(entity, id, { json }));
      expect([rc, stdout]).toEqual([1, ""]);
      expect(stderr).toContain("empty");
    }
  });

  it("leaves a plain id as it was", () => {
    expect(echoKey("User", "123")).toBe("user:123");
    expect(echoKey("user", "tenant:9")).toBe("user:tenant:9");
  });
});
