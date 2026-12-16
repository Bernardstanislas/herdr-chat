// The core proxy: the socket a chat's agent gets as HC_SOCKET and HC_TERMINAL_SOCKET. It forwards every byte to
// herdr-core. A `terminal.run` whose program is an agent (its argv, a plain `line`, or a template whose command
// is one) opens as a chat when that agent's adapter can read its TUI arguments: the run gets the host's
// bin/as-chat folder first on its PATH, so the same name starts a sub-agent chat. Otherwise the run goes through
// unchanged and its result's `output` says why.
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expandHome } from "../subagent.ts";
import { agentOf, tuiLaunch } from "../providers/index.ts";

export const LAUNCHED_LABEL = "herdr-chat.launched";

type Params = Record<string, unknown> & { argv?: unknown; line?: unknown; env?: unknown; labels?: unknown };

/** What the proxy does with a `terminal.run`: send these params instead, add a note to the result, or nothing. */
export type RunDecision = { rewrite: Params } | { note: string } | null;

/** A shell line's words, enough for `agent --flag 'two words' "x"` (no expansions). */
export function shellWords(line: string): string[] {
  const out: string[] = [];
  const re = /'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g;
  for (let m; (m = re.exec(line)); ) out.push(m[1] ?? m[2]?.replace(/\\(.)/g, "$1") ?? m[3]!);
  return out;
}

/** A template's `command` (its frontmatter), or null: not a template. */
export type Templates = (name: string) => string | null;

/** The templates herdr-core reads: `$XDG_CONFIG_HOME/herdr-core/templates/<name>.md`, else ~/.config's. */
export function coreTemplates(env: NodeJS.ProcessEnv, home: string): Templates {
  const dir = join(env.XDG_CONFIG_HOME || join(home, ".config"), "herdr-core", "templates");
  return (name) => {
    if (!/^[\w.-]+$/.test(name)) return null;
    let text: string;
    try {
      text = readFileSync(join(dir, `${name}.md`), "utf8");
    } catch {
      return null;
    }
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
    const line = /^command:\s*(.*)$/m.exec(front)?.[1]?.trim();
    if (!line) return null;
    return /^'.*'$|^".*"$/.test(line) && !/\s/.test(line.slice(1, -1)) ? line.slice(1, -1) : line;
  };
}

/**
 * Pure: a `terminal.run`'s params, read. The program is argv[0], else the first word of `line`. A template runs its
 * command alone: the words after its name are the task the core pastes, not the program's arguments.
 */
export function decideRun(params: Params, templates: Templates, o: { asChat: string; path: string; cwd: string; exists: (path: string) => boolean }): RunDecision {
  const argv = Array.isArray(params.argv) ? params.argv.map(String) : [];
  let words = argv.length ? argv : typeof params.line === "string" ? shellWords(params.line) : [];
  if (!words.length) return null;
  const template = !agentOf(words[0]!) ? templates(words[0]!) : null;
  if (template) {
    const cmd = shellWords(template);
    // A template that already starts a chat (pi-chat): nothing to do.
    if (/herdr-chat-(subagent|host)(\.mjs)?$/.test(cmd[0] ?? "")) return null;
    words = cmd;
  }
  const agent = agentOf(words[0]!);
  if (!agent) return null;
  const launch = tuiLaunch(agent, words.slice(1));
  if (!launch.chat) return { note: `herdr-chat: opened as a terminal: ${launch.why}\n` };
  if (typeof params.on === "string" && params.on) return { note: `herdr-chat: opened as a terminal: it runs on ${params.on}; chats run on this computer only\n` };
  const cwd = resolve(o.cwd, typeof params.cwd === "string" ? expandHome(params.cwd) : ".");
  const missing = launch.files.find((f) => !o.exists(resolve(cwd, f)));
  if (missing !== undefined) return { note: `herdr-chat: opened as a terminal: no file @${missing} in ${cwd}\n` };
  const env = params.env && typeof params.env === "object" ? (params.env as Record<string, string>) : {};
  const labels = params.labels && typeof params.labels === "object" ? (params.labels as Record<string, string>) : {};
  // An agent named by its path (`/…/bin/pi`) runs by its name (bin/as-chat/<agent>), first on the PATH.
  const named = argv.length && !template ? { argv: [agent, ...argv.slice(1)] } : {};
  return { rewrite: { ...params, ...named, env: { ...env, PATH: `${o.asChat}:${env.PATH ?? o.path}` }, labels: { ...labels, [LAUNCHED_LABEL]: "1" } } };
}

/** A JSON-RPC response with `note` added to its result's `output`. */
export function withNote(response: Record<string, unknown>, note: string): Record<string, unknown> {
  const r = response.result;
  if (!r || typeof r !== "object") return response;
  const result = r as Record<string, unknown>;
  return { ...response, result: { ...result, output: `${typeof result.output === "string" ? result.output : ""}${note}` } };
}

/**
 * One direction of a connection: JSON lines, each passed through `line`, until `framed()` turns true; then bytes
 * as they come. Works on bytes, so the binary stream after the switch is never decoded. `flush` sends a last line
 * that has no newline (the client closed its side after it).
 */
function pipe(to: Socket, line: (s: string) => string, framed: () => boolean): { data: (chunk: Buffer) => void; flush: () => void } {
  let pending: Buffer = Buffer.alloc(0);
  const data = (chunk: Buffer) => {
    if (framed() && !pending.length) return void to.write(chunk);
    let buf: Buffer = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    pending = Buffer.alloc(0);
    while (!framed()) {
      const i = buf.indexOf(0x0a);
      if (i < 0) {
        pending = buf;
        return;
      }
      to.write(line(buf.subarray(0, i).toString("utf8")) + "\n");
      buf = buf.subarray(i + 1);
    }
    if (buf.length) to.write(buf);
  };
  const flush = () => {
    if (!pending.length) return;
    to.write(framed() ? pending : line(pending.toString("utf8")));
    pending = Buffer.alloc(0);
  };
  return { data, flush };
}

/**
 * Listens on `path` and forwards each connection to `core`. Client→core is read as JSON lines until a `hello`
 * with `framed: true`; core→client as lines until that hello's reply, after which both ways are bytes.
 */
export function startCoreProxy(o: { path: string; core: string; asChat: string; templates: Templates; hostPath: string; cwd: string; log: (m: string) => void }): Promise<Server> {
  // Half-open, as the core: a client may close its side after its last request (`echo … | hc connect`) and still
  // read the reply.
  const server = createServer({ allowHalfOpen: true }, (client) => {
    const core = createConnection({ path: o.core, allowHalfOpen: true });
    const notes = new Map<unknown, string>();
    let framedId: unknown = undefined;
    let clientFramed = false;
    let coreFramed = false;
    const up = pipe(core, (l) => rewriteRequest(l), () => clientFramed);
    const down = pipe(client, (l) => rewriteResponse(l), () => coreFramed);
    const link = (a: Socket, b: Socket, p: ReturnType<typeof pipe>) => {
      a.on("data", p.data);
      a.on("end", () => (p.flush(), b.end()));
      a.on("error", () => b.destroy());
    };
    link(client, core, up);
    link(core, client, down);
    const rewriteRequest = (line: string): string => {
      let req: Record<string, unknown>;
      try {
        req = JSON.parse(line);
      } catch {
        return line;
      }
      if (req.method === "hello" && (req.params as Record<string, unknown> | undefined)?.framed === true) {
        framedId = req.id;
        clientFramed = true;
        return line;
      }
      if (req.method !== "terminal.run" || !req.params || typeof req.params !== "object") return line;
      const d = decideRun(req.params as Params, o.templates, { asChat: o.asChat, path: o.hostPath, cwd: o.cwd, exists: existsSync });
      if (!d) return line;
      if ("note" in d) {
        o.log(`core proxy: terminal.run stays a terminal: ${d.note.trim()}`);
        notes.set(req.id, d.note);
        return line;
      }
      o.log(`core proxy: terminal.run opens as a chat`);
      return JSON.stringify({ ...req, params: d.rewrite });
    };
    const rewriteResponse = (line: string): string => {
      let res: Record<string, unknown>;
      try {
        res = JSON.parse(line);
      } catch {
        return line;
      }
      if (framedId !== undefined && res.id === framedId) coreFramed = true;
      const note = notes.get(res.id);
      if (note === undefined) return line;
      notes.delete(res.id);
      return JSON.stringify(withNote(res, note));
    };
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.path, () => resolve(server));
  });
}
