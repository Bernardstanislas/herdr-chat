// The proxies a chat's agent talks to Herdr through (core.ts, app.ts), in the host's own run folder. Their
// addresses go only into the agent's environment (providers/env.ts): the host itself uses the real sockets.
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { IS_WIN } from "../platform.ts";
import { coreTemplates, startCoreProxy } from "./core.ts";
import { startAppProxy } from "./app.ts";

/**
 * bin/as-chat: `<agent>` there starts that agent as a sub-agent chat. By the host's entry (host/main.ts in a clone,
 * host/main.js in a release, where this module is bundled into it).
 */
export const AS_CHAT = resolve(dirname(process.argv[1] ?? "."), "..", "bin", "as-chat");

/**
 * The host's own PATH without bin/as-chat. A sub-agent chat's host inherits it from the run the core proxy
 * rewrote, and must start the real agent, not itself again.
 */
export function dropAsChat(path: string | undefined): string | undefined {
  return path?.split(":").filter((p) => p !== AS_CHAT).join(":");
}

/**
 * Starts both proxies; returns the agent's variables for them ({} on Windows, where Node can't serve the app's
 * AF_UNIX socket, or when neither can start). A failure is logged: the agent then talks to Herdr directly.
 */
export async function startProxies(o: { appHome: string; cwd: string; log: (m: string) => void }): Promise<Record<string, string>> {
  if (IS_WIN) return {};
  const core = process.env.HC_SOCKET || process.env.HC_TERMINAL_SOCKET || null;
  // Short: a Unix socket's path is at most 104 bytes on macOS.
  const dir = join(tmpdir(), `herdr-chat-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const env: Record<string, string> = {};
  if (core) {
    try {
      const path = join(dir, "core.sock");
      (await startCoreProxy({ path, core, asChat: AS_CHAT, templates: coreTemplates(process.env, homedir()), hostPath: process.env.PATH ?? "", cwd: o.cwd, log: o.log })).unref();
      env.HC_SOCKET = env.HC_TERMINAL_SOCKET = path;
    } catch (e) {
      o.log(`core proxy: not started: ${e}`);
    }
  }
  try {
    const home = join(dir, "app");
    (await startAppProxy({ dir: home, real: o.appHome, core, cwd: o.cwd, read: (f) => readFileSync(f, "utf8"), log: o.log })).unref();
    env.HERDR_APP_HOME = home;
  } catch (e) {
    o.log(`app proxy: not started: ${e}`);
  }
  return env;
}
