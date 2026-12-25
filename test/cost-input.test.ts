/**
 * `echo cost --rps` must price the number the user typed, or refuse it. Runs the built CLI, because the parsing lives there.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const cost = (...args: string[]) =>
  spawnSync(process.execPath, [CLI, "cost", "--algo", "sliding", "--json", ...args], { encoding: "utf8" });

describe("cost: --rps input", () => {
  it.each([
    ["50", 1036.8],
    ["0.5", 10.37],
    ["1e3", 20736],
  ])("--rps %s costs $%d a month", (rps, monthlyUSD) => {
    const r = cost("--rps", rps);
    expect(r.status).toBe(0);
    expect((JSON.parse(r.stdout) as { monthlyUSD: number }).monthlyUSD).toBe(monthlyUSD);
  });

  it.each(["1,000", "abc", ""])("--rps '%s' is refused, not priced", (rps) => {
    const r = cost("--rps", rps);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("--rps");
  });

  it("--regions that is not a number is refused, not priced as single-region", () => {
    expect(cost("--rps", "50", "--regions", "abc").status).toBe(1);
  });
});
