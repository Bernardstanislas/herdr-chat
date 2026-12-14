// Reading agents' JSONL session stores: which files, their lines without
// decoding what isn't needed, and folders as the agents record them.
import { closeSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";

const CHUNK = 1 << 20;
const HEAD = 512;
let chunk: Buffer | null = null; // one for every read (eachLine is synchronous), made on the first

/**
 * A JSONL file's lines without decoding all of it: `want` sees each line's first
 * bytes (up to 512) and says whether `take` gets the whole line. A session's tool
 * output and images (most of a Pi session's bytes) are skipped, not decoded.
 * `take` returning true stops the reading there.
 */
export function eachLine(path: string, want: (head: string) => boolean, take: (line: string) => boolean | void): void {
  const fd = openSync(path, "r");
  const buf = (chunk ??= Buffer.allocUnsafe(CHUNK));
  // A line across chunks: its bytes so far (its head, then all of it if wanted).
  let parts: Buffer[] = [];
  let size = 0;
  let keep: boolean | null = null; // null: not decided yet
  try {
    for (let n: number; (n = readSync(fd, buf, 0, CHUNK, null)) > 0; ) {
      for (let i = 0; i < n; ) {
        const nl = buf.indexOf(10, i);
        const end = nl === -1 || nl >= n ? n : nl;
        if (end === n) {
          // The line goes on in the next chunk: keep what's needed of it.
          if (keep === null) {
            const to = Math.min(n, i + HEAD - size);
            parts.push(Buffer.from(buf.subarray(i, to)));
            size += to - i;
            if (size >= HEAD) keep = want(Buffer.concat(parts).toString("utf8"));
            if (keep === true && to < n) parts.push(Buffer.from(buf.subarray(to, n)));
          } else if (keep) parts.push(Buffer.from(buf.subarray(i, n)));
          if (keep === false) parts = [];
          break;
        }
        let line: string | null = null;
        if (!parts.length && keep === null) {
          // The whole line is in this chunk (most are): decoded from it, no copy.
          if (want(buf.toString("utf8", i, Math.min(end, i + HEAD)))) line = buf.toString("utf8", i, end);
        } else {
          // The end of a line begun in an earlier chunk.
          if (keep === null) {
            const to = Math.min(end, i + HEAD - size);
            parts.push(buf.subarray(i, to));
            keep = want(Buffer.concat(parts).toString("utf8"));
            if (keep) parts.push(buf.subarray(to, end));
          } else if (keep) parts.push(buf.subarray(i, end));
          if (keep) line = Buffer.concat(parts).toString("utf8");
          parts = [];
          size = 0;
          keep = null;
        }
        if (line !== null && take(line) === true) return;
        i = end + 1;
      }
    }
    if (parts.length && (keep ?? want(Buffer.concat(parts).toString("utf8")))) take(Buffer.concat(parts).toString("utf8"));
  } finally {
    closeSync(fd);
  }
}

/** The folders in `root` (an agent's per-project session folders); none if it can't be read. */
export function subdirs(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => join(root, e.name));
  } catch {
    return [];
  }
}

/** The `.jsonl` files in these folders. */
export function jsonlFiles(dirs: string[]): string[] {
  const out: string[] = [];
  for (const dir of dirs) {
    try {
      for (const n of readdirSync(dir)) if (n.endsWith(".jsonl")) out.push(join(dir, n));
    } catch {}
  }
  return out;
}

/** A folder as the agents record it, resolved (macOS /tmp → /private/tmp); a gone one as given. */
export function realDir(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p.replace(/\/+$/, "");
  }
}
