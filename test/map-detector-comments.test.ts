/**
 * The verdict comes from the code on a line, never from the words in its comment.
 */
import { describe, it, expect } from "vitest";
import { scanText } from "../src/lib/map-detector.ts";

const bugs = (code: string): number => scanText("route.ts", code).bugs.length;

describe("map-detector: comments do not decide the verdict", () => {
  it("flags a counter Map whose comment mentions a pool or ephemeralCache", () => {
    expect(bugs("const counts = new Map<string, number>(); // TODO: move to a shared pool")).toBe(1);
    expect(bugs("const counts = new Map(); // unlike ephemeralCache: this one is the counter")).toBe(1);
    expect(bugs("/* per user */ const counts = new Map();")).toBe(1);
  });

  it("does not flag a line that only talks about a Map", () => {
    expect(bugs("const redis = Redis.fromEnv(); // never a new Map() here")).toBe(0);
    expect(bugs("/** Never a new Map() here: state lives in Redis. */")).toBe(0);
  });

  it("gives the same verdict when the file has Windows line endings", () => {
    expect(bugs("const hits = new Map(); // TODO: move to a shared pool\r\nexport {};\r\n")).toBe(1);
    expect(bugs("const redis = Redis.fromEnv(); // never a new Map() here\r\nexport {};\r\n")).toBe(0);
  });

  it("does not flag a Map that is commented out", () => {
    expect(bugs("/*\nconst hits = new Map();\n*/\nconst redis = Redis.fromEnv();")).toBe(0);
  });

  it("flags a counter Map whatever the comment beside, before or inside its declaration says", () => {
    expect(bugs("const hits = new Map(); // not ephemeralCache: hits is the counter")).toBe(1);
    expect(bugs("export const hits: Map<string, Bucket> = // one per tenant\n  new Map();")).toBe(1);
    expect(bugs("export const hits: Map<string, Bucket> =\n  // one per tenant\n  new Map();")).toBe(1);
  });

  it("does not take a URL or a glob inside a string for a comment", () => {
    expect(bugs('const seen = track("https://example.com/*", new Map());')).toBe(1);
  });
});
