/**
 * askBrain answers with the whole top row: its title once, then all of its text.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askBrain } from "../src/brain-index.ts";

const ROW = `## O-04 — fail-open or fail-closed

- **Reason.** ${"A slow store lets every request pass. ".repeat(10)}
- **Source.** ecosystem-02.
- **Escape hatch.** Security endpoints deny on a timeout.
`;

describe("askBrain: the answer", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "echo-brain-"));
    mkdirSync(join(root, "brain"));
    writeFileSync(join(root, "brain", "OPINIONS.md"), ROW);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("holds the row to its last line, and the title once", () => {
    const { answer, citations } = askBrain("fail-open", root);
    expect(answer).toContain("Security endpoints deny on a timeout.");
    expect(answer.split("O-04")).toHaveLength(2);
    expect(citations).toEqual(["brain/OPINIONS.md#O-04"]);
  });
});
