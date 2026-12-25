/**
 * The one legit module-scope Map is the one passed to the limiter as `ephemeralCache`, wherever it is declared.
 * A counter that only sits next to the limiter is still the P-01 bug.
 */
import { describe, it, expect } from "vitest";
import { scanText } from "../src/lib/map-detector.ts";

describe("map-detector: ephemeralCache is matched by name, not by distance", () => {
  it("flags the counter beside the limiter and passes the Map the limiter takes", () => {
    const res = scanText(
      "route.ts",
      [
        "const cache = new Map();",
        "const hits = new Map<string, number>();",
        "const ratelimit = new Ratelimit({ redis, ephemeralCache: cache });",
      ].join("\n"),
    );
    expect(res.bugs.map((b) => b.line)).toEqual([2]);
    expect(res.okMaps.map((m) => m.line)).toEqual([1]);
  });

  it("passes a named or shorthand ephemeralCache Map declared lines above a multi-line limiter", () => {
    const named = ["const cache = new Map();", "", "const rl = new Ratelimit({", "  redis,", "  ephemeralCache: cache,", "});"];
    expect(scanText("route.ts", named.join("\n")).bugs).toEqual([]);
    const shorthand = ["const ephemeralCache = new Map();", "", "const rl = new Ratelimit({ redis, ephemeralCache });"];
    expect(scanText("route.ts", shorthand.join("\n")).bugs).toEqual([]);
  });
});
