/**
 * A formatter breaks a long Map declaration over several lines. It is still the P-01 bug.
 */
import { describe, it, expect } from "vitest";
import { scanText } from "../src/lib/map-detector.ts";

describe("map-detector: declarations that span lines", () => {
  it("flags a module-scope Map whose type arguments run over several lines", () => {
    const code = ["const buckets = new Map<", "  string,", "  { tokens: number; last: number }", ">();"].join("\n");
    expect(scanText("route.ts", code).bugs.map((b) => b.line)).toEqual([1]);
  });

  it("flags a module-scope Map built on the line after the equals sign", () => {
    const code = ["export const buckets: Map<string, Bucket> =", "  new Map();"].join("\n");
    expect(scanText("route.ts", code).bugs.map((b) => b.line)).toEqual([2]);
  });

  it("still leaves the same shapes alone inside a function", () => {
    const code = [
      "function handler() {",
      "  const a = new Map<",
      "    string,",
      "    number",
      "  >();",
      "  const b: Map<string, number> =",
      "    new Map();",
      "}",
    ].join("\n");
    expect(scanText("route.ts", code).bugs).toEqual([]);
  });
});
