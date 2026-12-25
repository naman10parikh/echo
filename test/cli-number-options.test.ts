/**
 * `brain --limit` and `cost --regions` must use the number the user typed, or refuse it. Runs the built CLI, because
 * the parsing lives there.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

describe("brain: --limit input", () => {
  it.each(["abc", "0", "-1", "2.5", ""])("--limit '%s' is refused, not reported as no match", (limit) => {
    const r = run("brain", "fail-open", "--limit", limit);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("--limit");
  });

  it("--limit 2 gives two hits", () => {
    const r = run("brain", "fail-open", "--limit", "2", "--json");
    expect(r.status).toBe(0);
    expect((JSON.parse(r.stdout) as { hits: unknown[] }).hits).toHaveLength(2);
  });
});

describe("cost: --regions input", () => {
  const cost = (regions: string) => run("cost", "--algo", "sliding", "--rps", "50", "--json", "--regions", regions);

  it.each([
    ["3", 16],
    ["1e1", 44],
  ])("--regions %s costs %d commands a request", (regions, cmdsPerReq) => {
    const r = cost(regions);
    expect(r.status).toBe(0);
    expect((JSON.parse(r.stdout) as { cmdsPerReq: number }).cmdsPerReq).toBe(cmdsPerReq);
  });

  it.each(["1.5", "2x", ""])("--regions '%s' is refused, not priced", (regions) => {
    const r = cost(regions);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("--regions");
  });
});
