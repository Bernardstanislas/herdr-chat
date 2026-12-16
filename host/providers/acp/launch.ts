// Antigravity's, omp's and Devin's TUI arguments, for a chat (host/providers/launch.ts): the prompt only.
// Their options aren't read yet: a launch with one stays a terminal and says so.
import { readLaunch, type Launch } from "../launch.ts";

export const acpTuiLaunch = (agent: string) => (argv: string[]): Launch =>
  readLaunch({ options: {}, subcommands: [], unknown: (o) => `${agent}'s options aren't read for a chat yet (${o})` }, argv);
