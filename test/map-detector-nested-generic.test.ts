/** The detector must see a source-of-truth Map whose type argument is itself generic (P-01, S-04). */
import { describe, it, expect } from "vitest";
import { scanText } from "../src/lib/map-detector.js";

describe("map-detector: nested type arguments (P-01)", () => {
  it.each([
    "const inFlight = new Map<string, Promise<unknown>>();",
    "const hits = new Map<string, Array<number>>();",
    "const byTenant = new Map<string, Map<string, number>>();",
  ])("flags %s", (code) => {
    expect(scanText("route.ts", code).bugs).toHaveLength(1);
  });

  it("still passes a request-local Map and the ephemeralCache Map", () => {
    const code = [
      "const rl = new Ratelimit({ redis, limiter, ephemeralCache: new Map<string, number>() });",
      "",
      "export async function POST() {",
      "  const local = new Map<string, Promise<unknown>>();",
      "}",
    ].join("\n");
    expect(scanText("route.ts", code).bugs).toHaveLength(0);
  });
});
