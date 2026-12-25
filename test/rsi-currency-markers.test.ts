/**
 * RSI doc-currency: a caveat that loses its honesty marker is reported, even when other sections keep theirs.
 * Runs the real engine on a temporary copy of the brain, with a stub `npm` so no network is used.
 */
import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const MARKERS = /re-verify|secondhand|turbo[\s-]?source|likely/gi;
let root = "";

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = "";
});

/** Run the engine on a copy of the repo's brain; `strip` names a section whose markers are removed first. */
function runEngine(strip?: string): string {
  root = mkdtempSync(join(tmpdir(), "echo-rsi-"));
  mkdirSync(join(root, "workflows"));
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  writeFileSync(join(root, "bin", "npm"), "#!/bin/sh\necho 2.0.8\n", { mode: 0o755 });
  copyFileSync(join(REPO, "workflows", "rsi.workflow.js"), join(root, "workflows", "rsi.workflow.js"));
  cpSync(join(REPO, "brain"), join(root, "brain"), { recursive: true });
  if (strip) {
    const file = join(root, "brain", "GAPS-AND-DISPUTES.md");
    const text = readFileSync(file, "utf8");
    const start = text.indexOf(`### ${strip} `);
    expect(start).toBeGreaterThan(-1);
    const length = text.slice(start + 4).search(/^###? /m);
    const end = length === -1 ? text.length : start + 4 + length;
    writeFileSync(file, text.slice(0, start) + text.slice(start, end).replace(MARKERS, "confirmed") + text.slice(end));
  }
  return execFileSync(process.execPath, [join(root, "workflows", "rsi.workflow.js"), "--dry-run"], {
    encoding: "utf8",
    env: { PATH: join(root, "bin") },
  });
}

describe("RSI doc-currency markers", () => {
  it("reports nothing lost on the brain as it is", () => {
    expect(runEngine()).not.toContain("LOST MARKER");
  });

  it.each(["D-F", "G-1", "G-3"])("reports %s when that section loses its marker", (id) => {
    expect(runEngine(id)).toContain(`LOST MARKER: "${id} `);
  });
});
