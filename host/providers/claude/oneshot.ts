// One answer from Claude Code's model outside the chat's session (the adapter's `oneShot`: the chat's
// generated title, host/titles.ts): `claude -p` with the prompt on stdin, its text answer on stdout.
// Nothing of the person's setup runs with it: no tools, no MCP servers, no settings (so no hooks or
// plugins), no session saved, and a neutral folder (no project CLAUDE.md). Their login and the agent's
// environment (settings.json `claude.env`, e.g. CLAUDE_CONFIG_DIR) are the chat's.
import { tmpdir } from "node:os";
import { agentEnv } from "../env.ts";
import { killGroup, spawnResolved } from "../../process.ts";

/** The model when the person names none: Claude Code's alias for its small, cheap model. */
export const ONE_SHOT_MODEL = "haiku";
/** At most this much of the answer is kept. */
const MAX_OUT = 64 * 1024;

export function oneShotArgs(model: string | null): string[] {
  return ["-p", "--model", model ?? ONE_SHOT_MODEL, "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", ""];
}

export function claudeOneShot(command: string, prompt: string, o: { model: string | null; timeoutMs: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = agentEnv();
    delete env.NODE_OPTIONS; // as for the chat's own CLI
    const child = spawnResolved(command, oneShotArgs(o.model), { cwd: tmpdir(), env, stdio: ["pipe", "pipe", "pipe"], ownGroup: true });
    let out = "";
    let err = "";
    let done = false;
    const finish = (e: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (e) reject(e);
      else resolve(out);
    };
    const timer = setTimeout(() => {
      if (child.pid !== undefined) try { killGroup(child.pid, "SIGKILL"); } catch {}
      finish(new Error(`no answer in ${Math.round(o.timeoutMs / 1000)} s`));
    }, o.timeoutMs);
    child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      if (out.length < MAX_OUT) out += d;
    });
    child.stderr!.setEncoding("utf8").on("data", (d: string) => (err = (err + d).slice(-2000)));
    child.on("error", (e) => finish(e));
    child.on("close", (code, signal) => finish(code === 0 ? null : new Error(`exit ${code ?? signal}${err.trim() ? `: ${err.trim().split("\n").at(-1)}` : ""}`)));
    child.stdin!.on("error", () => {}); // a CLI that exits before reading it all
    child.stdin!.end(prompt);
  });
}
