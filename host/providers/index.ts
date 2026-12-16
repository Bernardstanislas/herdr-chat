// The adapters this host knows. The only module that imports a provider's code.
import { PiAdapter } from "./pi/adapter.ts";
import { ClaudeAdapter } from "./claude/adapter.ts";
import { CodexAdapter } from "./codex/adapter.ts";
import { AcpAdapter } from "./acp/adapter.ts";
import { AGY_PROFILE } from "./agy/profile.ts";
import { OMP_PROFILE } from "./omp/profile.ts";
import { DEVIN_PROFILE } from "./devin/profile.ts";
import { piTuiSession } from "./pi/tui.ts";
import { claudeTuiSession } from "./claude/tui.ts";
import { codexTuiSession } from "./codex/tui.ts";
import { agyTuiSession } from "./agy/tui.ts";
import { ompTuiSession } from "./omp/tui.ts";
import { devinTuiSession } from "./devin/tui.ts";
import { piTuiLaunch } from "./pi/launch.ts";
import { claudeTuiLaunch } from "./claude/launch.ts";
import { codexTuiLaunch } from "./codex/launch.ts";
import { ACP_SUBCOMMANDS, acpTuiLaunch } from "./acp/launch.ts";
import type { Launch } from "./launch.ts";
import type { ProviderAdapter, AdapterOptions } from "./types.ts";
import { processTable } from "../process.ts";
import { tuiProcess, type TerminalView, type TuiFound, type TuiQuery, type TuiSession } from "./tui.ts";

type Factory = {
  /** The agent's CLI, also its program's name (a TUI's process is found by it). */
  command: string;
  /** For the host's messages: "Pi", "Claude Code", "Codex". The new-chat mod has its own copy (CHOICES): it runs in
   *  the app, which can't import host code. */
  label: string;
  /** Herdr's name for the agent (OSC 7501 `app=`, its icon), when it isn't the id. */
  herdrApp?: string;
  create: (opts: AdapterOptions) => ProviderAdapter;
  /** Continue as chat: the session a running TUI of this agent has open (throws why not). */
  tuiSession: (q: TuiQuery) => TuiSession;
  /** An agent a chat starts: its TUI's arguments (after the program's name), read for a chat (launch.ts). */
  tuiLaunch: (argv: string[]) => Launch;
};

export const PROVIDERS: Record<string, Factory> = {
  pi: { command: "pi", label: "Pi", create: (o) => new PiAdapter(o), tuiSession: piTuiSession, tuiLaunch: piTuiLaunch },
  claude: { command: "claude", label: "Claude Code", create: (o) => new ClaudeAdapter(o), tuiSession: claudeTuiSession, tuiLaunch: claudeTuiLaunch },
  codex: { command: "codex", label: "Codex", create: (o) => new CodexAdapter(o), tuiSession: codexTuiSession, tuiLaunch: codexTuiLaunch },
  agy: { command: "agy", label: "Antigravity", herdrApp: "antigravity", create: (o) => new AcpAdapter(o, AGY_PROFILE), tuiSession: agyTuiSession, tuiLaunch: acpTuiLaunch("Antigravity", ACP_SUBCOMMANDS.agy) },
  omp: { command: "omp", label: "omp", create: (o) => new AcpAdapter(o, OMP_PROFILE), tuiSession: ompTuiSession, tuiLaunch: acpTuiLaunch("omp", ACP_SUBCOMMANDS.omp) },
  devin: { command: "devin", label: "Devin", create: (o) => new AcpAdapter(o, DEVIN_PROFILE), tuiSession: devinTuiSession, tuiLaunch: acpTuiLaunch("Devin", ACP_SUBCOMMANDS.devin) },
};

export function tuiSession(provider: string, q: TuiQuery): TuiSession {
  return factory(provider).tuiSession(q);
}

/** The agent's TUI process in a terminal, from what Herdr reports of it (tui.ts `tuiProcess`; throws why not). */
export function findTui(provider: string, terminal: TerminalView): TuiFound {
  const f = factory(provider);
  return tuiProcess({ terminal, command: f.command, label: f.label, processes: processTable });
}

/** The agent's name in its Herdr status report (OSC 7501 `app=`): Herdr's own, else the provider id. */
export function herdrApp(provider: string): string {
  return PROVIDERS[provider]?.herdrApp ?? provider;
}

/** The agent a program name runs (its CLI's name, any folder), or null. */
export function agentOf(program: string): string | null {
  const base = program.split(/[\\/]/).pop() ?? "";
  return Object.keys(PROVIDERS).find((p) => PROVIDERS[p]!.command === base) ?? null;
}

export function tuiLaunch(provider: string, argv: string[]): Launch {
  return factory(provider).tuiLaunch(argv);
}

function factory(provider: string): Factory {
  const f = PROVIDERS[provider];
  if (!f) throw new Error(`Unknown provider "${provider}" (known: ${providerNames().join(", ")})`);
  return f;
}

/** The agent a chat runs when none is named (a new chat with no --provider and no registry entry). */
export const DEFAULT_PROVIDER = "pi";

export function providerNames(): string[] {
  return Object.keys(PROVIDERS);
}

/** The agent command: `--<provider> <cmd>`, else `HERDR_CHAT_<PROVIDER>`, else the provider's own CLI. */
export function createAdapter(provider: string, opts: Omit<AdapterOptions, "command"> & { command?: string }): ProviderAdapter {
  const f = PROVIDERS[provider];
  if (!f) throw new Error(`Unknown provider "${provider}" (known: ${providerNames().join(", ")})`);
  return f.create({ ...opts, command: opts.command ?? process.env[`HERDR_CHAT_${provider.toUpperCase()}`] ?? f.command });
}
