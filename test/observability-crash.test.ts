/**
 * C10 run log: an uncaught failure is logged as "crash", a normal non-zero exit as "error".
 * Runs the built CLI from a temporary copy of dist/, so the repo's own logs/ and brain/ are not touched.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
let root = "";

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "echo-runs-"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  cpSync(join(REPO, "dist"), join(root, "dist"), { recursive: true });
  symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

/** Run one CLI command and return its exit code and the last run-log line. */
function run(...args: string[]): { status: number | null; last: { tool: string; outcome: string } } {
  const res = spawnSync(process.execPath, [join(root, "dist", "cli.js"), ...args], { encoding: "utf8" });
  const lines = readFileSync(join(root, "logs", "runs.jsonl"), "utf8").trim().split("\n");
  return { status: res.status, last: JSON.parse(lines[lines.length - 1]) };
}

describe("run log outcome", () => {
  it("logs a thrown command as crash and keeps the non-zero exit", () => {
    // A folder where a brain file should be: reading it throws, and nothing catches that.
    mkdirSync(join(root, "brain", "OPINIONS.md"), { recursive: true });
    const { status, last } = run("brain", "fail-open");
    expect(status).toBe(1);
    expect(last).toMatchObject({ tool: "brain", outcome: "crash" });
  });

  it("still logs a normal exit 1 as error", () => {
    const { status, last } = run("audit", join(root, "no-such-path"));
    expect(status).toBe(1);
    expect(last).toMatchObject({ tool: "audit", outcome: "error" });
  });
});
