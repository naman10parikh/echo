/**
 * `echo example --runtime cloudflare-workers` is the value the CLI help names, so it must print the Workers example.
 */
import { describe, it, expect } from "vitest";
import { runExample } from "../dist/commands/example.js";
import { capture } from "../dist/eval/lib/capture.js";

describe("example: Cloudflare runtime names", () => {
  it.each(["cf", "workers", "cloudflare", "cloudflare-workers"])("'%s' prints the Workers example", (runtime) => {
    const { rc, code } = capture(() => runExample(runtime));
    expect(rc).toBe(0);
    expect(code).toContain("@upstash/redis/cloudflare");
    expect(code).not.toContain("next/server");
  });

  it.each(["edge", "constructor"])("'%s' prints the Vercel Edge example", (runtime) => {
    expect(capture(() => runExample(runtime)).code).toContain("next/server");
  });
});
