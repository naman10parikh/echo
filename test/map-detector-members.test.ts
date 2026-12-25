/**
 * The detector's two exceptions to "indented means local": a static class field, and a Map inside a module-scope
 * declaration that spans lines. Both live as long as the process, so both are P-01.
 */
import { describe, it, expect } from "vitest";
import { scanText } from "../src/lib/map-detector.ts";

const bugLines = (code: string): number[] => scanText("route.ts", code).bugs.map((b) => b.line);

describe("map-detector: indented Maps that outlive a request", () => {
  it.each([
    ["static field", "class Limiter {\n  private static hits = new Map<string, number>();\n}"],
    ["typed static readonly field", "class Limiter {\n  static readonly hits: Map<string, () => void> = new Map();\n}"],
    ["wrapped const", "export const cache = wrap(\n  new Map(),\n);"],
    ["object member", "const state = {\n  counts: new Map<string, number>(),\n};"],
  ])("flags a %s", (_name, code) => {
    expect(bugLines(code)).toEqual([2]);
  });

  it.each([
    ["instance field", "class Job {\n  seen = new Set<string>();\n}"],
    ["static method", "class Job {\n  static make() { return new Map(); }\n}"],
    ["static factory field", "class Job {\n  static make = () => new Map();\n}"],
    ["function body", "export async function POST(\n  req: Request,\n) {\n  const local = new Map();\n}"],
    ["arrow handler", "export const POST = withAuth(async (req) => {\n  const local = new Map();\n});"],
    ["arrow default parameter", "const walk = (\n  node: Node,\n  seen: Set<Node> = new Set(),\n): void => {};"],
    ["method default parameter", "const api = {\n  walk(seen = new Set()) {},\n};"],
    ["object method", "const api = {\n  get() {\n    const local = new Map();\n  },\n};"],
    ["text in a string", 'const rows = [\n  { code: "const counts = new Map()" },\n];'],
    ["pool option", "const pool = createPool({\n  types: new Map(),\n});"],
    [
      "static deny list passed as ephemeralCache",
      "class L {\n  static deny = new Map();\n  rl = new Ratelimit({ redis, ephemeralCache: L.deny });\n}",
    ],
    [
      "wrapped deny list passed as ephemeralCache",
      "const deny = wrap(\n  new Map(),\n);\nconst rl = new Ratelimit({ redis, ephemeralCache: deny });",
    ],
  ])("does not flag a %s", (_name, code) => {
    expect(bugLines(code)).toEqual([]);
  });
});
