/** The cockpit answers its own page, curl and scripts, never another website. Text in its data is shown, never run. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let server: ChildProcess;
let port = 0;

beforeAll(async () => {
  port = await new Promise<number>((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address() as AddressInfo;
      probe.close(() => done(free));
    });
  });
  const env = { ...process.env, ECHO_COCKPIT_PORT: String(port) };
  server = spawn(process.execPath, [join(REPO, "scripts", "cockpit.mjs")], { env });
  await new Promise<void>((ready, failed) => {
    server.stdout?.once("data", () => ready());
    server.once("exit", (code) => failed(new Error("cockpit exited " + code)));
  });
});
afterAll(() => void server?.kill());

type Headers = Record<string, string>;
/** The status one request gets. It uses node:http because fetch sets the Host header itself. */
const status = (method: string, path: string, headers: Headers = {}): Promise<number | undefined> =>
  new Promise((done, failed) => {
    const options = { host: "127.0.0.1", port, method, path, headers: { host: "localhost:" + port, ...headers } };
    request(options, (res) => done(res.resume().statusCode)).on("error", failed).end();
  });

const DATA = "/api/artifacts";
const CROSS = { "sec-fetch-site": "cross-site" };

it("answers its own page, curl and scripts, and opens from a link on another site", async () => {
  const own = { origin: "http://localhost:" + port, "sec-fetch-site": "same-origin" };
  expect(await status("GET", DATA)).toBe(200);
  expect(await status("GET", DATA, own)).toBe(200);
  expect(await status("GET", DATA, { host: "127.0.0.1:" + port, "sec-fetch-site": "none" })).toBe(200);
  expect(await status("GET", "/", CROSS)).toBe(200);
  expect(await status("POST", DATA, own)).toBe(405);
});

it("refuses every other website", async () => {
  // A name of its own that points at this machine, then calls from its own page.
  const names = ["evil.example", "localhost.evil.example", "127.0.0.1.evil.example", "evil-localhost", "127-0-0-1", "localhost:1.evil.example"];
  const foreign: [string, string, Headers][] = [
    ...names.flatMap((host): [string, string, Headers][] => [["GET", "/", { host }], ["GET", DATA, { host }]]),
    ["GET", DATA, CROSS],
    ["GET", "/x/.." + DATA, CROSS],
    ["GET", "//x" + DATA, CROSS],
    ["GET", DATA, { origin: "https://evil.example" }],
    ["GET", DATA, { origin: "null" }],
    ["GET", DATA, { origin: "http://localhost:1" }], // another server on this machine
    ["GET", DATA, { "sec-fetch-site": "same-site" }],
    ["POST", "/", { origin: "https://evil.example" }],
  ];
  for (const [method, path, headers] of foreign) {
    expect(await status(method, path, headers), method + " " + path + " " + JSON.stringify(headers)).toBe(403);
  }
});

let seed = 20261228;
/** A whole number from 0 up to n, without n (mulberry32). */
function int(n: number): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
}
const PIECES = ["<img src=x onerror=a>", "</td>", "<", ">", '"', "'", "`", "&", "&lt;", "&#39;", "\\", "');a()//", "[[", "]]", "**"]
  .concat(["\n", "\n# ", "\n- ", "\n|", "|\n", "\n```\n", "[a](javascript:a)", "é", "日本", "😀", " ", "$&"]);

/** The page's own app.js over a stub DOM. fill() opens all four views and gives back each piece of HTML they write. */
function openPage() {
  let [text, written]: [string, [id: string, html: string][]] = ["", []];
  let reply: object = {};
  const clicks = new Map<string, () => Promise<void>>();
  const element = (id: string) => ({
    value: text,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type: string, fn: () => Promise<void>) { if (type === "click") clicks.set(id, fn); },
    set innerHTML(html: string) { written.push([id, html]); },
  });
  const page = vm.createContext({
    document: { getElementById: element },
    window: { addEventListener() {} },
    location: { hash: "#none" },
    fetch: async () => ({ ok: !("error" in reply), status: 200, json: async () => reply }),
  }) as { esc: (s: string) => string } & Record<string, () => Promise<void>>;
  vm.runInContext(readFileSync(join(REPO, "scripts", "cockpit", "app.js"), "utf8"), page);
  const fill = async (typed: string, data: object) => {
    [text, reply, written] = [typed, data, []];
    for (const view of ["viewBrain", "viewRuns", "viewEvals", "viewAsk"]) await page[view]();
    await clicks.get("brain-go")!();
    await clicks.get("ask-go")!();
    return written;
  };
  return { esc: page.esc, fill };
}

it("shows text as text wherever the page writes it, for 1,000 generated texts", async () => {
  const { esc, fill } = openPage();
  const marks = (html: string) => html.replace(/[^<>"']/g, "");
  const NAMES: Headers = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  const read = (html: string) => html.replace(/&(?:amp|lt|gt|quot|#39);/g, (name) => NAMES[name]);
  // The tags renderMarkdown writes itself. Whatever else is left of < > " ' came out of the text.
  const OWN = /<pre style='[^<>']*'>|<\/?(?:h[1-4]|p|li|code|strong|em|table|tbody|tr|td|pre)>/g;
  // Every field of a reply is the same text t: a reply with rows, one with none, and an error.
  const replies = (t: string): object[] => [
    {
      artifacts: [t], hits: [{ score: t, citation: t, title: t, snippet: t }], answer: t + "\n\n" + t, citations: [t], summary: t,
      runs: [{ ts: t, tool: t, outcome: t, duration_ms: t }], lastCost: { cmdsPerReq: t, monthlyUSD: t }, markdown: t,
      tasks: [{ status: t, block: t, id: t, level: t, scenario: t, desc: t }],
      calibration: [{ status: t, detector: t, scenarios: t, metrics: t }],
    },
    { hits: [], runs: [], note: t },
    { error: t },
  ];
  const shown = async (t: string) => {
    const all: [string, string][] = [];
    for (const reply of replies(t)) all.push(...(await fill(t, reply)));
    const markdown = all.findLastIndex(([id]) => id === "artifact-body");
    return { artifact: all.splice(markdown, 1)[0][1], views: all.map(([id, html]) => id + marks(html)) };
  };
  const plain = (await shown("a")).views;
  for (let n = 0; n < 1000; n++) {
    const text = "a" + Array.from({ length: int(9) }, () => PIECES[int(PIECES.length)]).join("");
    const input = "input: " + JSON.stringify(text);
    const { artifact, views } = await shown(text);
    expect(views, input).toEqual(plain);
    expect(marks(artifact.replace(OWN, "")), input).toBe("");
    expect([marks(esc(text)), read(esc(text))], input).toEqual(["", text]);
  }
});
