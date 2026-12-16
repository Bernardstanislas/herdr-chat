// The app proxy: the Herdr app home a chat's agent gets as HERDR_APP_HOME. A folder of links to the real home's
// entries, whose herdr-app.sock is this proxy. `space.new`, `tab.new`, `pane.split` and `terminal.open` with an
// agent's argv open a chat instead: the proxy starts the chat's host (as the chat mod would), then opens the chat
// mod, as New chat opens one, which attaches to it. The reply gains the chat's id and its host's terminal.
// Anything else goes to the app unchanged.
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { agentOf, tuiLaunch } from "../providers/index.ts";
import { composeTask, expandHome } from "../subagent.ts";
import { readRegistry } from "../registry.ts";
import { readChatConfig, type ChatConfig } from "../settings.ts";

type Json = Record<string, unknown>;
export const APP_SOCKET = "herdr-app.sock";
const OPENS = ["tab.new", "space.new", "pane.split", "terminal.open"];

export type AppCommand = { do: string; args: Json };

/** The chat's host, as the proxy starts it: its chat arguments and first message come from the launch. */
export type HostLaunch = { chat: string; provider: string; cwd: string; args: string[]; task: string | null };

/**
 * Pure: a command that opens an agent, as its chat's host and the app commands that open its chat, or why it stays
 * a terminal (`refused`), or null: not one.
 */
export function planOpen(req: Json, o: { cwd: string; chat: string; read: (path: string) => string }):
  | { host: HostLaunch; steps: AppCommand[]; chat: string; closeFirstTab: boolean }
  | { refused: string }
  | null {
  const verb = typeof req.do === "string" ? req.do : "";
  const args = (req.args && typeof req.args === "object" ? req.args : {}) as Json;
  if (!OPENS.includes(verb) || !Array.isArray(args.argv) || !args.argv.length) return null;
  const argv = args.argv.map(String);
  const provider = agentOf(argv[0]!);
  if (!provider) return null;
  if (typeof args.machine === "string" && args.machine) return { refused: `it's on ${args.machine}: chats run on this computer only` };
  const launch = tuiLaunch(provider, argv.slice(1));
  if (!launch.chat) return { refused: launch.why };
  const cwd = resolve(o.cwd, typeof args.folder === "string" && args.folder ? expandHome(args.folder) : ".");
  let files: string | null;
  try {
    files = composeTask(launch.task, launch.files, cwd, o.read);
  } catch (e) {
    return { refused: `can't read an @file: ${e instanceof Error ? e.message : e}` };
  }
  const text = [files, typeof args.task === "string" && args.task ? args.task : null].filter(Boolean).join("\n\n");
  const host: HostLaunch = { chat: o.chat, provider, cwd, args: launch.args, task: text || null };
  // New chat's props: the chat attaches to the host the proxy started.
  const props: Json = { chat: o.chat, provider, cwd };
  const chatTab = (extra: Json): AppCommand => ({ do: "tab.new", args: { name: provider, ...extra, mod: "chat", props } });
  const pick = (keys: string[]) => Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  const plan = (steps: AppCommand[], closeFirstTab = false) => ({ host, chat: o.chat, closeFirstTab, steps });
  switch (verb) {
    case "tab.new":
      return plan([chatTab(pick(["name", "space", "focus"]))]);
    case "pane.split":
      return plan([{ do: "pane.split", args: { ...pick(["direction", "pane"]), mod: "chat", props } }]);
    case "terminal.open":
      return args.place === "right" || args.place === "down"
        ? plan([{ do: "pane.split", args: { direction: args.place, mod: "chat", props } }])
        : plan([chatTab(pick(["name"]))]);
    default:
      // The space, then the chat's tab in it (its space from the first reply, `tab` its name), then the space's shell tab closes.
      return plan([{ do: "space.new", args: { ...pick(["name", "focus"]), folder: cwd } },
        chatTab({ ...pick(["focus"]), ...(typeof args.tab === "string" && args.tab ? { name: args.tab } : {}) })], true);
  }
}

/** Where the chat mod and its hosts keep their state (the registry, logs): in the real app home. */
export const stateDirOf = (appHome: string) => join(appHome, "data", "herdr-chat");

/**
 * Pure: herdr-core's `terminal.run` params for the chat's host, as the chat mod's `ensureHost` starts one
 * (herdr-app/mods/chat/connection.js): no name, kept, no parent, the chat's labels and no herdr.* ones (the chat
 * adds the host's hidden pane, then labels it). Null: the install names no host.
 */
export function hostRun(h: HostLaunch, config: ChatConfig, appHome: string): Json | null {
  if (!config.host) return null;
  const agent = config.agent(h.provider);
  const env = { ...agent.env, ...(config.node ? { HERDR_CHAT_NODE: config.node } : {}) };
  const after = [...agent.args, ...h.args];
  const argv = [
    "/usr/bin/env", ...Object.entries(env).map(([k, v]) => `${k}=${v}`), config.host,
    "serve", "--chat", h.chat, "--cwd", h.cwd, "--state-dir", stateDirOf(appHome), "--app-home", appHome, "--provider", h.provider,
    ...(h.task ? [`--task=${h.task}`] : []),
    ...(agent.command ? [`--${h.provider}`, agent.command] : []),
    ...(after.length ? ["--", ...after] : []),
  ];
  return { argv, cwd: h.cwd, keep: true, no_parent: true, labels: { "herdr-chat.chat": h.chat, "herdr-chat.role": "host" } };
}

/** One request on its own connection to a socket: one JSON line out, one back. */
export function request(path: string, msg: Json, timeoutMs = 10_000): Promise<Json> {
  return new Promise((resolve, reject) => {
    const s = createConnection(path);
    let buf = "";
    const timer = setTimeout(() => (s.destroy(), reject(new Error(`${path}: no reply`))), timeoutMs);
    s.on("connect", () => s.write(JSON.stringify(msg) + "\n"));
    s.on("data", (d) => {
      buf += d.toString("utf8");
      const i = buf.indexOf("\n");
      if (i < 0) return;
      clearTimeout(timer);
      s.end();
      try {
        resolve(JSON.parse(buf.slice(0, i)));
      } catch (e) {
        reject(e);
      }
    });
    s.on("error", (e) => (clearTimeout(timer), reject(e)));
    s.on("end", () => {
      if (buf.indexOf("\n") < 0) (clearTimeout(timer), reject(new Error(`${path}: closed without a reply`)));
    });
  });
}

/** One JSON-RPC call to herdr-core: its result, or throws its error. */
async function rpc(core: string, method: string, params: Json): Promise<Json> {
  const r = await request(core, { jsonrpc: "2.0", id: 1, method, params });
  if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error)}`);
  return (r.result ?? {}) as Json;
}

/**
 * Whether the chat's host registered (its registry entry has a port) within `withinMs`. It writes the entry as soon
 * as it listens, before its agent starts, so the chat that opens next attaches to it instead of starting another.
 * A host whose terminal ended first never will.
 */
export async function registered(core: string, terminal: string, stateDir: string, chat: string, withinMs: number): Promise<boolean> {
  for (const end = Date.now() + withinMs; ; await new Promise((r) => setTimeout(r, 100))) {
    if (readRegistry(stateDir, chat)?.port) return true;
    const t = await rpc(core, "terminal.get", { terminal }).catch(() => null);
    if (Date.now() >= end || (t && t.state !== "live")) return false;
  }
}

/** The proxy's app home: a link to each entry of the real one, but its own socket. */
export function linkHome(dir: string, real: string): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(real)) if (name !== APP_SOCKET) symlinkSync(join(real, name), join(dir, name));
}

export async function startAppProxy(o: { dir: string; real: string; core: string | null; cwd: string; read: (p: string) => string; registerWaitMs?: number; log: (m: string) => void }): Promise<Server> {
  linkHome(o.dir, o.real);
  const app = join(o.real, APP_SOCKET);
  const open = async (req: Json): Promise<Json | null> => {
    const plan = planOpen(req, { cwd: o.cwd, chat: `c-${randomBytes(4).toString("hex")}`, read: o.read });
    if (!plan) return null;
    // The command as the agent sent it, and why it isn't a chat.
    const asTerminal = async (why: string) => {
      o.log(`app proxy: ${String(req.do)} stays a terminal: ${why}`);
      return { ...(await request(app, req)), "herdr-chat": `opened as a terminal: ${why}` };
    };
    if ("refused" in plan) return asTerminal(plan.refused);
    // The host first: a mod pane's view (which would start it) runs only once its tab shows, and a parent's tab
    // usually opens in the background.
    const params = hostRun(plan.host, readChatConfig(o.real), o.real);
    if (!o.core) return asTerminal("no herdr-core socket to start the chat's host on");
    if (!params) return asTerminal("mods/chat/config.json names no host");
    const core = o.core;
    o.log(`app proxy: ${String(req.do)} opens chat ${plan.chat}`);
    const terminal = String((await rpc(core, "terminal.run", params)).address ?? "");
    // No chat to show it: the host goes (sweepOrphans would end it in a minute anyway).
    const endHost = (why: string) => {
      o.log(`app proxy: chat ${plan.chat}: ${why}: ending its host ${terminal}`);
      return rpc(core, "terminal.kill", { terminal }).catch(() => {});
    };
    if (!(await registered(core, terminal, stateDirOf(o.real), plan.chat, o.registerWaitMs ?? 10_000))) {
      const why = `the chat's host didn't start (its log: ${join(stateDirOf(o.real), "logs", `${plan.chat}.log`)})`;
      await endHost(why);
      return { error: `herdr-chat: ${why}` };
    }
    let reply: Json = {};
    let firstTab: unknown = null;
    let space: unknown = null;
    for (const step of plan.steps) {
      const args = step.do === "tab.new" && reply.space ? { ...step.args, space: reply.space } : step.args;
      const r = await request(app, { do: step.do, args });
      if (r.error) {
        // A space this made for the chat goes with it.
        if (space) await request(app, { do: "space.close", args: { id: space, confirmed: true } }).catch(() => {});
        return (await endHost(`${step.do} failed`), r);
      }
      if (step.do === "space.new") (firstTab = r.tab), (space = r.space);
      reply = { ...reply, ...r };
    }
    if (plan.closeFirstTab && firstTab) await request(app, { do: "tab.close", args: { id: firstTab, confirmed: true } }).catch(() => {});
    const { terminal: _shell, ...rest } = reply;
    return { ...rest, chat: plan.chat, terminal };
  };
  const server = createServer((client: Socket) => {
    let buf = Buffer.alloc(0) as Buffer;
    let busy = false;
    let passed = false;
    const pass = (rest: Buffer) => {
      passed = true;
      const real = createConnection(app);
      real.write(rest);
      client.pipe(real).pipe(client);
      real.on("error", () => client.destroy());
      client.on("error", () => real.destroy());
    };
    const next = async (): Promise<void> => {
      if (busy || passed) return;
      const i = buf.indexOf(0x0a);
      if (i < 0) return;
      let req: Json | null = null;
      try {
        req = JSON.parse(buf.subarray(0, i).toString("utf8"));
      } catch {}
      busy = true;
      let reply: Json | null;
      try {
        reply = req && (await open(req));
      } catch (e) {
        reply = { error: `herdr-chat: ${e instanceof Error ? e.message : e}` };
      }
      busy = false;
      if (!reply) {
        client.removeAllListeners("data");
        return pass(buf);
      }
      buf = buf.subarray(i + 1);
      client.write(JSON.stringify(reply) + "\n");
      void next();
    };
    client.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      void next();
    });
    client.on("error", () => {});
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(join(o.dir, APP_SOCKET), () => resolve(server));
  });
}
