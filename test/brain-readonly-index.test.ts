/**
 * A question must be answered also when the index file cannot be saved (a root-owned install, a read-only container).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIndex, searchBrain } from "../dist/brain-index.js";

describe("brain index: the index file cannot be written", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "echo-brain-"));
    // A folder where the index file goes makes the write fail for every user, root included.
    mkdirSync(join(root, "brain", ".brain-index.json"), { recursive: true });
    writeFileSync(join(root, "brain", "OPINIONS.md"), "## O-04 — fail-open or fail-closed\nAsk it on every limiter.\n");
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("searchBrain still answers", () => {
    expect(searchBrain("fail-open", 1, root)[0]?.anchor).toBe("O-04");
  });

  it("buildIndex, whose job is to save the file, still fails loudly", () => {
    expect(() => buildIndex(root)).toThrow();
  });
});
