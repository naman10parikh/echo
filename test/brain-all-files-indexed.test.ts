/**
 * All six brain files must be searchable, also the two whose sections are named `JOB n` and `§n`.
 */
import { describe, it, expect } from "vitest";
import { loadChunks, searchBrain } from "../dist/brain-index.js";

describe("brain index: every indexed file has rows", () => {
  it.each([
    "EXPERTISE-MAP.md",
    "BATTLE-TESTED-SCENARIOS.md",
    "KNOWN-PITFALLS.md",
    "OPINIONS.md",
    "GAPS-AND-DISPUTES.md",
    "TOOL-MATRIX.md",
  ])("%s", (file) => {
    expect(loadChunks().filter((c) => c.file === file).length).toBeGreaterThan(0);
  });

  it("finds a topic that only those two files cover", () => {
    expect(searchBrain("wrangler", 5).map((h) => h.file)).toContain("TOOL-MATRIX.md");
  });

  it("'fail-open' still lands O-04 first, as the README promises", () => {
    expect(searchBrain("fail-open", 1)[0]?.anchor).toBe("O-04");
  });
});
