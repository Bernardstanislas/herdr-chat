// The app proxy: the Herdr app home a chat's agent gets as HERDR_APP_HOME. A folder of links to the real home's
// entries, whose herdr-app.sock is this proxy. `space.new`, `tab.new`, `pane.split` and `terminal.open` with an
// agent's argv open a chat instead (the chat mod, as New chat opens one); the reply gains the chat's id and its
// host's terminal. Anything else goes to the app unchanged.
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { agentOf, tuiLaunch } from "../providers/index.ts";
import { composeTask } from "../subagent.ts";

type Json = Record<string, unknown>;
export const APP_SOCKET = "herdr-app.sock";
const OPENS = ["tab.new", "space.new", "pane.split", "terminal.open"];

/** One app command, as the proxy sends it on. */
export type AppCommand = { do: string; args: Json };

/**
 * Pure: a command that opens an agent, as the commands that open it as a chat (`chat` the new chat's props), or
 * why it stays a terminal (`refused`), or null: not one.
 */
export function planOpen(req: Json, o: { cwd: string; chat: string; read: (path: string) => string }):
  | { steps: AppCommand[]; chat: string; closeFirstTab: boolean }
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
  const cwd = typeof args.folder === "string" && args.folder ? args.folder : o.cwd;
  const text = [composeTask(launch.task, launch.files, cwd, o.read), typeof args.task === "string" && args.task ? args.task : null].filter(Boolean).join("\n\n");
  const props: Json = { chat: o.chat, provider, cwd, ...(launch.args.length ? { args: launch.args } : {}), ...(text ? { task: text } : {}) };
  const chatTab = (extra: Json): AppCommand => ({ do: "tab.new", args: { name: provider, ...extra, mod: "chat", props } });
  const pick = (keys: string[]) => Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  switch (verb) {
    case "tab.new":
      return { chat: o.chat, closeFirstTab: false, steps: [chatTab(pick(["name", "space", "focus"]))] };
    case "pane.split":
      return { chat: o.chat, closeFirstTab: false, steps: [{ do: "pane.split", args: { ...pick(["direction", "pane"]), mod: "chat", props } }] };
    case "terminal.open":
      return args.place === "right" || args.place === "down"
        ? { chat: o.chat, closeFirstTab: false, steps: [{ do: "pane.split", args: { direction: args.place, mod: "chat", props } }] }
        : { chat: o.chat, closeFirstTab: false, steps: [chatTab(pick(["name"]))] };
    default:
      // The space, then the chat's tab in it (its space from the first reply), then the space's shell tab closes.
      return { chat: o.chat, closeFirstTab: true, steps: [{ do: "space.new", args: pick(["name", "folder", "tab", "focus"]) }, chatTab(pick(["focus"]))] };
  }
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

/** The chat's host terminal (labelled `herdr-chat.chat=<id>`) from herdr-core, waiting up to `withinMs`. */
export async function chatTerminal(core: string, chat: string, withinMs: number): Promise<string | null> {
  for (const end = Date.now() + withinMs; ; await new Promise((r) => setTimeout(r, 200))) {
    try {
      const r = await request(core, { jsonrpc: "2.0", id: 1, method: "terminal.list", params: { all: false, labels: { "herdr-chat.chat": chat } } }, 5000);
      const list = ((r.result as Json | undefined)?.terminals ?? []) as Json[];
      const t = list.find((x) => (x.labels as Json | undefined)?.["herdr-chat.chat"] === chat && x.state === "live");
      if (t && typeof t.address === "string") return t.address;
    } catch {}
    if (Date.now() >= end) return null;
  }
}

/** The proxy's app home: a link to each entry of the real one, but its own socket. */
export function linkHome(dir: string, real: string): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(real)) if (name !== APP_SOCKET) symlinkSync(join(real, name), join(dir, name));
}

export async function startAppProxy(o: { dir: string; real: string; core: string | null; cwd: string; read: (p: string) => string; terminalWaitMs?: number; log: (m: string) => void }): Promise<Server> {
  linkHome(o.dir, o.real);
  const app = join(o.real, APP_SOCKET);
  const open = async (req: Json): Promise<Json | null> => {
    const plan = planOpen(req, { cwd: o.cwd, chat: `c-${randomBytes(4).toString("hex")}`, read: o.read });
    if (!plan) return null;
    if ("refused" in plan) {
      o.log(`app proxy: ${String(req.do)} stays a terminal: ${plan.refused}`);
      return { ...(await request(app, req)), "herdr-chat": `opened as a terminal: ${plan.refused}` };
    }
    o.log(`app proxy: ${String(req.do)} opens chat ${plan.chat}`);
    let reply: Json = {};
    let firstTab: unknown = null;
    for (const step of plan.steps) {
      const args = step.do === "tab.new" && reply.space ? { ...step.args, space: reply.space } : step.args;
      const r = await request(app, { do: step.do, args });
      if (r.error) return r;
      if (step.do === "space.new") firstTab = r.tab;
      reply = { ...reply, ...r };
    }
    if (plan.closeFirstTab && firstTab) await request(app, { do: "tab.close", args: { id: firstTab, confirmed: true } }).catch(() => {});
    const terminal = o.core ? await chatTerminal(o.core, plan.chat, o.terminalWaitMs ?? 10_000) : null;
    const { terminal: _shell, ...rest } = reply;
    return { ...rest, chat: plan.chat, ...(terminal ? { terminal } : { "herdr-chat": `the chat's host hasn't started yet: hc ls --label herdr-chat.chat=${plan.chat}` }) };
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
