/**
 * A row ends at the next heading of its own level, so a closing section is never cited as the last row.
 */
import { describe, it, expect } from "vitest";
import { chunkFile, loadChunks } from "../src/brain-index.ts";

describe("brain index: where a row ends", () => {
  it("cites a closing section to the file, not to the row before it", () => {
    const chunks = chunkFile(
      "OPINIONS.md",
      "## O-23 — last row\nValkey is the default.\n\n### Detail\nStill the row.\n\n## In one breath\nThe summary.\n",
    );
    expect(chunks.map((c) => c.citation)).toEqual(["brain/OPINIONS.md#O-23", "brain/OPINIONS.md"]);
    expect(chunks[0].text).toContain("Still the row.");
    expect(chunks[0].text).not.toContain("The summary.");
    expect(chunks[1].text).toContain("The summary.");
  });

  it("holds for the real brain: O-23 and S-19 keep only their own text", () => {
    const row = (anchor: string): string => loadChunks().find((c) => c.anchor === anchor)?.text ?? "";
    expect(row("O-23")).toContain("Valkey");
    expect(row("O-23")).not.toContain("The opinions in one breath");
    expect(row("S-19")).toContain("MultiRegionRatelimit");
    expect(row("S-19")).not.toContain("How Wave S should use these");
  });

  it("does not end a row at a # comment inside a code fence", () => {
    const row = loadChunks().find((c) => c.anchor === "§7")?.text ?? "";
    expect(row).toContain("Secret-handling rules");
  });
});
