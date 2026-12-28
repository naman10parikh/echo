/**
 * Three rules that must hold for any input, each tried on 1,500 generated ones: the bill, the keys echo builds, and the
 * verdict of the audit. The generator is seeded, so a failure repeats, and its message shows the input that broke the rule.
 */
import { describe, it, expect } from "vitest";
import { runCache } from "../src/commands/cache.js";
import { computeCost } from "../src/commands/cost.js";
import { echoKey } from "../src/commands/key.js";
import { runLimiter } from "../src/commands/limiter.js";
import { capture } from "../src/eval/lib/capture.js";
import { scanText } from "../src/lib/map-detector.js";

let seed = 0;
/** The next number from 0 up to 1 (mulberry32). */
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];

/** Check a rule on 1,500 inputs. When it breaks, or the code under test throws, the error shows the input. */
function forAll<T>(make: () => T, check: (input: T) => void): void {
  seed = 20261227;
  for (let n = 0; n < 1500; n++) {
    const input = make();
    try {
      check(input);
    } catch (err) {
      throw new Error("rule broken by " + JSON.stringify(input) + "\n" + String(err));
    }
  }
}

// Text as a caller may send it: empty, very long, other alphabets, half an emoji, separators, quotes, line breaks.
const PIECES = ["a", "B", "7", " ", ":", "%", "%u", "+", "@", "/", ".", '"', "'", "`", "\\", "${x}", "\n", "\r\n", "\u{2028}"]
  .concat(["é", "İ", "日本", "नमस्ते", "😀", "\u{d83d}", "\u{de00}", "\0", "*/", "login", "x".repeat(3000)]);
const text = (): string => Array.from({ length: Math.floor(random() * 6) }, () => pick(PIECES)).join("");

const ALGOS = ["fixed", "sliding", "token-bucket", "SLIDING", "gcra", "", "constructor", "__proto__", "toString"];
const amount = (): number => pick([0, 1, 0.5, 1e-9, 1e15, random() * 100, random() * 1e6, -1, random() * -1e6]);

// Code, and the line in it that keeps a Map at module scope as the source of truth (0: no line does).
const BLOCKS: readonly (readonly [string, number])[] = [
  ["const hits = new Map();", 1],
  ["export const hits: Map<string, Bucket> =\n  new Map();", 2],
  ["const hits = wrap(\n  new Map<string, Promise<void>>(),\n);", 2],
  ["class Limiter {\n  private static hits = new Map();\n}", 2],
  ["let counts = {};", 1],
  ["const deny = new Map();\nconst rl = new Ratelimit({ redis, ephemeralCache: deny });", 0],
  ["const rl = new Ratelimit({\n  redis,\n  ephemeralCache: new Map(),\n});", 0],
  ["export async function POST() {\n  const local = new Map();\n}", 0],
  ['const db = new Pool({ types: new Map() });\nconst url = "https://x.test/*";', 0],
];
const WORDS = ["move to a shared pool", "not ephemeralCache: hits is the counter", "never a new Map() here", "const old = new Map();"]
  .concat(["don't", "https://x.test", "a = b", "x => {", "😀", ""]);
const comment = (indent: string, words: string): string[] =>
  pick([[indent + "// " + words], [indent + "/* " + words + " */"], ["/**", " * " + words, " */"], ["/*", words, "*/"]]);

describe("rules that hold for any input", () => {
  it("money: the bill is a number, never falls when traffic, regions or analytics rise, and names a number it changed", () => {
    forAll(
      () => {
        const low = { algo: pick([text(), pick(ALGOS)]), rps: amount(), regions: pick([0, 1, 3, 40, -2, 0.5]), analytics: random() < 0.5 };
        const more = { rps: low.rps + Math.abs(amount()), regions: low.regions + pick([0, 1, 5]), analytics: low.analytics || random() < 0.5 };
        return { low, high: { ...low, ...more } };
      },
      ({ low, high }) => {
        const [a, b] = [computeCost(low), computeCost(high)];
        expect([a.cmdsPerReq, a.monthlyUSD].every((n) => Number.isFinite(n) && n >= 0)).toBe(true);
        expect(b.cmdsPerReq).toBeGreaterThanOrEqual(a.cmdsPerReq);
        expect(b.monthlyUSD).toBeGreaterThanOrEqual(a.monthlyUSD);
        expect(a.notes.filter((note) => note.includes("clamped"))).toHaveLength(Number(low.rps < 0) + Number(low.regions < 0));
      },
    );
  });

  it("keys: a key reads back to the text it was built from, so two callers never share one, and an empty part is refused", () => {
    const printed = (run: () => number): string[] => (JSON.parse(capture(run).stdout) as { code: string }).code.split(/[\n\r\u{2028}]/u);
    const undo = (part: string): string =>
      decodeURIComponent(part.replace(/%u([0-9a-f]{4})/g, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))));
    const body = printed(() => runCache("orders", { json: true })).find((line) => line.includes("// PER-TENANT")) ?? "";
    const tenantKey = new Function("tenantId", "id", body) as (tenantId: string, id: string) => string;
    const inputs = () => ({ owner: text(), id: text() });
    forAll(inputs, ({ owner, id }) => {
      if (owner.trim() && id.trim()) {
        const [entity, ...rest] = echoKey(owner, id).split(":");
        expect([undo(entity), undo(rest.join(":"))]).toEqual([owner.trim().toLowerCase(), id.trim()]);
      } else {
        expect(() => echoKey(owner, id)).toThrow("empty");
      }
      const [, tenant, ...tail] = tenantKey(owner, id).split(":");
      expect([undo(tenant), tail.join(":")]).toEqual([owner, id]);
      // In a printed limiter the name is one comment and one string (a line break becomes a space), never code.
      const lines = printed(() => runLimiter(owner, { json: true }));
      expect(lines[1]).toBe('import { Ratelimit } from "@upstash/ratelimit";');
      const prefix = JSON.stringify("rl:" + owner.replace(/[\r\n\u{2028}]+/gu, " "));
      expect(lines).toContain("  prefix: " + prefix + ",");
    });
  });

  it("audit: a Map kept at module scope is reported on its line and nothing else is, whatever the comments and line endings", () => {
    const makeFile = () => {
      const lines: string[] = [];
      const bugs: number[] = [];
      for (let blocks = pick([0, 1, 1, 2, 3, 12]); blocks > 0; blocks--) {
        const [code, bug] = pick(BLOCKS);
        code.split("\n").forEach((line, i) => {
          if (random() < 0.2) lines.push(...comment(line.startsWith(" ") ? "  " : "", pick(WORDS)));
          lines.push(random() < 0.3 ? line + " // " + pick(WORDS) : line);
          if (i + 1 === bug) bugs.push(lines.length);
        });
      }
      return { file: lines.join(pick(["\n", "\r\n", "\r"])), bugs };
    };
    forAll(makeFile, ({ file, bugs }) => expect(scanText("app/api/x/route.ts", file).bugs.map((b) => b.line)).toEqual(bugs));
  });
});
