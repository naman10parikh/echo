/**
 * On Windows, Claude Code sends the state guard a path with backslashes. The guard must know a route by it all the same.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const GUARD = fileURLToPath(new URL("../hooks/echo-state-guard.js", import.meta.url));

/** What the guard answers to a Write of a file with a Map at module scope. */
function guard(filePath: string): string {
  const input = JSON.stringify({ tool_name: "Write", tool_input: { file_path: filePath, content: "const hits = new Map();\n" } });
  return spawnSync(process.execPath, [GUARD], { input, encoding: "utf8" }).stdout;
}

describe("echo-state-guard on a Windows path", () => {
  it.each(["C:\\shop\\app\\api\\login\\route.ts", "src\\pages\\api\\login.ts", "C:\\shop/app\\api/login/route.ts"])("denies %s", (path) => {
    expect(guard(path)).toContain('"deny"');
  });

  it("still allows a file that is not a route", () => {
    expect(guard("C:\\shop\\src\\lib\\cache.ts")).toBe("{}");
  });
});
