/** One click on a cockpit tab must load its view once: the Eval view starts a whole eval run per request. */
import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

it("clicking Eval scores requests /api/eval once", async () => {
  const fetched: string[] = [];
  let click = (): void => {};
  let onHashChange = (): void => {};
  const button = {
    dataset: { view: "evals" },
    classList: { toggle() {} },
    addEventListener: (_type: string, fn: () => void) => { click = fn; },
  };
  const elements = new Map<string, unknown>();
  const element = (id: string) => {
    if (!elements.has(id)) {
      elements.set(id, { innerHTML: "", value: "", addEventListener() {}, querySelector: () => null, querySelectorAll: () => (id === "nav" ? [button] : []) });
    }
    return elements.get(id);
  };
  let hash = "";
  const location = {
    get hash() { return hash; },
    set hash(v: string) {
      const next = v.startsWith("#") ? v : `#${v}`;
      if (next === hash) return;
      hash = next;
      setTimeout(() => onHashChange(), 0); // the browser fires hashchange as a later task
    },
  };
  vm.runInNewContext(readFileSync(join(REPO, "scripts", "cockpit", "app.js"), "utf8"), {
    document: { getElementById: element },
    window: { addEventListener: (_type: string, fn: () => void) => { onHashChange = fn; } },
    location,
    fetch: async (url: string) => { fetched.push(url); return { ok: true, status: 200, json: async () => ({}) }; },
  });
  await sleep(30);
  expect(fetched).toContain("/api/artifacts"); // the default view still loads on a bare URL

  click();
  await sleep(30);
  expect(fetched.filter((u) => u === "/api/eval")).toHaveLength(1);
});
