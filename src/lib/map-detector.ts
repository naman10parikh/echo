/**
 * echo map-detector — the P-01/P-02 source-of-truth detector (the turbo seam echo OWNS).
 *
 * This is the load-bearing judgment of echo's signature command (`echo audit`, B3) and its PreToolUse hook
 * (`echo-state-guard`, B5). Both import `scanSource` / `scanText` from here so the rule lives in ONE place
 * (keys-as-contracts, O-13 applied to our own code). Do NOT duplicate this logic in the hook.
 *
 * The rule (brain O-01/O-02, P-01/P-02):
 *   - A module-scope `new Map()/Set()/{}/new LRU()` used as the SOURCE OF TRUTH for cross-request state
 *     (a rate counter / a cache value / an idempotency record) on serverless is a BUG (P-01) — empty on cold
 *     start AND raced+shared under Vercel Fluid Compute (cross-user bleed + fail-open limiter).
 *   - The ONE legitimate module-scope Map is `ephemeralCache: new Map()` passed to `@upstash/ratelimit` (P-02):
 *     a lossy deny-list cache OVER Redis — if empty/stale the request falls through to Redis, so the answer is
 *     still safe. NEVER flag this one.
 *
 * The distinction echo teaches: "if this Map is empty/stale, is the answer still safe?" ephemeralCache → safe
 * (falls through to the store); the counter itself → unsafe (grants access). Regex-level, not a full TS parse:
 * we look for the construction and decide BUG-vs-OK from its immediate textual context, which is what makes the
 * detector robust to a malformed TS file (Testing §9 chaos: no crash, graceful exit).
 */

/** One detector finding. */
export interface MapFinding {
  /** Repo-relative (or given) file path. */
  readonly file: string;
  /** 1-based line number of the construction. */
  readonly line: number;
  /** "bug" = source-of-truth Map (P-01); "ok" = ephemeralCache Map (P-02). */
  readonly kind: "bug" | "ok";
  /** The matched source line, trimmed. */
  readonly code: string;
  /** Human reason, naming the brain anchor. */
  readonly reason: string;
}

/** Result of scanning one file's text. */
export interface ScanResult {
  readonly bugs: readonly MapFinding[];
  readonly okMaps: readonly MapFinding[];
}

// Constructs that hold cross-request state if used as a source of truth.
//   new Map() / new Set() / new WeakMap() / new LRU*() / new LRUCache() / `= {}` object-literal store
//   (the optional `<...>` allows a generic type arg, e.g. `new Map<string, number>()`).
//   The type arg may nest, e.g. `new Map<string, Promise<unknown>>()`, so match up to the last `>` before a `(`.
//   A long type arg may also run over several lines (`new Map<` ends the line), so the opening `<` is enough.
const STATE_CTOR_RE = /\bnew\s+(Map|Set|WeakMap|WeakSet|LRU\w*|LRUCache)\s*[<(]/;
// A bare module-scope object-literal assigned to a const/let that reads like a store/cache/counter.
const OBJECT_STORE_RE = /\b(?:const|let|var)\s+(\w*(?:cache|counts?|counter|limits?|store|buckets?|sessions?|seen|requests?)\w*)\s*(?::[^=]+)?=\s*\{\s*\}/i;
// The ONE legit module-scope Map: passed as `ephemeralCache:` (to @upstash/ratelimit). P-02.
const EPHEMERAL_RE = /ephemeralCache\s*:/;
// A quoted string (group 1, kept, so `"https://x"` survives) or a comment (dropped).
const STRING_OR_COMMENT_RE = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*.*?(?:\*\/|$)|\/\/.*$/g;

// A block comment that opens its line, over as many lines as it runs, with the spaces after it. Only one that opens its
// line: a `/*` further on can be part of a regular expression.
const BLOCK_COMMENT_RE = /^([ \t]*)\/\*[\s\S]*?\*\/[ \t]*/gm;

/**
 * The lines of a file without their comments, numbered as in the file. Judge the code, not its comments: a comment can
 * name a Map, a pool or ephemeralCache without being one.
 */
function codeLines(source: string): string[] {
  return source
    .replace(BLOCK_COMMENT_RE, (comment, indent: string) => "\n".repeat(comment.split("\n").length - 1) + indent)
    .split("\n")
    .map((l) => l.replace(STRING_OR_COMMENT_RE, (_match, quoted?: string) => quoted ?? ""));
}

/**
 * A declaration is request-local (not the P-01 surface) when it sits inside a function body rather than at module
 * scope. Module-scope cross-request state is the risk (empty on cold start + shared/raced under Fluid Compute); an
 * in-handler `const m = new Map()` is per-request, safe (O-01 escape hatch; flagship skill's BUG/OK table).
 *
 * The discriminator is INDENTATION, not the keyword: a `const/let/var` (or a bare construction) at column 0 is
 * module scope; the SAME keyword indented inside a brace block is request-local. (The earlier
 * `indented && !module-scope-keyword` check was self-contradictory — an indented `const` matches the keyword regex
 * because `^\s*` eats the indentation, so a real in-handler `const m = new Map()` was wrongly flagged as P-01.)
 */
function isLocalDeclaration(rawLine: string): boolean {
  return /^[ \t]+/.test(rawLine); // indented → inside a function body → request-local (not module-scope state)
}

// A connection pool manages its own concurrency (O-01 escape hatch).
const POOL_RE = /\b(pool|createpool|connectionpool|drizzle|prisma|new\s+Pool)\b/i;
// A static class field, e.g. `private static hits = new Map()`: one per process, like a module-scope const.
const STATIC_FIELD_RE =
  /^\s+(?:(?:public|private|protected|override)\s+)*static\s+(?:(?:override|readonly)\s+)*(#?\w+)\s*(?::.*)?=\s*new\s/;
// A column-0 declaration whose value goes on over the next, indented lines, e.g. `const cache = wrap(`.
const OPEN_DECL_RE = /^(?:export\s+)?(?:const|let|var)\s+(\w*).*=.*[({[,=]\s*$/;
// Signs that the lines between that declaration and the Map open a function or a class, or belong to ephemeralCache.
const NOT_MODULE_VALUE_RE = /=>|[;`]|\bfunction\b|\bclass\b|\)[^\n]*\{|\)\s*\{|ephemeralCache\s*:[^,]*$/;

/** The nearest line above line `i` that holds code, or "" when there is none: a comment may stand in between. */
function codeAbove(lines: readonly string[], i: number): string {
  let above = i - 1;
  while (above >= 0 && lines[above].trim() === "") above--;
  return lines[above] ?? "";
}

/**
 * The indentation rule has two exceptions: a static class field, and a Map inside a module-scope declaration that
 * spans lines. Return the name such a Map is known by ("" if it has none), or undefined when it is not one of them.
 */
function moduleMemberName(lines: readonly string[], i: number): string | undefined {
  const strip = (l: string): string => l.replace(STRING_OR_COMMENT_RE, "");
  const own = strip(lines[i]);
  const at = own.search(STATE_CTOR_RE);
  if (at === -1) return undefined;

  const prev = strip(codeAbove(lines, i));
  const field = STATIC_FIELD_RE.exec(/=\s*$/.test(prev) ? prev + own : own);
  if (field) return field[1];

  let start = i - 1;
  while (start >= 0 && !/^\S/.test(lines[start])) start--;
  if (start < 0) return undefined;
  const first = strip(lines[start]);
  const decl = OPEN_DECL_RE.exec(first);
  if (!decl) return undefined;
  const inner = [...lines.slice(start + 1, i).map(strip), own.slice(0, at)].join("\n");
  // An `=` inside the value is a default parameter (`seen = new Set()`): made fresh on every call, so local.
  if (inner.includes("=")) return undefined;
  const before = `${first}\n${inner}`;
  if (NOT_MODULE_VALUE_RE.test(before) || POOL_RE.test(before)) return undefined;
  return /^\s*(\w+)\s*:/.exec(own)?.[1] ?? decl[1];
}

/**
 * Scan a file's text for source-of-truth Maps. Pure + synchronous + crash-proof: any malformed input simply
 * yields no/partial findings, never throws.
 */
export function scanText(file: string, text: string): ScanResult {
  const bugs: MapFinding[] = [];
  const okMaps: MapFinding[] = [];
  let source: string;
  try {
    source = String(text).replace(/\r\n?/g, "\n"); // a "\r" left at the end of a line hides where its comment ends
  } catch {
    return { bugs, okMaps };
  }

  const rawLines = source.split("\n");
  const lines = codeLines(source);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = rawLines[i].trim();
    const code = lines[i];
    if (code.trimStart().startsWith("*")) continue; // the inside of a comment that opened above the text we were given

    const hasEphemeral = EPHEMERAL_RE.test(code);
    const hasStateCtor = STATE_CTOR_RE.test(code);
    const hasObjectStore = OBJECT_STORE_RE.test(code);

    // P-02: the legit ephemeralCache Map — explicitly ALLOW, record as ok (never a bug), and move on.
    if (hasEphemeral && hasStateCtor) {
      okMaps.push({
        file,
        line: i + 1,
        kind: "ok",
        code: trimmed,
        reason: "ephemeralCache: new Map() — the ONE legit module-scope Map (lossy deny-list over Redis, P-02)",
      });
      continue;
    }

    if (!hasStateCtor && !hasObjectStore) continue;

    // A construction that is NOT ephemeralCache. Decide bug-vs-ok by context.
    // OK signals: it's a DB connection pool (manages its own concurrency, O-01 escape hatch), or it's clearly
    // passed AS ephemeralCache on a nearby line, or it's an in-function local that is not module-scope state.
    const isPool = POOL_RE.test(code);
    const prevLine = codeAbove(lines, i);
    // An indented `new Map()` under a column-0 `const x: T =` is the rest of that module-scope declaration.
    const continuesModuleScope = /^(?:export\s+)?(?:const|let|var)\s.*=\s*$/.test(prevLine);
    const member = isLocalDeclaration(code) && !continuesModuleScope ? moduleMemberName(lines, i) : undefined;
    const isLocalScope = isLocalDeclaration(code) && !continuesModuleScope && member === undefined;
    // The limiter may sit many lines from the Map it takes, and a counter may sit right beside the limiter. So match
    // the Map's own NAME (`ephemeralCache: cache`, or the `ephemeralCache` shorthand), never the distance.
    const declLine = /=\s*$/.test(prevLine) ? prevLine : code;
    const name = /^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)/.exec(declLine)?.[1];
    // A class or object member is read through its owner (`ephemeralCache: Limiter.deny`), so allow a path before it.
    const ref = name ?? member;
    const owner = name === undefined ? "(?:\\w+\\.)*" : "";
    const takesThisMap = (l: string): boolean =>
      Boolean(ref) &&
      !/^\s*(?:\/\/|\/?\*)/.test(l) &&
      (new RegExp(`\\bephemeralCache\\s*:\\s*${owner}${ref}\\b`).test(l) ||
        (ref === "ephemeralCache" && /(?:^|[{,])\s*ephemeralCache\s*(?:[,}]|$)/.test(l)));
    const ephemeralNearby = /ephemeralCache\s*:\s*$/.test(prevLine) || lines.some(takesThisMap);

    if (isPool) {
      okMaps.push({
        file,
        line: i + 1,
        kind: "ok",
        code: trimmed,
        reason: "connection pool at module scope — safe (manages its own concurrency, O-01 escape hatch)",
      });
      continue;
    }
    if (ephemeralNearby) {
      okMaps.push({
        file,
        line: i + 1,
        kind: "ok",
        code: trimmed,
        reason: "Map passed as ephemeralCache to @upstash/ratelimit (P-02)",
      });
      continue;
    }
    if (isLocalScope) {
      // A Map declared inside a function body is request-local, not cross-request state — not the P-01 bug.
      continue;
    }

    // Module-scope construction, not ephemeralCache, not a pool → source-of-truth Map on serverless (P-01).
    bugs.push({
      file,
      line: i + 1,
      kind: "bug",
      code: trimmed,
      reason: "source-of-truth Map on serverless (P-01)",
    });
  }

  return { bugs, okMaps };
}
