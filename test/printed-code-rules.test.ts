/**
 * Rules for the code that echo prints, each tried on 1,000 generated cases. A person pastes that code into an app, so it
 * runs here as printed, with stand-ins for Redis, the clock and the origin. The generator is seeded: a failure repeats,
 * and its message shows the case.
 */
import { describe, it, expect } from "vitest";
import * as crypto from "node:crypto";
import ts from "typescript";
import { runCache } from "../src/commands/cache.js";
import { runIdempotency } from "../src/commands/idempotency.js";
import { runLimiter } from "../src/commands/limiter.js";
import { runStampede } from "../src/commands/stampede.js";
import { capture } from "../src/eval/lib/capture.js";

let seed = 0;
/** The next number from 0 up to 1 (mulberry32). */
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;

async function forAll<T>(make: () => T, check: (input: T) => Promise<void>): Promise<void> {
  seed = 20261228;
  for (let n = 0; n < 1000; n++) {
    const input = make();
    await check(input).catch((err) => {
      throw new Error("rule broken by " + JSON.stringify(input) + "\n" + String(err));
    });
  }
}

/** The code that a command prints, compiled once. Call it with what it finds around it: its imports, then `globals`. */
function printed<T>(run: () => number, ...globals: string[]): (imports: object, ...around: unknown[]) => T {
  const { code } = JSON.parse(capture(run).code) as { code: string };
  const { outputText } = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const load = new Function("exports", "require", ...globals, outputText);
  return (imports, ...around) => {
    const exports = {} as T;
    load(exports, () => imports, ...around);
    return exports;
  };
}

type SingleFlight = (key: string, fetchOrigin: () => Promise<string>, cacheGet: () => Promise<string | null>) => Promise<string>;
const stampede = printed<{ singleFlight: SingleFlight }>(() => runStampede("expensive", { json: true }), "setTimeout", "setInterval", "clearInterval", "Date", "Math");

/** Each caller is an instance of its own. It starts at `start`, and stops for good at `dies`. All times are in ms. */
interface Burst {
  readonly origin: "answers" | "fails" | "stores nothing";
  readonly fill: number;
  readonly delay: number; // to Redis
  readonly callers: readonly { readonly start: number; readonly dies: number }[];
}

/**
 * Run a burst on a clock of its own. Returns what the callers get, how many that live get neither a value nor an error,
 * the longest wait, and how many calls to the origin were needless: it had answered, it was being asked, or it had just
 * failed for a caller this one waited for.
 */
async function runBurst({ origin, fill, delay, callers }: Burst): Promise<{ answers: string[]; unanswered: number; longest: number; needless: number }> {
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  const locks = new Map<string, { token: string; until: number }>();
  let cached: string | null = null;
  let asking: { readonly dies: number } | null = null; // the caller that waits for the origin
  let failed = 0; // when the origin last failed for a caller that lived to say so
  let needless = 0;
  let ended = 0;
  let longest = 0;
  const answers: string[] = [];

  callers.forEach(({ start, dies }, me) => {
    const at = (time: number, run: () => void): void => void timers.push({ at: time, run: () => (now < dies ? run() : undefined) });
    const wait = (ms: number): Promise<void> => new Promise((r) => at(now + ms, r));
    const over = <T>(ask: () => T): Promise<T> => wait(delay).then(ask);
    const held = (key: string) => (locks.get(key)?.until ?? 0) > now;
    const redis = {
      set: (key: string, token: string, { ex }: { ex: number }) =>
        over(() => (held(key) ? null : (locks.set(key, { token, until: now + ex * 1000 }), "OK"))),
      get: (key: string) => over(() => (held(key) ? locks.get(key)!.token : null)),
      eval: (lua: string, [key]: string[], [token, ttl]: [string, number?]) =>
        over(() => {
          if (!held(key!) || locks.get(key!)!.token !== token) return 0;
          const mark = /"SET", KEYS\[1\], "(\w+)", "EX", (\d+)/.exec(lua);
          if (mark) locks.set(key!, { token: mark[1]!, until: now + Number(mark[2]) * 1000 });
          else if (lua.includes("EXPIRE")) locks.set(key!, { token, until: now + ttl! * 1000 });
          else locks.delete(key!);
          return 1;
        }),
    };
    const stopped = new Set<object>();
    const every = (run: () => void, ms: number): object => {
      const id = {};
      const again = (): void => at(now + ms, () => (stopped.has(id) ? undefined : (run(), again())));
      again();
      return id;
    };
    const { singleFlight } = stampede(
      { Redis: { fromEnv: () => redis }, randomUUID: () => "caller " + me },
      (run: () => void, ms: number) => at(now + ms, run), every, (id: object) => stopped.add(id),
      { now: () => now }, Object.assign(Object.create(Math) as Math, { random }),
    );
    const fetchOrigin = async (): Promise<string> => {
      if (cached !== null || (asking && now < asking.dies) || start < failed) needless++;
      asking = callers[me]!;
      await wait(fill);
      asking = null;
      if (origin === "fails") {
        if (now + delay < dies) failed = now;
        throw new Error("the origin is down");
      }
      const answer = "answer of " + me;
      if (origin === "answers") cached = answer;
      return answer;
    };
    const end = (): void => {
      if (dies === Infinity) ended++;
      longest = Math.max(longest, now - start);
    };
    at(start, () => void singleFlight("report", fetchOrigin, () => over(() => cached)).then((answer) => (answers.push(answer), end()), end));
  });

  const alive = callers.filter(({ dies }) => dies === Infinity).length;
  while (ended < alive && now < 600_000) {
    const next = timers.reduce((a, b) => (b.at < a.at ? b : a));
    timers = timers.filter((timer) => timer !== next);
    now = next.at;
    next.run();
    for (let turn = 0; turn < 20; turn++) await null; // let every promise go as far as it can before the clock moves
  }
  return { answers, unanswered: alive - ended, longest, needless };
}

// Text as an app may have it for a caller: nothing, blanks, the separators of a key, other alphabets.
const NAMES = ["", " ", "a", "b", "a:b", "b:c", ":", "%", "%3A", "a%3Ab", "acme", "Acme", "日本", "org/7", "undefined"];
const name = (): string => pick(NAMES) + (random() < 0.2 ? pick(NAMES) : "");

/** Redis in memory, as far as the printed code uses it. */
function memory() {
  const data = new Map<string, unknown>();
  return {
    get: async (key: string) => data.get(key) ?? null,
    set: async (key: string, value: unknown, { nx }: { nx?: boolean }) => {
      if (nx && data.has(key)) return null;
      data.set(key, typeof value === "string" ? JSON.parse(value) : value);
      return "OK";
    },
  };
}
const imports = (redis: object): object => ({ ...crypto, Redis: { fromEnv: () => redis } });

describe("rules for the code that echo prints", { timeout: 60_000 }, () => {
  const burst = (origin: Burst["origin"]) => (): Burst => {
    const fill = pick([0, 40, 900, 4_800, 5_500, 7_000, 12_000]) * (0.8 + random() * 0.4);
    const caller = () => ({ start: random() * pick([0, 200, 8_000]), dies: random() < 0.15 ? random() * 15_000 : Infinity });
    return { origin, fill, delay: random() * 50, callers: Array.from({ length: 1 + Math.floor(random() * 6) }, caller) };
  };

  it("stampede: the origin is asked once, however slow it is, and once more only for a caller that died on the way", async () => {
    await forAll(burst("answers"), async (input) => {
      const { answers, unanswered, needless } = await runBurst(input);
      expect({ unanswered, needless }).toEqual({ unanswered: 0, needless: 0 });
      expect(new Set(answers).size).toBeLessThanOrEqual(1);
    });
  });

  it("stampede: when the origin fails, all who wait fail with it, and none of them asks it again", async () => {
    await forAll(burst("fails"), async (input) => {
      const { answers, unanswered, needless } = await runBurst(input);
      expect({ unanswered, needless }).toEqual({ unanswered: 0, needless: 0 });
      expect(answers).toEqual([]);
    });
  });

  it("stampede: when the origin's answer is never stored, nobody waits longer than a minute and one more call", async () => {
    await forAll(burst("stores nothing"), async (input) => {
      const { unanswered, longest } = await runBurst(input);
      expect(unanswered).toBe(0);
      expect(longest).toBeLessThan(60_000 + input.fill + 1_000);
    });
  });

  it("callers: one never gets what the code keeps for another, and one without a name is refused", async () => {
    const orders = printed<Record<"readSWR", (tenant: string, id: string, fresh: () => Promise<string>) => Promise<string>>>(() => runCache("orders", { json: true }));
    const llm = printed<{ llmCacheKey: (call: object) => string; cachedLlm: (key: string, call: () => Promise<string>) => Promise<string> }>(() => runCache("llm", { json: true }));
    const charge = printed<{ withIdempotency: (req: Request, exec: () => Promise<Response>, who: string) => Promise<Response> }>(() => runIdempotency("POST /charge", { json: true }));
    const request = (): Request => new Request("https://shop.test/charge", { method: "POST", headers: { "Idempotency-Key": "order-1" }, body: "amount=50" });

    const caller = () => ({ tenantId: name(), modelVersion: pick(["m", "m:0", "b:c"]), promptTemplateVersion: pick(["1", "0:1"]), ragCorpusVersion: "r", prompt: "what do I owe?" });
    await forAll(() => [caller(), caller()] as const, async (both) => {
      const code = { ...orders(imports(memory())), ...llm(imports(memory())), ...charge(imports(memory())) };
      const same = both[0].tenantId === both[1].tenantId;
      for (const [n, call] of both.entries()) {
        const mine = async (): Promise<string> => "for caller " + n;
        const ways = [
          () => code.readSWR(call.tenantId, "1", mine),
          async () => code.cachedLlm(code.llmCacheKey(call), mine),
          async () => {
            const res = await code.withIdempotency(request(), async () => new Response(await mine()), call.tenantId);
            if (!res.ok) throw new Error("refused");
            return res.text();
          },
        ];
        for (const ask of ways) {
          const answer = await ask().catch(() => "refused");
          if (call.tenantId.trim() === "") expect(answer).toBe("refused");
          else if (same) expect(answer).toMatch(/^for caller/);
          else expect(answer).toBe("for caller " + n);
        }
      }
    });
  });

  it("limiter: a caller whose id is empty is counted by address, never in one count for all", async () => {
    let counted: unknown;
    class Ratelimit {
      static slidingWindow = (): null => null;
      limit = async (who: unknown) => ((counted = who), { success: true });
    }
    const limiter = printed<{ handler: (req: object) => Promise<unknown> }>(() => runLimiter("login", { json: true }), "getAuthenticatedId", "ip64", "handleRequest");
    await forAll(() => pick([null, undefined, name()]), async (id) => {
      const { handler } = limiter({ Ratelimit, Redis: { fromEnv: () => null } }, () => id, () => "2001:db8::/64", () => "served");
      expect(await handler({})).toBe("served");
      expect(counted).toBe(id || "2001:db8::/64");
    });
  });
});
