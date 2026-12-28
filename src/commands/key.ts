/**
 * `echo key <entity> <id>` — the ONE contract key builder (O-13: keys-as-contracts; S-06 prefix-drift fix).
 *
 * The #1 invalidation bug is reader and invalidator hand-building the key string on separate sides (`user:` vs
 * `users:`) → `DEL` returns 0, stale persists silently. echo's answer: there is ONE `cacheKey(entity, id)`
 * function, built once, imported by reader + invalidator + limiter. This command emits that key (and the function
 * that builds it) so every surface shares the SAME contract.
 */
import chalk from "chalk";

/** The canonical key contract. Single source — `echo key`, the limiter, the cache, and the invalidator all use it. */
export function echoKey(entity: string, id: string): string {
  // Encode unusual characters, never drop them: dropping gives "a+b@x.com" and "ab@x.com" the same key.
  // Text cut in the middle of an emoji ends in half a character. encodeURIComponent throws on it, so write its code.
  // Keep this body the same as the cacheKey() that runKey prints.
  const enc = (c: string): string => (/\p{Cs}/u.test(c) ? `%u${c.charCodeAt(0).toString(16)}` : encodeURIComponent(c));
  const e = String(entity).trim().toLowerCase().replace(/[^a-z0-9_-]/gu, enc);
  const i = String(id).trim().replace(/[^a-zA-Z0-9_:.-]/gu, enc);
  if (!e || !i) throw new Error("empty entity or id: every caller without one would share this key");
  return `${e}:${i}`;
}

/** Emit the key + the one-function contract source. Returns exit code. */
export function runKey(entity: string, id: string, opts: { json?: boolean } = {}): number {
  let key: string;
  try {
    key = echoKey(entity, id);
  } catch (err) {
    process.stderr.write(chalk.red(`echo key: ${(err as Error).message}\n`));
    return 1;
  }
  if (opts.json) {
    process.stdout.write(JSON.stringify({ key, entity, id }, null, 2) + "\n");
    return 0;
  }
  process.stdout.write(chalk.bold(`echo key — ${entity}/${id}\n\n`));
  process.stdout.write(chalk.green(key) + "\n\n");
  process.stdout.write(
    chalk.dim("// The ONE key contract — import this in the reader, the invalidator, AND the limiter (O-13).\n") +
      chalk.dim("// Hand-built key strings on separate sides drift (user: vs users:) → DEL returns 0, stale persists (S-06).\n") +
      "export function cacheKey(entity: string, id: string): string {\n" +
      "  // half an emoji (text cut in the middle) makes encodeURIComponent throw, so write its code\n" +
      "  const enc = (c: string): string => (/\\p{Cs}/u.test(c) ? `%u${c.charCodeAt(0).toString(16)}` : encodeURIComponent(c));\n" +
      "  const e = entity.trim().toLowerCase().replace(/[^a-z0-9_-]/gu, enc);\n" +
      "  const i = id.trim().replace(/[^a-zA-Z0-9_:.-]/gu, enc);\n" +
      '  if (!e || !i) throw new Error("empty entity or id: every caller without one would share this key");\n' +
      "  return `${e}:${i}`;\n" +
      "}\n",
  );
  return 0;
}
