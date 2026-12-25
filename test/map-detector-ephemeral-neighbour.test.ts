/** A legit ephemeralCache Map must not excuse a separate counter Map on the line next to it (P-01 vs P-02). */
import { describe, it, expect } from "vitest";
import { scanText } from "../src/lib/map-detector.js";

const COUNTER = "const counts = new Map();";
const LIMITER = "const rl = new Ratelimit({ redis, limiter, ephemeralCache: new Map() });";

describe("map-detector: a counter next to an ephemeralCache line", () => {
  it("flags the counter above or below the limiter and still passes the ephemeralCache Map", () => {
    const above = scanText("route.ts", `${COUNTER}\n${LIMITER}`);
    expect(above.bugs.map((b) => b.line)).toEqual([1]);
    expect(above.okMaps.map((m) => m.line)).toEqual([2]);

    const below = scanText("route.ts", `${LIMITER}\n${COUNTER}`);
    expect(below.bugs.map((b) => b.line)).toEqual([2]);
  });

  it("still passes a Map that the next line hands over as ephemeralCache", () => {
    const code = "const cache = new Map();\nconst rl = new Ratelimit({ redis, limiter, ephemeralCache: cache });";
    expect(scanText("route.ts", code).bugs).toHaveLength(0);
  });
});
