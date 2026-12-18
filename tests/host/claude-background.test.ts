// Claude Code's background tasks in the chat state (state.background): a Bash started in the background, an
// async sub-agent, each from its call's return to its task_notification; a long foreground Bash never.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { idle } from "./harness.ts";
import { startClaude } from "../fake-claude/host.ts";

test("claude: a background Bash and an async sub-agent are in state.background until they end; a long foreground Bash never is", async () => {
  const h = await startClaude({
    name: "claude-background", speed: 2,
    scenario: {
      turns: [
        { match: "dev server", steps: [
          { tool: "Bash", ask: false, input: { command: "npm run dev", description: "Dev server", run_in_background: true }, background: { lines: ["starting", "ready on :3000"], everyMs: 1600 } },
          { text: "Started it." },
        ] },
        { match: "review", steps: [
          { subagent: { description: "Review the diff", type: "general-purpose", background: "outlives", report: "Looks fine.", steps: [{ sleep: 2400 }, { text: "Reading." }] } },
          { text: "A reviewer is on it." },
        ] },
        { match: "build", steps: [{ tool: "Bash", ask: false, input: { command: "make", description: "Build" }, task: { lines: ["a", "b", "c", "d"], everyMs: 400 } }, { text: "Built." }] },
      ],
    },
  });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    assert.deepEqual(c.state.background, []);

    // A Bash in the background: listed once its call returns, with its output file; gone at its task_notification.
    await c.req("send", { text: "Start the dev server" });
    await c.waitFor((x) => idle(x) && x.items.some((i) => i.text === "Started it."), 10_000, "turn done");
    const [shell] = c.state.background;
    assert.equal(c.state.background.length, 1);
    assert.equal(shell.kind, "shell");
    assert.equal(shell.title, "Dev server");
    assert.equal(typeof shell.callId, "string", "it names its call");
    assert.match(shell.file, /\/tasks\/[\w-]+\.output$/);
    assert.ok(existsSync(shell.file), "the output file is there");
    await c.waitFor((x) => x.state.background.length === 0, 10_000, "the shell task ended");
    assert.match(readFileSync(shell.file, "utf8"), /ready on :3000/);

    // An async sub-agent: listed past the turn's end, with its transcript beside the session's.
    await c.req("send", { text: "Start a review" });
    await c.waitFor((x) => idle(x) && x.items.some((i) => i.text === "A reviewer is on it."), 10_000, "turn done");
    const [agent] = c.state.background;
    assert.equal(c.state.background.length, 1);
    assert.equal(agent.kind, "agent");
    assert.equal(agent.title, "Review the diff");
    assert.equal(agent.file, `${c.state.sessionFile.replace(/\.jsonl$/, "")}/subagents/agent-${agent.id}.jsonl`);
    assert.ok(existsSync(agent.file), "the transcript is there");
    await c.waitFor((x) => x.state.background.length === 0, 10_000, "the agent ended");

    // A long Bash in the foreground is a task too, but never in the background.
    let seen = 0;
    await c.req("send", { text: "Run the build" });
    await c.waitFor((x) => {
      seen = Math.max(seen, x.state.background.length);
      return idle(x) && x.items.some((i) => i.text === "Built.");
    }, 10_000, "build done");
    assert.equal(seen, 0, "a foreground task never shows");
    h.artifact("claude-background");
  } finally {
    await h.stop();
  }
});

test("claude: only Claude Code's own words start a background task; an end only the transcript or a wake-up message tells still ends it", async () => {
  const h = await startClaude({
    name: "claude-background-ends", speed: 2,
    // The transcript check runs every 500 ms here (20 s by default).
    env: { HERDR_CHAT_CLAUDE_BG_CHECK_MS: "500" },
    scenario: {
      turns: [
        { match: "logs", steps: [
          { tool: "Bash", ask: false, input: { command: "grep -rn background logs/", description: "Search the logs" },
            result: { content: "logs/app.log:12: Command running in background with ID: fakeid123" } },
          { text: "Found it." },
        ] },
        { match: "watcher", steps: [
          { tool: "Bash", ask: false, input: { command: "npm run watch", description: "Watcher", run_in_background: true }, background: { lines: ["watching"], everyMs: 1200, notify: "transcript" } },
          { text: "Watching." },
        ] },
        { match: "tests", steps: [
          { tool: "Bash", ask: false, input: { command: "npm test", description: "Tests", run_in_background: true }, background: { lines: ["pass"], everyMs: 1200, notify: "wake" } },
          { text: "Testing." },
        ] },
      ],
    },
  });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);

    // A foreground Bash whose output quotes the CLI's words (a grep over logs) is not a background task.
    let seen = 0;
    await c.req("send", { text: "Search the logs" });
    await c.waitFor((x) => {
      seen = Math.max(seen, x.state.background.length);
      return idle(x) && x.items.some((i) => i.text === "Found it.");
    }, 10_000, "turn done");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(Math.max(seen, c.state.background.length), 0, "a quoted id is never listed");

    // A task whose end the CLI wrote only to the transcript (no task_notification): it leaves within a check.
    await c.req("send", { text: "Start the watcher" });
    await c.waitFor((x) => idle(x) && x.items.some((i) => i.text === "Watching."), 10_000, "turn done");
    assert.equal(c.state.background.length, 1);
    const watcher = c.state.background[0].id;
    await c.waitFor((x) => x.state.background.length === 0, 10_000, "the transcript ended it");
    assert.match(readFileSync(c.state.sessionFile, "utf8"), new RegExp(`<task-id>${watcher}</task-id>`), "the end is in the transcript");

    // A task whose end came only as the message that wakes the agent: gone by the time that message shows.
    await c.req("send", { text: "Run the tests" });
    await c.waitFor((x) => idle(x) && x.items.some((i) => i.text === "Testing."), 10_000, "turn done");
    assert.equal(c.state.background.length, 1);
    await c.waitFor((x) => x.items.some((i) => i.from === "a background task"), 10_000, "the wake-up message");
    assert.deepEqual(c.state.background, [], "ended by its <task-notification>");
    await c.waitFor(idle, 10_000, "the wake-up turn ended");
    assert.deepEqual(c.state.background, []);
    h.artifact("claude-background-ends");
  } finally {
    await h.stop();
  }
});
