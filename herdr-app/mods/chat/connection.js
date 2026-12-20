import { appHome, exec, hc, readTextFile, terminals } from "herdr";
import { openLink } from "./transport.js";
import { DEFAULT_PROVIDER, MOD, PROVIDERS, message } from "./util.js";
import { full, onMachine } from "./machine.js";

export const stateDir = () => `${appHome()}/data/herdr-chat`;
export const registryPath = (chat, dir = stateDir()) => `${dir}/chats/${chat}.json`;

async function readJson(path) {
  try {
    return JSON.parse((await readTextFile(path)) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** Where the person's settings live (README "Configuration"); install never writes it. */
export const settingsPath = () => `${stateDir()}/settings.json`;

/**
 * What install wrote (mods/chat/config.json: the host, node, hc and each agent
 * it found) with the person's settings over it. One agent's:
 * {command, args, env, tui}, `tui` an argv or null.
 */
export async function readConfig() {
  const cfg = await readJson(`${appHome()}/mods/${MOD}/config.json`);
  const mine = await readJson(settingsPath());
  const list = (v) => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : null);
  const agent = (id) => {
    const a = mine[id] && typeof mine[id] === "object" ? mine[id] : {};
    return {
      command: typeof a.command === "string" && a.command ? a.command : typeof cfg[id] === "string" ? cfg[id] : null,
      args: list(a.args) ?? [],
      env: { ...(mine.env ?? {}), ...(a.env ?? {}) },
      tui: list(a.tui),
    };
  };
  // `"cost": false` hides the cost (the footer's and each run's), `"limits": false` the usage limits chip (README "Configuration").
  // `machines.<name>`: what a chat on that machine (machine.js) uses there, over what remoteSetup finds.
  const machines = mine.machines && typeof mine.machines === "object" ? mine.machines : {};
  return { host: cfg.host ?? null, node: cfg.node ?? null, hc: cfg.hc ?? null, version: cfg.version ?? null, build: cfg.build ?? null, installedAt: cfg.installedAt ?? null, showCost: mine.cost !== false, showLimits: mine.limits !== false, agent, machines,
    // `dictation.command`: the program that listens (dictation.js), a path or an argv.
    dictation: mine.dictation && typeof mine.dictation === "object" && !Array.isArray(mine.dictation) ? list(mine.dictation.command) : null };
}

// What a chat on another machine needs there, looked up once per machine: its home, its herdr-chat host
// (a release's current/bin/herdr-chat-host, else herdr-chat-host on the PATH), node, hc and each agent,
// from the login shell's PATH (a core terminal lacks it, as install.sh says of this machine's).
const PROBE = [
  `P=$("\${SHELL:-/bin/sh}" -lc 'printf "\\n@@%s\\n" "$PATH"' </dev/null 2>/dev/null | sed -n 's/^@@//p' | tail -1)`,
  `PATH="\${P:+$P:}$PATH:$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin"`,
  `echo "home=$HOME"`,
  `h="\${XDG_DATA_HOME:-$HOME/.local/share}/herdr-chat/current/bin/herdr-chat-host"`,
  `[ -x "$h" ] || h=$(command -v herdr-chat-host || true)`,
  `echo "host=$h"`,
  `for p in node hc "$@"; do echo "$p=$(command -v "$p" || true)"; done`,
].join("\n");
const remotes = new Map(); // machine → Promise of its setup

/**
 * The chat's machine's setup (null for this machine): {machine, ssh, home, host, node, hc, stateDir, agents},
 * agents: provider → its command there. settings.json `machines.<name>` goes over what is found:
 * `ssh` (the ssh destination for the host's port, default the machine's name), `host`, `node`, `hc`,
 * `stateDir`, and `<provider>.command`. A failed lookup is tried again next time.
 */
export async function remoteSetup(m, cfg = null) {
  if (!m) return null;
  cfg ??= await readConfig();
  const over = cfg.machines?.[m] && typeof cfg.machines[m] === "object" ? cfg.machines[m] : {};
  if (!remotes.has(m)) {
    const p = exec("/bin/sh", ["-c", PROBE, "probe", ...PROVIDERS], { on: m, timeout: 30_000 }).then((r) => {
      if (r.code !== 0) throw new Error(`can't reach ${m}: ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
      return Object.fromEntries(r.stdout.split("\n").map((l) => /^([\w-]+)=(.*)$/.exec(l)).filter(Boolean).map((x) => [x[1], x[2].trim()]));
    });
    remotes.set(m, p);
    p.catch(() => remotes.delete(m));
  }
  const found = await remotes.get(m);
  const str = (v) => (typeof v === "string" && v ? v : null);
  const home = found.home || null;
  const agents = Object.fromEntries(PROVIDERS.map((id) => [id, str(over[id]?.command) ?? str(found[id])]));
  return {
    machine: m, ssh: str(over.ssh) ?? m, home,
    host: str(over.host) ?? str(found.host), node: str(over.node) ?? str(found.node), hc: str(over.hc) ?? str(found.hc),
    stateDir: str(over.stateDir) ?? (home ? `${home}/.local/state/herdr-chat` : null), agents,
  };
}

/** Where the chat's host keeps its registry: this app's data, or the host's default on machine `m`. */
export async function chatStateDir(m) {
  if (!m) return stateDir();
  const r = await remoteSetup(m);
  if (!r?.stateDir) throw new Error(`no home on ${r?.machine}`);
  return r.stateDir;
}

export async function readRegistry(chat, m) {
  try {
    const text = await readTextFile(registryPath(chat, await chatStateDir(m)), onMachine(m));
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

// Whether a terminal runs a host (herdr-chat-host, or herdr-chat-subagent for a
// sub-agent; a template runs it as `sh -c '…/herdr-chat-subagent …'`). After
// herdr-core restarts, it brings a kept terminal back as a login shell with
// the same labels: that shell is no host.
const HOST_BIN = /herdr-chat-(host|subagent)\b/;

// The host's argv with NAME=value env first: /usr/bin/env and the sh shim on macOS and Linux;
// on Windows (no sh) the install names bin/herdr-chat-host.mjs, which node runs and which
// takes the NAME=value arguments itself.
export function hostArgv(cfg, host, env = []) {
  return /\.mjs$/.test(host) ? [cfg.node || "node", host, ...env] : ["/usr/bin/env", ...env, host];
}
export function runsHost(t) {
  return !Array.isArray(t.argv) || t.argv.some((a) => HOST_BIN.test(a));
}

// The chat's host: the live terminal its registry names (`terminal`), still
// labelled with the chat (a core restart reuses addresses). A chat has one host
// (host/claim.ts), and only that host writes the registry, so a terminal that
// only carries the chat's label (a second host from before that, one that is
// starting or refusing) is not it. new-chat/update.js pairs them the same way.
export function registeredHost(entry, m) {
  const a = full(entry?.terminal, m); // the host's own address, in its machine's core
  return (a && terminals().find((t) => t.address === a && t.state === "live" && runsHost(t) && t.labels?.["herdr-chat.chat"] === entry.chat)) || null;
}

// hc run's error, for the person. The host starts as /usr/bin/env, which is
// always there: "No such file" from the spawn is the folder (a space whose
// worktree was deleted).
export function startError(text, cwd) {
  if (/spawn_failed/.test(text) && /No such file or directory/.test(text)) {
    return `The chat's folder ${cwd} doesn't exist (a deleted worktree?). Open the chat in a space whose folder exists.`;
  }
  return `couldn't start the host: ${text}`;
}

const BACKOFF = [250, 500, 1000, 2000, 2000];
// A host this chat started is pending (none other is started) for START_GRACE after the
// start whatever happened (terminals() lists a new terminal a moment after hc run returns;
// a host that dies at once isn't restarted in a loop), then while its terminal runs a host,
// up to START_MAX: one that never registers (hung) is given up on.
const START_GRACE = 8000;
const START_MAX = 60000;

// A request the host never took: it answered with an error, or it was never sent. (A timeout or a
// dropped link leaves it unknown: the host may have acted on it.)
export class NotTaken extends Error {}

export class Connection {
  // opts: {chat, machine (machine.js machineOf: null for this one), cwd, attachOnly (never start a host), place: () => ({space, tab}) | null (a host starts only once the chat's tab is known), session, hostEnv, handOver ({pid, model, thinking} | null), onRecord(rec, cx), onChange(cx), log}
  constructor(opts) {
    this.o = opts;
    this.status = "connecting"; // connecting | starting | connected | reconnecting | stopped | failed
    this.error = null;
    this.link = null;
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
    this.attempt = 0;
    this.entry = null; // the chat's registry entry as of the last connection attempt (hostTerminal)
    this.started = null; // {address, at}: the host this connection started last (address null while hc run is out)
    this.welcome = null;
    this.connects = 0;
    // Start a host when none runs: on open, and after Restart. Once a host
    // answered, its going away shows "host stopped" instead (main.js).
    this.autoStart = true;
  }

  // Start a host when none runs (after Restart, or the old host of a replacement ended).
  // A start already under way is not reset: it stays pending (startPending).
  restart() {
    this.startFailed = false;
    this.autoStart = true;
    this.attempt = 0;
  }

  /** The chat's host terminal (the registry's, as of the last connection attempt), while it runs; null otherwise. */
  hostTerminal() {
    return registeredHost(this.entry, this.o.machine);
  }

  /** Whether a host this connection started may still become the chat's (not in the registry or terminals() yet). */
  startPending() {
    const s = this.started;
    if (!s) return false;
    const age = Date.now() - s.at;
    if (age < START_GRACE) return true;
    const runs = !s.address || terminals().some((t) => t.address === full(s.address, this.o.machine) && t.state === "live" && runsHost(t));
    return runs && age < START_MAX;
  }

  set(status, error, cx) {
    if (this.status === status && this.error === error) return;
    this.status = status;
    this.error = error ?? null;
    this.o.onChange?.(cx);
  }

  start(cx) {
    cx.spawn(async (cx) => {
      while (!this.closed) {
        try {
          await this.once(cx);
        } catch (e) {
          this.o.log?.(`connection: ${message(e)}`);
          if (!this.closed) this.set(this.connects ? "reconnecting" : "connecting", message(e), cx);
        }
        this.failPending("disconnected");
        if (this.closed) return;
        await cx.sleep(this.startingUp() ? 100 : BACKOFF[Math.min(this.attempt++, BACKOFF.length - 1)]);
      }
    });
    // Requests nobody answered within their time: fail them, keep the loop.
    cx.timer.every(1000, () => {
      const now = Date.now();
      for (const [id, p] of this.pending) {
        if (now > p.deadline) {
          this.pending.delete(id);
          p.reject(new Error(`${p.op}: no reply from the host`));
        }
      }
    });
  }

  // First open of this chat, waiting for its tab or for the host just started to register: poll
  // fast, the wait is short and the backoff is for a host that is really down.
  startingUp() {
    if (this.connects || this.closed) return false;
    if (this.started) return Date.now() - this.started.at < 4000;
    return !this.o.attachOnly && this.autoStart && !this.startFailed && !this.o.place?.();
  }

  // One connection attempt and, when it works, its whole read loop.
  async once(cx) {
    const entry = await readRegistry(this.o.chat, this.o.machine);
    this.entry = entry;
    if (!entry?.port || !entry?.pid) {
      await this.ensureHost(cx, entry);
      return;
    }
    let link;
    try {
      link = await openLink(entry, this.o.machine ? (await remoteSetup(this.o.machine))?.ssh : null);
    } catch (e) {
      await this.ensureHost(cx, entry);
      return;
    }
    this.link = link;
    try {
      await link.send({ t: "hello", v: 1, token: entry.token, client: "mod", deltas: true });
      let welcomed = false;
      for (let texts; (texts = await link.next()) !== null; ) {
        const recs = [];
        for (const text of texts) {
          try {
            recs.push(JSON.parse(text));
          } catch {
            this.o.log?.(`bad record: ${text.slice(0, 200)}`);
          }
        }
        for (const rec of recs) {
          if (rec.t === "welcome") {
            welcomed = true;
            this.welcome = rec;
            this.connects++;
            this.attempt = 0;
            this.autoStart = false;
            this.set("connected", null, cx);
          } else if (rec.t === "res") {
            const p = this.pending.get(rec.id);
            if (p) {
              this.pending.delete(rec.id);
              if (rec.ok) p.resolve(rec.data ?? {});
              else p.reject(new NotTaken(rec.error ?? "failed"));
            }
          }
          if (welcomed && rec.t !== "ping") this.o.onRecord(rec, cx); // ping: the host's keepalive
        }
        if (recs.length) this.o.onFlush?.(cx);
      }
      if (!welcomed) {
        // A wrong token (a newer host wrote the registry) closes without a reply.
        this.o.log?.("closed before welcome");
      }
    } finally {
      this.link = null;
      link.close();
      if (!this.closed) this.set("reconnecting", null, cx);
    }
  }

  // No host answered: start one, unless the registry's host still runs (it may
  // be starting, or between clients) or the one we started may not be in yet.
  // Two starts at once can still happen (two windows on one core): the host
  // refuses to be a chat's second (host/claim.ts), so this only saves a process.
  async ensureHost(cx, entry) {
    // A sub-agent's chat only attaches: its host is the parent's to start and end.
    if (this.o.attachOnly) {
      if (this.hostTerminal()) this.set(this.connects ? "reconnecting" : "starting", null, cx);
      else this.set("stopped", "The sub-agent ended", cx);
      return;
    }
    // A start that failed stays failed (its error shown) until Retry (restart).
    if (this.startFailed) return;
    if (this.hostTerminal() || this.startPending()) {
      this.set(this.connects ? "reconnecting" : "starting", null, cx);
      return;
    }
    this.started = null;
    if (!this.autoStart) {
      this.set("stopped", "The chat's host stopped", cx);
      return;
    }
    const place = this.o.place?.();
    if (!place) {
      this.set("connecting", "waiting for the chat's tab", cx);
      return;
    }
    const started = (this.started = { address: null, at: Date.now() });
    this.set("starting", null, cx);
    const cfg = await readConfig();
    // The chat's agent: its props, else what the registry recorded (a reopened chat keeps it).
    const provider = this.o.provider ?? entry?.provider ?? DEFAULT_PROVIDER;
    this.provider = provider;
    // A chat on another machine (machine.js) runs that machine's host, node, hc and agent.
    let remote = null;
    try {
      remote = await remoteSetup(this.o.machine, cfg);
    } catch (e) {
      this.started = null;
      this.set("failed", message(e), cx);
      return; // tried again at the next attempt (not startFailed: a machine coming back is enough)
    }
    const host = remote ? remote.host : cfg.host;
    const agent = cfg.agent(provider);
    if (!host) {
      this.started = null;
      this.startFailed = true;
      this.set("failed", remote ? `no herdr-chat on ${remote.machine}: install a release there (~/.local/share/herdr-chat/current), put herdr-chat-host on its PATH, or set machines.${remote.machine}.host in settings.json` : `mods/${MOD}/config.json has no "host"`, cx);
      return;
    }
    const env = { ...agent.env, ...(this.o.hostEnv ?? {}) };
    const node = remote ? remote.node : cfg.node;
    if (node) env.HERDR_CHAT_NODE = node;
    if (remote?.hc) env.HERDR_CHAT_HC = remote.hc;
    const command = remote ? remote.agents[provider] : agent.command;
    const session = this.o.session ?? entry?.sessionFile ?? null;
    const args = [
      // No --name: the registry and the herdr-chat.chat label identify it, and
      // Herdr's toasts then show the title the host sets (OSC 0). No herdr.*
      // labels yet: the app would adopt it as a visible pane. The chat adds
      // its pane, hidden, to the layout document, then labels it (main.js
      // keepHostHidden). --keep: the core keeps it, as adoption would.
      // A chat on another machine: there (--on), with the host's own state dir and app home there.
      "run", ...(remote ? ["--on", remote.machine] : []), "--bg", "--json", "--keep", "--no-parent", "--cwd", this.o.cwd,
      "--label", `herdr-chat.chat=${this.o.chat}`, "--label", "herdr-chat.role=host",
      "--", ...hostArgv(remote ? { node } : cfg, host, Object.entries(env).map(([k, v]) => `${k}=${v}`)), "serve", "--chat", this.o.chat, "--cwd", this.o.cwd,
      "--state-dir", remote ? remote.stateDir : stateDir(), ...(remote ? [] : ["--app-home", appHome()]), "--provider", provider,
      ...(session ? ["--session", session] : []),
      // A Pi TUI this chat takes over: the host waits for its pid, then uses its model and
      // thinking (only while that pid lives: a later restart of the chat ignores them).
      ...(session && this.o.handOver?.pid ? ["--after-pid", String(this.o.handOver.pid),
        ...(this.o.handOver.model ? ["--model", this.o.handOver.model] : []),
        ...(this.o.handOver.thinking ? ["--thinking", this.o.handOver.thinking] : [])] : []),
      // The agent's command and arguments (readConfig).
      ...(command ? [`--${provider}`, command] : []),
      ...(agent.args.length ? ["--", ...agent.args] : []),
    ];
    const r = await hc(args);
    this.o.log?.(`hc run host: code ${r.code} ${r.stdout.trim()} ${r.stderr.trim()}`);
    if (r.code !== 0) {
      if (this.started === started) this.started = null;
      this.startFailed = true;
      this.set("failed", startError((r.stderr || r.stdout).trim(), this.o.cwd), cx);
      return;
    }
    try {
      started.address = JSON.parse(r.stdout).address ?? null;
    } catch {}
    if (!started.address) started.at = Date.now(); // no address to watch: the grace from now
  }

  req(op, args = {}, { timeout = 30000 } = {}) {
    const link = this.link;
    if (!link || this.status !== "connected") return Promise.reject(new NotTaken("not connected to the host"));
    const id = `m${this.nextId++}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, op, deadline: Date.now() + timeout });
      link.send({ t: "req", id, op, ...args }).catch((e) => {
        this.pending.delete(id);
        reject(e);
      });
    });
  }

  failPending(why) {
    for (const [, p] of this.pending) p.reject(new Error(why));
    this.pending.clear();
  }

  resync() {
    this.link?.close();
  }

  close() {
    this.closed = true;
    this.resync();
  }
}
