// An agent a chat starts: its TUI command line, as a parent agent writes it after `hc run … <agent>`,
// read for a chat (each adapter's table): what the chat runs with, its first message, or why it stays a TUI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tuiLaunch } from "../../host/providers/index.ts";

type Case = [argv: string[], want: { args?: string[]; task?: string | null; files?: string[] } | RegExp];

function check(provider: string, cases: Case[]): void {
  for (const [argv, want] of cases) {
    const got = tuiLaunch(provider, argv);
    const what = `${provider} ${argv.join(" ")}`;
    if (want instanceof RegExp) {
      assert.equal(got.chat, false, `${what}: stays a terminal`);
      if (!got.chat) assert.match(got.why, want, what);
      continue;
    }
    assert.ok(got.chat, `${what}: a chat (${!got.chat ? got.why : ""})`);
    if (!got.chat) continue;
    assert.deepEqual({ args: got.args, task: got.task, files: got.files }, { args: want.args ?? [], task: want.task ?? null, files: want.files ?? [] }, what);
  }
}

test("pi: model, thinking, system prompts, extensions and tools stay; @files and words are the first message; print modes and subcommands stay TUIs", () => {
  check("pi", [
    [[], {}],
    [["--model", "claude-code/claude-opus-5-5", "--thinking", "xhigh", "@/tmp/run/impl.task.md"],
      { args: ["--model", "claude-code/claude-opus-5-5", "--thinking", "xhigh"], files: ["/tmp/run/impl.task.md"] }],
    [["--tools", "read,grep,find", "-e", "/home/a/.pi/agent/hosts/hc-report.ts", "--append-system-prompt", "/tmp/sicko.md", "review", "the", "diff"],
      { args: ["--tools", "read,grep,find", "-e", "/home/a/.pi/agent/hosts/hc-report.ts", "--append-system-prompt", "/tmp/sicko.md"], task: "review the diff" }],
    [["--model=openai/gpt-5", "--no-skills", "-nc", "fix the flaky test"], { args: ["--model=openai/gpt-5", "--no-skills", "-nc"], task: "fix the flaky test" }],
    [["--provider", "anthropic", "--model", "opus", "--", "--not-an-option", "@notes.md"], { args: ["--provider", "anthropic", "--model", "opus"], task: "--not-an-option", files: ["notes.md"] }],
    [["-p", "summarise README"], /-p is a print mode/],
    [["--mode", "json", "hi"], /--mode/],
    [["--export", "s.jsonl"], /--export/],
    [["--list-models"], /--list-models/],
    [["install", "npm:pi-foo"], /install is a subcommand/],
    [["--continue"], /own session/],
    [["--plan", "do it"], /unknown option --plan/],
    [["--model"], /--model needs a value/],
    [["@shot.PNG", "what is this"], /@shot\.PNG is an image: images aren't sent to a chat's first message yet/],
  ]);
});

test("claude: model, effort, permission mode and tool lists stay; the prompt is the first message; print, resume and subcommands stay TUIs", () => {
  check("claude", [
    [["--model", "opus", "--effort", "high", "--permission-mode", "acceptEdits", "review src/x.rs"],
      { args: ["--model", "opus", "--effort", "high", "--permission-mode", "acceptEdits"], task: "review src/x.rs" }],
    [["--allowedTools", "Read", "Grep", "--add-dir", "/tmp/shared", "--dangerously-skip-permissions", "--", "go"],
      { args: ["--allowedTools", "Read", "Grep", "--add-dir", "/tmp/shared", "--dangerously-skip-permissions"], task: "go" }],
    [["--append-system-prompt", "Stay in scope.", "@x.md is not a file to Claude"], { args: ["--append-system-prompt", "Stay in scope."], task: "@x.md is not a file to Claude" }],
    [["-p", "hello"], /print mode/],
    [["-c"], /own session/],
    [["-r", "abc"], /own session/],
    [["mcp", "list"], /mcp is a subcommand/],
    [["--bg", "task"], /somewhere else/],
  ]);
});

test("codex: app-server ignores the TUI's options, so model, sandbox and approvals become -c keys; config overrides and features stay; the prompt is the first message; what has no chat form stays a TUI", () => {
  check("codex", [
    [["-m", "gpt-5.5", "-c", "model_reasoning_effort=\"high\"", "--enable", "web_search", "-s", "workspace-write", "-a", "on-request", "write the tests"],
      { args: ["-c", 'model="gpt-5.5"', "-c", "model_reasoning_effort=\"high\"", "--enable", "web_search", "-c", 'sandbox_mode="workspace-write"', "-c", 'approval_policy="on-request"'], task: "write the tests" }],
    [["--model=o3", "--sandbox=read-only"], { args: ["-c", 'model="o3"', "-c", 'sandbox_mode="read-only"'] }],
    [["--dangerously-bypass-approvals-and-sandbox", "go"], { args: ["-c", 'sandbox_mode="danger-full-access"', "-c", 'approval_policy="never"'], task: "go" }],
    [["-a", "untrusted", "x"], /approval_policy untrusted: a chat takes on-request, never/],
    [["-s", "everything"], /sandbox_mode everything/],
    [["-p", "work", "x"], /profile/],
    [["--oss"], /local provider/],
    [["--search"], /--search/],
    [["--add-dir", "/tmp"], /--add-dir/],
    [["-m"], /-m needs a value/],
    [["-i", "shot.png", "what is this"], /-i attaches images/],
    [["exec", "run the tests"], /exec is a subcommand/],
    [["review"], /review is a subcommand/],
    [["resume", "--last"], /resume is a subcommand/],
    [["-C", "/repo", "x"], /hc run --cwd/],
  ]);
});

test("agy, omp, devin: the prompt only; any option or subcommand stays a TUI and says so", () => {
  for (const [p, name] of [["agy", "Antigravity"], ["omp", "omp"], ["devin", "Devin"]] as const) {
    check(p, [
      [["refactor", "the parser"], { task: "refactor the parser" }],
      [[], {}],
      [["--model", "x", "go"], new RegExp(`${name}'s options aren't read for a chat yet \\(--model\\)`)],
      [["update"], /update is a subcommand/],
      [["fix", "the", "update", "script"], { task: "fix the update script" }],
    ]);
  }
  check("devin", [[["auth", "login"], /auth is a subcommand/]]);
  check("omp", [[["commit"], /commit is a subcommand/]]);
  check("agy", [[["conversations", "list"], /conversations is a subcommand/]]);
});
