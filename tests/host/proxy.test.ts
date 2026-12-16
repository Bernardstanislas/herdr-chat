// An agent in a chat starts other agents the Herdr way (`hc run`, `herdr-app do tab.new --argv …`). Its host gives
// it proxies for Herdr's sockets (host/proxy): agents it starts open as chats, anything else goes through. Here the
// agent is fake-pi, which runs the commands in its own environment (an `exec` step) against a fake core and app
// (tests/fake-core), as `hc` and `herdr-app` would send them (tests/fake-core/rpc.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ROOT, startHost, idle, type Host } from "./harness.ts";

const WIN = process.platform === "win32";
const RPC = join(ROOT, "tests", "fake-core", "rpc.mjs");
const AS_CHAT = join(ROOT, "bin", "as-chat");

async function fakeHerdr() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hcp-")));
  const app = join(dir, "app");
  mkdirSync(join(app, "mods", "chat"), { recursive: true });
  writeFileSync(join(app, "settings.json"), "{}");
  const log = join(dir, "requests.jsonl");
  const core = join(dir, "core.sock");
  const proc = spawn(process.execPath, [join(ROOT, "tests", "fake-core", "core.mjs"), "--core", core, "--app", join(app, "herdr-app.sock"), "--log", log], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((r) => proc.stdout!.once("data", () => r()));
  // A template the person has (as `hc templates` lists them), and pi-chat (the install's).
  const templates = join(dir, "config", "herdr-core", "templates");
  mkdirSync(templates, { recursive: true });
  writeFileSync(join(templates, "reviewer.md"), "---\ndescription: a reviewer\ncommand: pi --model x/reviewer --thinking high\n---\nReview the change.\n");
  writeFileSync(join(templates, "printer.md"), "---\ncommand: claude -p\n---\nSay hi.\n");
  writeFileSync(join(templates, "pi-chat.md"), "---\ncommand: '/opt/herdr-chat/bin/herdr-chat-subagent' --provider pi\n---\nYou are a sub-agent.\n");
  return {
    dir, app, core, proc,
    requests: (): any[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []),
    env: { HC_SOCKET: core, HC_TERMINAL_SOCKET: core, HERDR_APP_HOME: app, HC_TERMINAL_ID: "t-parent", XDG_CONFIG_HOME: join(dir, "config") },
  };
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** One fake-pi turn: each exec in turn, as bash tools. */
const execs = (lines: string[]) => ({ default: [{ assistant: { text: "On it." } }, ...lines.map((exec) => ({ exec })), { assistant: { text: "Done." } }] });
const outputs = (h: Host) => h.items("tool").map((t: any) => JSON.stringify(t)).map((s: string) => {
  const m = /"(?:output|text)":"((?:\\.|[^"\\])*)"/.exec(s);
  return m ? JSON.parse(`"${m[1]}"`) : "";
});
async function turn(h: Host, n: number) {
  h.writeStdin("\u001b[200~go\u001b[201~\r");
  await h.client.waitFor((x) => idle(x) && x.items.filter((i) => i.kind === "tool" && i.status !== "running" && i.status !== "pending").length >= n, 15_000, `${n} commands ran`);
}

test("the core proxy: a chat-able agent run gets bin/as-chat first on its PATH and a label; `pi -p` and a print template stay terminals and say why; a TUI template, pi-chat and a framed stream go through", { skip: WIN && "no proxies on Windows" }, async () => {
  const herdr = await fakeHerdr();
  const runs = [
    { argv: ["pi", "--model", "x/y", "review the diff"], name: "h", env: {}, labels: {} },
    { argv: ["pi", "-p", "hello"], env: {}, labels: {} },
    { argv: [], line: "claude --model opus 'fix the test'", env: { PATH: "/custom/bin" }, labels: { team: "a" } },
    { argv: ["reviewer", "the parser"], env: {}, labels: {} },
    { argv: ["printer"], env: {}, labels: {} },
    { argv: ["pi-chat", "a task"], env: {}, labels: {} },
    { argv: ["sh", "-c", "echo hi"], env: {}, labels: {} },
  ];
  const lines = [...runs.map((p) => `node ${RPC} core ${q(JSON.stringify(p))}`), `node ${RPC} framed`];
  const h = await startHost({ name: "core-proxy", scenario: execs(lines), env: herdr.env, speed: 1 });
  try {
    await turn(h, lines.length);
    const sent = herdr.requests().filter((r) => r.method === "terminal.run").map((r) => r.params);
    assert.equal(sent.length, runs.length, "every run reached the core");
    const host = process.env.PATH!;
    const asChat = (p: any) => p.env.PATH?.startsWith(`${AS_CHAT}:`);

    // pi --model … "task": the same argv, bin/as-chat first on the host's PATH, the label. The core still parents it.
    assert.deepEqual(sent[0].argv, runs[0]!.argv);
    assert.equal(sent[0].env.PATH, `${AS_CHAT}:${host}`);
    assert.deepEqual(sent[0].labels, { "herdr-chat.launched": "1" });
    assert.equal(sent[0].name, "h");
    assert.equal(sent[0].caller, undefined, "params are the client's own: nothing else added");
    // A plain line: the run's own PATH kept after bin/as-chat, its labels kept.
    assert.equal(sent[2].env.PATH, `${AS_CHAT}:/custom/bin`);
    assert.deepEqual(sent[2].labels, { team: "a", "herdr-chat.launched": "1" });
    assert.equal(sent[2].line, runs[2]!.line);
    // A template whose command is an agent's TUI: rewritten; its words stay the core's task.
    assert.ok(asChat(sent[3]));
    assert.deepEqual(sent[3].argv, ["reviewer", "the parser"]);
    // Unchanged: pi -p, a print template, pi-chat (already a chat), a plain program.
    for (const i of [1, 4, 5, 6]) assert.deepEqual(sent[i], runs[i], `run ${i} goes through unchanged`);

    // What hc prints for each (the response's output): the reason for the two that stay terminals.
    const out = outputs(h);
    const result = (i: number) => JSON.parse(out[i]!).result;
    assert.equal(result(1).output, "herdr-chat: opened as a terminal: -p is a print mode\n");
    assert.equal(result(4).output, "herdr-chat: opened as a terminal: -p is a print mode\n");
    for (const i of [0, 2, 3, 5, 6]) assert.equal(result(i).output, "", `run ${i}: no note`);
    assert.equal(out[runs.length]!.trim(), "echoed", "after a framed hello, bytes pass both ways unchanged");
    assert.match(herdr.requests().find((r) => r.method === "hello")?.method ?? "", /hello/);
  } finally {
    await h.stop();
    herdr.proc.kill();
  }
});

test("the app proxy: tab.new and space.new with an agent's argv open a chat tab (the chat's props, its task) and reply with its chat and terminal; a refused one says why; other commands pass", { skip: WIN && "no proxies on Windows" }, async () => {
  const herdr = await fakeHerdr();
  const cmds = [
    { do: "tab.new", args: { argv: ["pi", "--model", "x/y", "fix it"], task: "and test it", name: "fixer", focus: false } },
    { do: "space.new", args: { argv: ["claude", "--effort", "high"], folder: "/tmp/wt", name: "worktree" } },
    { do: "tab.new", args: { argv: ["codex", "exec", "x"] } },
    { do: "status", args: null },
  ];
  const lines = cmds.map((c) => `node ${RPC} app ${q(JSON.stringify(c))}`);
  const h = await startHost({ name: "app-proxy", scenario: execs(lines), env: herdr.env, speed: 1 });
  try {
    await turn(h, lines.length);
    const sent = herdr.requests().filter((r) => r.via === "app");
    const replies = outputs(h).map((o) => JSON.parse(o));

    // tab.new → the chat mod in a tab, with New chat's props plus the agent's chat args and the first message.
    const tab = sent[0];
    assert.equal(tab.do, "tab.new");
    assert.equal(tab.args.mod, "chat");
    assert.equal(tab.args.argv, undefined);
    assert.equal(tab.args.name, "fixer");
    assert.equal(tab.args.focus, false);
    assert.match(tab.args.props.chat, /^c-[0-9a-f]{8}$/);
    assert.deepEqual({ ...tab.args.props, chat: "-" }, { chat: "-", provider: "pi", cwd: h.cwd, args: ["--model", "x/y"], task: "fix it\n\nand test it" });
    assert.equal(replies[0].chat, tab.args.props.chat);
    assert.match(replies[0].terminal, /^t\d+$/, "the chat host's terminal, for hc wait");

    // space.new → the space, the chat's tab in it, then its shell tab closed.
    assert.deepEqual(sent.slice(1, 4).map((r) => r.do), ["space.new", "tab.new", "tab.close"]);
    assert.deepEqual(sent[1].args, { folder: "/tmp/wt", name: "worktree" });
    assert.equal(sent[2].args.space, "sp1");
    assert.deepEqual({ ...sent[2].args.props, chat: "-" }, { chat: "-", provider: "claude", cwd: "/tmp/wt", args: ["--effort", "high"] });
    assert.deepEqual(sent[3].args, { id: "tb-shell", confirmed: true });
    assert.equal(replies[1].space, "sp1");
    assert.equal(replies[1].chat, sent[2].args.props.chat);

    // codex exec: the app gets it unchanged; the reply says why it's a terminal.
    assert.deepEqual(sent[4], { via: "app", ...cmds[2] });
    assert.equal(replies[2]["herdr-chat"], "opened as a terminal: exec is a subcommand, not a session");
    // Anything else: through, unchanged.
    assert.deepEqual(sent[5], { via: "app", ...cmds[3] });
    assert.deepEqual(replies[3], { echo: cmds[3] });
  } finally {
    await h.stop();
    herdr.proc.kill();
  }
});
