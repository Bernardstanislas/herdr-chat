// Benchmark: reading a big Claude Code transcript, as a resume and the /resume picker do.
//   node tests/bench/claude-transcript.ts [MiB=100] [checkout ...]
// Builds a transcript of about MiB MiB in a temp dir, shaped like the CLI's (2.1.33x): turns
// with tool calls and results, attachments (prompt snapshots, most of the bytes),
// api-request records and blobs, file-history snapshots, queue operations, a compaction
// and a subagent's file. Then, per checkout (default: this one), each read in a fresh
// process: its time and the process's peak RSS (a bare node process is ~45 MB).
//   history load: what one resume reads (adapter: hasMessages, then historyEvents)
//   hasMessages, codeModeSession, describeSession (the picker's row)
// Compare: `git worktree add /tmp/main origin/main`, then pass `. /tmp/main`.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, writeSync, closeSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const OPS = ["history load", "hasMessages", "codeModeSession", "describeSession"] as const;

if (process.argv[2] === "--op") {
  // A child: one read on one checkout, then its time and peak RSS as JSON.
  const [, , , root, op, file] = process.argv as string[];
  const history = await import(join(root!, "host/providers/claude/history.ts"));
  const sessions = await import(join(root!, "host/providers/claude/sessions.ts"));
  const t0 = performance.now();
  let out: unknown;
  if (op === "history load") out = history.hasMessages(file) && history.historyEvents(file).length;
  else if (op === "hasMessages") out = history.hasMessages(file);
  else if (op === "codeModeSession") out = sessions.codeModeSession(file);
  else {
    const d = sessions.describeSession(file);
    out = [d.name, d.messageCount, d.firstMessage.slice(0, 20)];
  }
  const ms = performance.now() - t0;
  console.log(JSON.stringify({ ms, rssMb: process.resourceUsage().maxRSS / 1024, out }));
  process.exit(0);
}

const MIB = Number(process.argv[2] ?? 100);
const roots = process.argv.slice(3).map((r) => resolve(r));
if (!roots.length) roots.push(resolve(import.meta.dirname, "../.."));

// The transcript.
const dir = mkdtempSync(join(tmpdir(), "claude-bench-"));
const id = "b3c4b3c4-0000-4000-8000-000000000100";
const file = join(dir, `${id}.jsonl`);
const fd = openSync(file, "w");
let size = 0;
const put = (r: object) => {
  const line = JSON.stringify(r) + "\n";
  size += writeSync(fd, line);
};
const cwd = "/Users/someone/code/project";
const common = { userType: "external", entrypoint: "cli", cwd, sessionId: id, version: "2.1.332", gitBranch: "main" };
let n = 0;
let parent: string | null = null;
const ts = () => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const text = (k: number) => "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(Math.ceil(k / 57)).slice(0, k);
const chained = (head: object, tail: object) => {
  const u = uuid();
  put({ parentUuid: parent, isSidechain: false, ...head, uuid: u, timestamp: ts(), ...tail, ...common });
  parent = u;
  return u;
};
const snapshot = { type: "prompt_snapshot", systemPrompt: [text(30_000)], tools: Array.from({ length: 40 }, (_, i) => ({ name: `Tool${i}`, description: text(300) })) };
put({ type: "permission-mode", permissionMode: "default", sessionId: id });
let turn = 0;
const agentId = "a0b1c2d3e4f5";
while (size < MIB * 1024 * 1024) {
  turn++;
  const prompt = turn === 1 ? "Plan the migration of the billing service" : `Step ${turn}: carry on with the next part`;
  put({ type: "queue-operation", operation: "enqueue", timestamp: ts(), sessionId: id, content: prompt });
  chained({ promptId: `p${turn}`, type: "user", message: { role: "user", content: prompt } }, { permissionMode: "default", promptSource: "user" });
  chained({ attachment: snapshot }, { type: "attachment", rendered: [{ content: text(2000) }], renderedRole: "system" });
  chained({ attachment: { type: "skill_listing", content: text(8000) } }, { type: "attachment" });
  for (let step = 0; step < 6; step++) {
    put({ type: "api-request-blob", sessionId: id, hash: `h${n}`, message: { role: "user", content: [{ type: "text", text: text(3000) }] } });
    put({ type: "api-request", sessionId: id, id: `r${n}`, timestamp: ts(), version: "2.1.332", params: { model: "claude-opus-5-5", max_tokens: 64000 }, tail: [`h${n}`] });
    const msg = `msg_${turn}_${step}`;
    chained({ message: { model: "claude-opus-5-5", id: msg, type: "message", role: "assistant", content: [{ type: "thinking", thinking: "", signature: text(800) }], stop_reason: null, usage: { input_tokens: 10, output_tokens: 20 } }, requestId: `req_${n}` }, { type: "assistant" });
    const call = `toolu_${turn}_${step}`;
    const agent = turn === 2 && step === 0;
    chained({ message: { model: "claude-opus-5-5", id: msg, type: "message", role: "assistant", content: [agent ? { type: "tool_use", id: call, name: "Agent", input: { description: "Survey the code", prompt: "Look around" } } : { type: "tool_use", id: call, name: "Read", input: { file_path: `src/f${step}.ts` } }], stop_reason: "tool_use", usage: { input_tokens: 10, output_tokens: 20 } }, requestId: `req_${n}` }, { type: "assistant" });
    chained({ promptId: `p${turn}`, type: "user", message: { role: "user", content: [{ tool_use_id: call, type: "tool_result", content: agent ? "Surveyed." : text(12_000) }] } }, agent ? { toolUseResult: { agentId, status: "completed" } } : { toolUseResult: { type: "text", file: { filePath: `src/f${step}.ts`, content: text(12_000) } } });
    chained({ attachment: { type: "total_tokens_reminder", content: text(400) } }, { type: "attachment" });
  }
  chained({ message: { model: "claude-opus-5-5", id: `msg_${turn}_end`, type: "message", role: "assistant", content: [{ type: "text", text: `Turn ${turn} done. ${text(600)}` }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 20 } } }, { type: "assistant" });
  chained({ type: "system", subtype: "turn_duration", durationMs: 4000 }, { isMeta: false });
  put({ type: "api-request-shape", sessionId: id, shapeHash: `s${turn}`, timestamp: ts(), shape: { system: [{ type: "text", text: text(20_000) }] } });
  put({ type: "file-history-snapshot", messageId: `m${turn}`, snapshot: { trackedFileBackups: { "src/a.ts": { content: text(10_000) } } }, isSnapshotUpdate: false });
  put({ type: "last-prompt", lastPrompt: prompt, leafUuid: parent, sessionId: id });
  put({ type: "cost-state", sessionId: id, totalCostUSD: turn });
  if (turn % 40 === 0) {
    // A compaction: the boundary continues the chain through logicalParentUuid.
    const before = parent;
    parent = null;
    chained({ type: "system", subtype: "compact_boundary", content: "Conversation compacted", compactMetadata: { trigger: "auto", preTokens: 180_000 } }, { logicalParentUuid: before });
    chained({ type: "user", message: { role: "user", content: "This session is being continued from a previous conversation." } }, { isCompactSummary: true });
  }
}
put({ type: "custom-title", customTitle: "Billing migration", sessionId: id });
put({ type: "ai-title", aiTitle: "Billing", sessionId: id });
closeSync(fd);
// The subagent's own transcript.
mkdirSync(join(dir, id, "subagents"), { recursive: true });
const sub = openSync(join(dir, id, "subagents", `agent-${agentId}.jsonl`), "w");
writeSync(sub, [
  { parentUuid: null, isSidechain: true, type: "user", message: { role: "user", content: "Look around" }, uuid: "s1", agentId },
  { parentUuid: "s1", isSidechain: true, type: "assistant", message: { id: "sm1", role: "assistant", content: [{ type: "tool_use", id: "st1", name: "Grep", input: { pattern: "x" } }] }, uuid: "s2", agentId },
  { parentUuid: "s2", isSidechain: true, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "st1", content: "found" }] }, uuid: "s3", agentId },
  { parentUuid: "s3", isSidechain: true, type: "assistant", message: { id: "sm2", role: "assistant", content: [{ type: "text", text: "Surveyed." }] }, uuid: "s4", agentId },
].map((r) => JSON.stringify(r)).join("\n") + "\n");
closeSync(sub);

console.log(`node ${process.version}; transcript ${(statSync(file).size / 1024 / 1024).toFixed(1)} MiB, ${turn} turns; time and peak RSS of the process, median of 3`);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
for (const root of roots) {
  const rev = execFileSync("git", ["-C", root, "log", "-1", "--format=%h %s"], { encoding: "utf8" }).trim();
  console.log(`\n${rev}  (${root})`);
  for (const op of OPS) {
    const runs: { ms: number; rssMb: number; out: unknown }[] = [];
    for (let i = 0; i < 3; i++) runs.push(JSON.parse(execFileSync(process.execPath, [import.meta.filename, "--op", root, op, file], { encoding: "utf8", maxBuffer: 1 << 20 })));
    console.log(`  ${op.padEnd(16)} ${median(runs.map((r) => r.ms)).toFixed(0).padStart(6)} ms ${median(runs.map((r) => r.rssMb)).toFixed(0).padStart(6)} MB   ${JSON.stringify(runs[0]!.out)}`);
  }
}
