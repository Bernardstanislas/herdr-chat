// An agent in a chat starts other agents the Herdr way (`hc run`, `herdr-app do tab.new --argv …`). Its host gives
// it proxies for Herdr's sockets (host/proxy): agents it starts open as chats, anything else goes through. Here the
// agent is fake-pi, which runs the commands in its own environment (an `exec` step) against a fake core and app
// (tests/fake-core), as `hc` and `herdr-app` would send them (tests/fake-core/rpc.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { HOST_ENTRY, ROOT, startHost, idle, type Host } from "./harness.ts";

const WIN = process.platform === "win32";
const RPC = join(ROOT, "tests", "fake-core", "rpc.mjs");
// The bin/as-chat beside the host under test (a clone's, or a release's with npm run test:built).
const AS_CHAT = join(dirname(HOST_ENTRY), "..", "bin", "as-chat");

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
    { argv: ["pi", "go"], on: "m1", env: {}, labels: {} },
    { argv: ["pi", "@brief.md"], env: {}, labels: {} },
    { argv: ["/usr/local/bin/codex", "-m", "gpt-5.5", "go"], env: {}, labels: {} },
  ];
  const lines = [...runs.map((p) => `node ${RPC} core ${q(JSON.stringify(p))}`), `node ${RPC} framed`,
    `node ${RPC} halfclose ${q(JSON.stringify({ argv: ["pi", "-p", "x"] }))}`];
  const h = await startHost({ name: "core-proxy", scenario: execs(lines), env: herdr.env, speed: 1 });
  try {
    await turn(h, lines.length);
    const sent = herdr.requests().filter((r) => r.method === "terminal.run").map((r) => r.params);
    assert.equal(sent.length, runs.length + 1, "every run reached the core");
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
    // Also unchanged: a run on another machine, a launch whose @file isn't there (a chat would fail to start).
    // An agent by its full path runs by its name, so bin/as-chat's codex is the one that starts.
    assert.deepEqual(sent[9].argv, ["codex", "-m", "gpt-5.5", "go"]);
    assert.ok(asChat(sent[9]));
    for (const i of [1, 4, 5, 6, 7, 8]) assert.deepEqual(sent[i], runs[i], `run ${i} goes through unchanged`);

    // What hc prints for each (the response's output): the reason for the two that stay terminals.
    const out = outputs(h);
    const result = (i: number) => JSON.parse(out[i]!).result;
    assert.equal(result(1).output, "herdr-chat: opened as a terminal: -p is a print mode\n");
    assert.equal(result(4).output, "herdr-chat: opened as a terminal: -p is a print mode\n");
    assert.equal(result(7).output, "herdr-chat: opened as a terminal: it runs on m1; chats run on this computer only\n");
    assert.equal(result(8).output, `herdr-chat: opened as a terminal: no file @brief.md in ${h.cwd}\n`);
    for (const i of [0, 2, 3, 5, 6, 9]) assert.equal(result(i).output, "", `run ${i}: no note`);
    assert.equal(out[runs.length]!.trim(), "echoed", "after a framed hello, bytes pass both ways unchanged");
    // A client that sends its last line without a newline and closes its side (`echo … | hc connect`) gets its reply.
    assert.equal(JSON.parse(out[runs.length + 1]!).result.output, "herdr-chat: opened as a terminal: -p is a print mode\n");
    assert.match(herdr.requests().find((r) => r.method === "hello")?.method ?? "", /hello/);
  } finally {
    await h.stop();
    herdr.proc.kill();
  }
});

test("the app proxy: an agent's tab, space or split starts the chat's host (its task, its args), then opens the chat attached to it, and replies with the chat and that host; a host that can't start, or a tab that can't open, opens nothing; a refused one says why; other commands pass", { skip: WIN && "no proxies on Windows" }, async () => {
  const herdr = await fakeHerdr();
  // What install wrote and the person's settings: the host, node, the agent's command, args and env.
  writeFileSync(join(herdr.app, "mods", "chat", "config.json"), JSON.stringify({ host: "/opt/hc/bin/herdr-chat-host", node: "/opt/node", pi: "/bin/pi" }));
  mkdirSync(join(herdr.app, "data", "herdr-chat"), { recursive: true });
  writeFileSync(join(herdr.app, "data", "herdr-chat", "settings.json"), JSON.stringify({ pi: { args: ["--offline"], env: { K: "v" } } }));
  const wt = join(herdr.dir, "wt");
  mkdirSync(wt);
  const cmds = [
    { do: "tab.new", args: { argv: ["pi", "--model", "x/y", "fix it"], task: "and test it", name: "fixer", focus: false } },
    { do: "space.new", args: { argv: ["claude", "--effort", "high"], folder: wt, name: "worktree" } },
    { do: "tab.new", args: { argv: ["codex", "exec", "x"] } },
    { do: "status", args: null },
    { do: "tab.new", args: { argv: ["pi"], folder: join(herdr.dir, "gone") } },
    { do: "tab.new", args: { argv: ["pi"], space: "sp-gone" } },
    { do: "tab.new", args: { argv: ["pi", "@missing.md"] } },
    { do: "tab.new", args: { argv: ["pi", "go"], folder: "~" } },
    { do: "space.new", args: { argv: ["pi"], name: "named", tab: "the chat" } },
    { do: "space.new", args: { argv: ["pi"], name: "doomed" } },
    { do: "tab.new", args: { argv: ["pi", "go"] } },
  ];
  const config = join(herdr.app, "mods", "chat", "config.json");
  const lines = cmds.map((c, i) => `${i === cmds.length - 1 ? `echo '{}' > ${q(config)} && ` : ""}node ${RPC} app ${q(JSON.stringify(c))}`);
  const h = await startHost({ name: "app-proxy", scenario: execs(lines), env: herdr.env, speed: 1 });
  try {
    await turn(h, lines.length);
    const sent = herdr.requests().filter((r) => r.via === "app");
    const hosts = herdr.requests().filter((r) => r.method === "terminal.run").map((r) => r.params);
    const killed = herdr.requests().filter((r) => r.method === "terminal.kill").map((r) => r.params.terminal);
    const replies = outputs(h).map((o) => JSON.parse(o));
    const state = join(herdr.app, "data", "herdr-chat");

    // tab.new: first the chat's host, as the chat mod starts one, with the launch's task and chat arguments after
    // the person's; then the tab, with New chat's props, its name and focus kept.
    const chat = replies[0].chat;
    assert.match(chat, /^c-[0-9a-f]{8}$/);
    assert.deepEqual(hosts[0], {
      argv: ["/usr/bin/env", "K=v", "HERDR_CHAT_NODE=/opt/node", "/opt/hc/bin/herdr-chat-host", "serve", "--chat", chat, "--cwd", h.cwd, "--state-dir", state, "--app-home", herdr.app,
        "--provider", "pi", "--task=fix it\n\nand test it", "--pi", "/bin/pi", "--", "--offline", "--model", "x/y"],
      cwd: h.cwd, keep: true, no_parent: true, labels: { "herdr-chat.chat": chat, "herdr-chat.role": "host" },
    });
    const tab = sent[0];
    assert.deepEqual(tab, { via: "app", do: "tab.new", args: { name: "fixer", focus: false, mod: "chat", props: { chat, provider: "pi", cwd: h.cwd } } });
    assert.equal(replies[0].terminal, "t1", "the host's terminal, for hc wait");

    // space.new → its host, the space, the chat's tab in it, then its shell tab closed.
    assert.deepEqual(sent.slice(1, 4).map((r) => r.do), ["space.new", "tab.new", "tab.close"]);
    assert.deepEqual(sent[1].args, { folder: wt, name: "worktree" });
    assert.deepEqual(sent[2].args, { name: "claude", space: "sp1", mod: "chat", props: { chat: replies[1].chat, provider: "claude", cwd: wt } });
    assert.deepEqual(sent[3].args, { id: "tb-shell", confirmed: true });
    assert.equal(hosts[1].cwd, wt);
    assert.ok(!hosts[1].argv.some((a: string) => a.startsWith("--task")), "no words: no task");
    assert.deepEqual(hosts[1].argv.slice(-3), ["--", "--effort", "high"]);
    assert.equal(replies[1].space, "sp1");
    assert.equal(replies[1].terminal, "t2");

    // codex exec: the app gets it unchanged; the reply says why it's a terminal.
    assert.deepEqual(sent[4], { via: "app", ...cmds[2] });
    assert.equal(replies[2]["herdr-chat"], "opened as a terminal: exec is a subcommand, not a session");
    // Anything else: through, unchanged.
    assert.deepEqual(sent[5], { via: "app", ...cmds[3] });
    assert.deepEqual(replies[3], { echo: cmds[3] });

    // A host that ends before it registers (a folder that doesn't exist): no tab, an error, the host ended.
    assert.match(replies[4].error, /^herdr-chat: the chat's host didn't start \(its log: .*\.log\)$/);
    assert.equal(hosts[2].cwd, join(herdr.dir, "gone"));
    // A tab the app can't open: the app's error, and the host it started ended (no chat would ever show it).
    assert.equal(replies[5].error, "no such space: sp-gone");
    assert.deepEqual(killed.slice(0, 2), ["t3", "t4"]);
    assert.equal(sent[6].args.space, "sp-gone");

    // An @file that isn't there: the app gets the command unchanged, the reply says why (as a TUI would show it).
    assert.deepEqual(sent[7], { via: "app", ...cmds[6] });
    assert.match(replies[6]["herdr-chat"], /^opened as a terminal: can't read an @file: .*missing\.md/);
    // A folder of ~: the home folder.
    assert.equal(hosts[4].cwd, homedir());
    assert.equal(sent[8].args.props.cwd, homedir());
    // space.new's tab name is the chat's tab.
    assert.deepEqual(sent.slice(9, 12).map((r) => r.do), ["space.new", "tab.new", "tab.close"]);
    assert.equal(sent[9].args.tab, undefined);
    assert.equal(sent[10].args.name, "the chat");
    // A space made for a chat whose tab can't open: closed, and the host ended.
    assert.deepEqual(sent.slice(12, 15).map((r) => [r.do, r.args.id ?? r.args.name]), [["space.new", "doomed"], ["tab.new", "pi"], ["space.close", "sp-gone"]]);
    assert.equal(sent[14].args.confirmed, true);
    assert.deepEqual(killed.slice(2), [`t${hosts.length}`]);
    // No host in config.json: the command goes to the app as it is, and says why.
    assert.deepEqual(sent[15], { via: "app", ...cmds[10] });
    assert.equal(replies[10]["herdr-chat"], "opened as a terminal: mods/chat/config.json names no host");
    assert.equal(sent.length, 16);
  } finally {
    await h.stop();
    herdr.proc.kill();
  }
});
