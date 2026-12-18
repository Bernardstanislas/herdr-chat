// A generated title for the chat's tab (protocol.md v3.16): opt-in in the person's settings.json, made by the
// agent's small model (Claude Code: `claude -p --model haiku`) once the agent has answered, kept per session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { idle, sleep } from "./harness.ts";
import { startClaude } from "../fake-claude/host.ts";
import type { ClaudeHost } from "../fake-claude/host.ts";
import { cleanTitle } from "../../host/titles.ts";

/** A test dir whose state dir has the person's settings.json (the chat mod's state dir is where it lives). */
function withSettings(name: string, settings: object | null): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `pich-${name}-`)));
  if (settings) {
    mkdirSync(join(dir, "state"), { recursive: true });
    writeFileSync(join(dir, "state", "settings.json"), JSON.stringify(settings));
  }
  return dir;
}

const prints = (h: ClaudeHost) => h.inputs().filter((r) => r.type === "_print");
const answered = (text: string) => (x: any) => idle(x) && x.items.some((i: any) => i.kind === "assistant" && i.text === text);
const SCENARIO = {
  turns: [
    { match: "^/Users", steps: [{ text: "That file holds the session registry." }] },
    { match: "lock", steps: [{ text: "Moved the lock next to it." }] },
  ],
};
const FIRST = "/Users/user/src/app/host/registry.ts";

test("titles: off by default, the agent's model is never asked", async () => {
  const h = await startClaude({ name: "titles-off", scenario: SCENARIO, dir: withSettings("titles-off", { cost: false }) });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: FIRST });
    await c.waitFor(answered("That file holds the session registry."), 10_000);
    await c.req("send", { text: "Now move the lock" });
    await c.waitFor(answered("Moved the lock next to it."), 10_000);
    await sleep(500);
    assert.deepEqual(prints(h), [], "no `claude -p` call for a title");
    assert.equal(c.state.generatedTitle, null);
  } finally {
    await h.stop();
  }
});

test("titles: on, the tab's title comes after the first answer, cleaned and cut, once per session; kept across a restart", async () => {
  const dir = withSettings("titles-on", { titles: { enabled: true } });
  const h = await startClaude({
    name: "titles-on", dir,
    scenario: { ...SCENARIO, print: { text: '\nTitle: "Refactor the session registry and its lock files."\n', delayMs: 200 } },
  });
  let file: string;
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: FIRST });
    await c.waitFor(answered("That file holds the session registry."), 10_000);
    await c.waitFor((x) => x.state.generatedTitle !== null, 5000, "the generated title");
    assert.equal(c.state.generatedTitle, "Refactor the session registry", "no label, quotes or final period; cut at 32 characters on a word");
    await h.waitTitle("Refactor the session registry"); // the host's terminal title (Herdr's toasts) too

    const [p] = prints(h);
    assert.ok(p, "one `claude -p` call");
    assert.deepEqual(p.argv, ["-p", "--model", "haiku", "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", ""],
      "Claude Code's small model, nothing of the person's setup (tools, MCP, settings), no session saved");
    assert.equal(realpathSync(p.cwd), realpathSync(tmpdir()), "run outside the project");
    assert.match(p.prompt, /in English/);
    assert.ok(p.prompt.includes(`What the person asked:\n- ${FIRST}`), "the first ask");
    assert.ok(p.prompt.includes("The start of the agent's answer:\nThat file holds the session registry."), "the first answer");

    await c.req("send", { text: "Now move the lock" });
    await c.waitFor(answered("Moved the lock next to it."), 10_000);
    await sleep(300);
    assert.equal(prints(h).length, 1, "asked once per session");
    file = c.state.sessionFile;
    const kept = JSON.parse(readFileSync(join(h.stateDir, "titles.json"), "utf8"));
    assert.deepEqual(Object.values(kept), ["Refactor the session registry"], "kept in the state dir, by session");
    assert.ok(Object.keys(kept)[0]!.startsWith("claude:"));
  } finally {
    await h.stop();
  }

  // The chat restarts on its session: the kept title, without asking again (the model would now say something else).
  const again = await startClaude({ name: "titles-on-again", dir, scenario: { ...SCENARIO, print: { text: "Another title" } } });
  try {
    const c = again.client;
    await c.waitFor((x) => idle(x) && x.items.some((i: any) => i.kind === "assistant"), 10_000, "the resumed history");
    assert.equal(c.state.sessionFile, file);
    assert.equal(c.state.generatedTitle, "Refactor the session registry");
    await sleep(300);
    assert.equal(prints(again).length, 1, "not asked again (fake-claude's log is the dir's: the first host's call only)");
    // A new session has no title until it is asked its own.
    await c.req("new_session", {});
    await c.waitFor((x) => idle(x) && x.state.sessionFile !== file, 10_000);
    assert.equal(c.state.generatedTitle, null, "a new session starts without the last one's title");
    await c.req("send", { text: "Now move the lock" });
    await c.waitFor(answered("Moved the lock next to it."), 10_000);
    await c.waitFor((x) => x.state.generatedTitle === "Another title", 5000, "the new session's own title");
  } finally {
    await again.stop();
  }
});

test("titles: the model and language from the settings reach the call", async () => {
  const h = await startClaude({
    name: "titles-lang", scenario: { ...SCENARIO, print: { text: "Registre des sessions" } },
    dir: withSettings("titles-lang", { titles: { enabled: true, model: "sonnet", language: "French" } }),
  });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: FIRST });
    await c.waitFor((x) => x.state.generatedTitle === "Registre des sessions", 10_000, "the title");
    const [p] = prints(h);
    assert.equal(p.argv[p.argv.indexOf("--model") + 1], "sonnet");
    assert.match(p.prompt, /in French/);
    assert.match(p.prompt, /^You name a work conversation/, "the prompt itself stays in English");
  } finally {
    await h.stop();
  }
});

test("titles: a failed call leaves no title and isn't retried by this host", async () => {
  const h = await startClaude({
    name: "titles-fail", scenario: { ...SCENARIO, print: { exit: 1, stderr: "API Error: 529 overloaded" } },
    dir: withSettings("titles-fail", { titles: { enabled: true } }),
  });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: FIRST });
    await c.waitFor(answered("That file holds the session registry."), 10_000);
    const t0 = Date.now();
    while (!prints(h).length && Date.now() - t0 < 5000) await sleep(20);
    assert.equal(prints(h).length, 1, "asked");
    await c.req("send", { text: "Now move the lock" });
    await c.waitFor(answered("Moved the lock next to it."), 10_000);
    await sleep(300);
    assert.equal(c.state.generatedTitle, null, "no title");
    assert.equal(prints(h).length, 1, "not asked again: each try costs a call");
    assert.equal(c.items.filter((i: any) => i.kind === "notice").length, 0, "nothing to see in the chat: the tab keeps its first-line name");
  } finally {
    await h.stop();
  }
});

test("titles: an answer is cleaned into a short title", () => {
  assert.equal(cleanTitle("«Fix the login bug.»"), "Fix the login bug");
  assert.equal(cleanTitle("**Fix the login bug**"), "Fix the login bug");
  assert.equal(cleanTitle("`Speed up the build`!"), "Speed up the build");
  assert.equal(cleanTitle("Title: Migrate the database to Postgres sixteen"), "Migrate the database to Postgres");
  assert.equal(cleanTitle("Supercalifragilisticexpialidocious-refactoring"), "Supercalifragilisticexpialidocio");
  assert.equal(cleanTitle("  \n\"\"\n"), null);
});
