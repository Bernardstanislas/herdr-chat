// Reading a Claude Code transcript (<id>.jsonl) by the kinds of records a caller needs.
// A long session's transcript passes 100 MB, most of it records no reader here needs
// (attachments' prompt snapshots, api-request blobs, file-history snapshots) or tool
// output only the timeline shows. Each line's first bytes say what it is; only the lines
// a caller wants are decoded and parsed, and a caller can stop at the record it looks for.
import { eachLine } from "../../jsonl.ts";

export type Rec = Record<string, any>;

/**
 * A record's kind: its `type` ("user", "assistant", "system", "attachment", "custom-title",
 * "repl-mode", …), except that a user record carrying tool results is a "tool-result".
 */
export type Kinds = ReadonlySet<string> | ((kind: string) => boolean);

/** The kind of a parsed record. */
export function kindOf(r: Rec): string {
  const c = r.type === "user" ? r.message?.content : undefined;
  return Array.isArray(c) && c.some((b: Rec) => b?.type === "tool_result") ? "tool-result" : String(r.type);
}

// A line's head as the CLI writes it: top-level keys with plain values (each whole), then
// its `type`, or its `attachment` or `message` object before the type. Anything else is unsure.
// (A raw `"key":` is always a key: inside a string its quotes are escaped.)
const SCALAR = String.raw`"(?!type")[A-Za-z_]+":(?:null|true|false|-?[0-9][0-9.eE+-]*|"(?:[^"\\]|\\.)*"),`;
const HEAD = new RegExp(String.raw`^\{(?:${SCALAR})*"(?:type":"([^"\\]+)"|(attachment|message)":\{)`);
// A user record whose message starts with a tool result: `"type":"user"`, plain values, then its message.
const TOOL_RESULT = new RegExp(String.raw`^\{(?:${SCALAR})*"type":"user",(?:${SCALAR})*"message":\{"role":"user","content":\[\{(?:"tool_use_id":"[^"\\]*",)?"type":"tool_result"`);

/**
 * The kinds a line can be, from its first bytes: one kind, a few ("message": a user
 * or assistant record), or null when its head doesn't say (it's parsed, to be safe).
 */
function headKinds(head: string): readonly string[] | null {
  const m = HEAD.exec(head);
  if (!m) return null;
  if (m[2] === "message") return ["user", "tool-result", "assistant"];
  if (m[2] === "attachment") return ["attachment"];
  if (m[1] === "user") return TOOL_RESULT.test(head) ? ["tool-result"] : ["user", "tool-result"];
  return [m[1]!];
}

const wants = (kinds: Kinds, kind: string): boolean => (typeof kinds === "function" ? kinds(kind) : kinds.has(kind));

/**
 * The transcript's records of these kinds, in file order, to `take`; `take` returning true
 * stops the reading there. Unparsable lines are skipped; a missing file has none. A read
 * that fails (or a `take` that throws) throws: a part of the records is never given as all.
 */
export function eachRecord(path: string, kinds: Kinds, take: (r: Rec) => boolean | void): void {
  const want = (head: string) => {
    const ks = headKinds(head);
    return ks ? ks.some((k) => wants(kinds, k)) : head.trim() !== "";
  };
  try {
    eachLine(path, want, (line) => {
      let r: unknown;
      try {
        r = JSON.parse(line);
      } catch {
        return;
      }
      if (r && typeof r === "object" && !Array.isArray(r) && wants(kinds, kindOf(r as Rec))) return take(r as Rec);
    });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

/** The first record of these kinds that passes `test`, reading no further; null if none. */
export function findRecord(path: string, kinds: Kinds, test: (r: Rec) => boolean): Rec | null {
  let found: Rec | null = null;
  eachRecord(path, kinds, (r) => (test(r) ? ((found = r), true) : false));
  return found;
}

/** The transcript's records of these kinds, in file order. */
export function readRecords(path: string, kinds: Kinds): Rec[] {
  const out: Rec[] = [];
  eachRecord(path, kinds, (r) => void out.push(r));
  return out;
}

/** What the CLI writes off the conversation (no `uuid`): never a step of it. */
const OFF_CHAIN = new Set([
  "queue-operation", "last-prompt", "atis-latch", "cost-state", "mode", "permission-mode", "file-history-snapshot",
  "api-request", "api-request-blob", "api-request-shape", "session-owner", "data-flow-records",
  "custom-title", "ai-title", "summary", "repl-mode",
]);

/**
 * The records the conversation's chain can be made of, in file order: those of the
 * `whole` kinds whole, any other one with a `uuid` (an attachment, a tool result for
 * fork points) as its links only (`type`, `uuid`, `parentUuid`, `logicalParentUuid`,
 * `isSidechain`): it can still be the chain's last record or a step in it. Those are
 * still parsed (an attachment's links come after its content); only the records off
 * the chain are skipped unparsed.
 */
export function chainRecords(path: string, whole: ReadonlySet<string>): Rec[] {
  const out: Rec[] = [];
  eachRecord(path, (k) => !OFF_CHAIN.has(k), (r) => {
    if (whole.has(kindOf(r))) out.push(r);
    else if (typeof r.uuid === "string") out.push({ type: r.type, uuid: r.uuid, parentUuid: r.parentUuid, logicalParentUuid: r.logicalParentUuid, isSidechain: r.isSidechain });
  });
  return out;
}
