/**
 * `echo limiter <kind> --runtime cf` must print code that loads on a Cloudflare Worker: the default @upstash/redis
 * build throws there when process.env is missing. Runs the emitted code with stand-ins for its imports.
 */
import { describe, it, expect } from "vitest";
import ts from "typescript";
import { runLimiter } from "../src/commands/limiter.js";
import { capture } from "../src/eval/lib/capture.js";

const workerEnv = { UPSTASH_REDIS_REST_URL: "https://redis.test", UPSTASH_REDIS_REST_TOKEN: "placeholder" };

/** Load the emitted code as a Worker without process.env would; return the envs the Redis client was built from. */
function loadOnWorker(kind: string): unknown[] {
  const envs: unknown[] = [];
  class Ratelimit {
    static slidingWindow(): null {
      return null;
    }
    static tokenBucket(): null {
      return null;
    }
  }
  const modules: Record<string, unknown> = {
    "@upstash/ratelimit": { Ratelimit },
    "@upstash/redis": {
      Redis: {
        fromEnv: () => {
          throw new TypeError("Unable to get environment variables, `process.env` is undefined");
        },
      },
    },
    "@upstash/redis/cloudflare": { Redis: { fromEnv: (env: unknown) => envs.push(env) } },
    "cloudflare:workers": { env: workerEnv },
  };
  const { code } = JSON.parse(capture(() => runLimiter(kind, { runtime: "cf", json: true })).code) as { code: string };
  const js = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  new Function("exports", "require", js)({}, (name: string) => modules[name]);
  return envs;
}

describe("emitted limiter for Cloudflare Workers", () => {
  it.each(["login", "api"])("'%s' loads and reads the Worker's env", (kind) => {
    expect(loadOnWorker(kind)).toEqual([workerEnv]);
  });

  it.each(["node", "edge"])("'%s' keeps the default build", (runtime) => {
    const { code } = capture(() => runLimiter("login", { runtime }));
    expect(code).toContain('from "@upstash/redis";');
    expect(code).not.toContain("cloudflare:workers");
  });
});
