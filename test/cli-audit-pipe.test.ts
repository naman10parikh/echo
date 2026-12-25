/**
 * `echo audit --json` must reach a slow pipe reader whole. A pipe holds about 64 KB, so the report here is larger.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const FINDINGS = 600;

describe("echo audit: large report into a pipe", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "echo-audit-pipe-"));
    const lines = Array.from({ length: FINDINGS }, (_, i) => `const counts${i} = new Map<string, number>();`);
    writeFileSync(join(dir, "route.ts"), lines.join("\n") + "\n");
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes the whole JSON before it exits", () => {
    const out = execFileSync(
      "sh",
      ["-c", '"$0" "$1" audit "$2" --json | (sleep 1; cat)', process.execPath, CLI, dir],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    expect(out.length).toBeGreaterThan(64 * 1024);
    expect((JSON.parse(out) as { bugs: unknown[] }).bugs).toHaveLength(FINDINGS);
  });
});
