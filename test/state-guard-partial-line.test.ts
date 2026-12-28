/**
 * The state guard judges scope by indentation, and an Edit may start in the middle of a line. A request-local Map must
 * pass there, and a module-scope Map must still be denied.
 */
import { describe, it, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "echo-guard-"));
const dir = join(tmp, "app", "api", "report");
const file = join(dir, "route.ts");
mkdirSync(dir, { recursive: true });

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function guard(source: string, edit: Record<string, unknown>): string {
  writeFileSync(file, source);
  const res = spawnSync(process.execPath, [join(REPO, "hooks", "echo-state-guard.js")], {
    input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: file, ...edit } }),
    encoding: "utf8",
  });
  return res.stdout;
}

describe("echo-state-guard on an Edit that starts mid-line", () => {
  const edit = { old_string: "const groups = {};", new_string: "const groups = new Map();" };

  it("allows a Map inside a handler and still denies one at module scope", () => {
    expect(guard("export function GET() {\n  const groups = {};\n}\n", edit)).toBe("{}");
    expect(guard("const groups = {};\nexport function GET() {}\n", edit)).toContain('"deny"');
    // replace_all touching both scopes is still denied for the module-scope one.
    const both = "export function GET() {\n  const groups = {};\n}\nconst groups = {};\n";
    expect(guard(both, { ...edit, replace_all: true })).toContain('"deny"');
  });

  it("finds the edited lines in a file with Windows line endings", () => {
    const twoLines = { old_string: "const groups = {};\n  return 1;", new_string: "const groups = new Map();\n  return 1;" };
    expect(guard("export function GET() {\r\n  const groups = {};\r\n  return 1;\r\n}\r\n", twoLines)).toBe("{}");
  });
});
