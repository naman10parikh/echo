/**
 * An audit that could not read every file must say so and exit 1, never print "clean".
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { runAudit } from "../src/commands/audit.ts";
import { createEchoServer } from "../src/mcp-server.ts";

/** Run the audit and return its exit code and what it printed to stdout. */
function audit(path: string, json = false): { code: number; out: string } {
  const chunks: string[] = [];
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation((c) => {
    chunks.push(String(c));
    return true;
  });
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    return { code: runAudit(path, { json }), out: chunks.join("") };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

describe("echo audit: a path it cannot read", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "echo-audit-"));
    writeFileSync(join(dir, "fine.ts"), "export const a = 1;\n");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("is still clean beside a dangling symlink and a folder link that points back at its parent", () => {
    symlinkSync(join(dir, "gone.ts"), join(dir, "dangling.ts"));
    symlinkSync(".", join(dir, "self"));
    const r = audit(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("clean");
  });

  // Root can read every file, so there is nothing to test when the suite runs as root.
  describe.skipIf(process.getuid?.() === 0)("a file without read permission", () => {
    let locked = "";
    beforeEach(() => {
      locked = join(dir, "locked.ts");
      writeFileSync(locked, "const counts = new Map();\n");
      chmodSync(locked, 0o000);
    });

    it("exits 1 and does not say clean, in a folder or alone", () => {
      for (const path of [dir, locked]) {
        const r = audit(path);
        expect(r.code).toBe(1);
        expect(r.out).not.toContain("clean");
      }
    });

    it("is named in the JSON and not counted as scanned", () => {
      const r = audit(dir, true);
      expect(r.code).toBe(1);
      expect(JSON.parse(r.out)).toMatchObject({ bugs: [], filesScanned: 1, unreadable: [locked] });
    });

    it("is named by echo_audit_state", async () => {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "echo-audit-test", version: "0.0.0" }, { capabilities: {} });
      await createEchoServer().connect(serverTransport);
      await client.connect(clientTransport);
      const res = (await client.callTool({ name: "echo_audit_state", arguments: { path: dir } })) as {
        content: Array<{ text: string }>;
      };
      expect(JSON.parse(res.content[0].text)).toMatchObject({ bugCount: 0, unreadable: [locked] });
    });
  });
});
