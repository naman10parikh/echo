/**
 * The G- and D- rows of brain/GAPS-AND-DISPUTES.md must be searchable by their ID, like the O-/P-/S-/X- rows.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadChunks, searchBrain } from "../dist/brain-index.js";

const GAPS = `# gaps

### D-A — Token bucket vs sliding window
Both camps are right about different endpoints.

### G-7 — Provisioning path
Not pinned yet, verify first.

### X-6 — Verify KV fails open
Measure it.
Re-verify the caveats (G-7) after a read-after-write test.
`;

describe("brain index: G- and D- rows", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "echo-brain-"));
    mkdirSync(join(root, "brain"));
    writeFileSync(join(root, "brain", "GAPS-AND-DISPUTES.md"), GAPS);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("indexes every G- and D- row of the real brain", () => {
    const anchors = loadChunks().map((c) => c.anchor);
    expect(anchors).toEqual(expect.arrayContaining(["D-A", "D-F", "G-1", "G-7", "G-9"]));
  });

  it("a query for G-7 lands the G-7 row, not a row that only mentions it", () => {
    expect(searchBrain("G-7", 1, root)[0]?.anchor).toBe("G-7");
  });

  it("'read-after-write' is not taken for the anchor D-A", () => {
    expect(searchBrain("read-after-write", 1, root)[0]?.anchor).toBe("X-6");
  });

  it("an index saved before the code was built is rebuilt, so its missing rows come back", () => {
    const index = join(root, "brain", ".brain-index.json");
    const chunks = loadChunks(root).filter((c) => c.anchor === "X-6");
    writeFileSync(index, JSON.stringify({ builtAt: "", chunkCount: 1, chunks }));
    utimesSync(join(root, "brain", "GAPS-AND-DISPUTES.md"), 1, 1);
    utimesSync(index, 2, 2); // newer than the brain file, older than the code
    expect(searchBrain("G-7", 1, root)[0]?.anchor).toBe("G-7");
  });
});
