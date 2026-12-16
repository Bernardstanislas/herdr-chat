import { readLaunch, type Launch } from "../launch.ts";

export const acpTuiLaunch = (agent: string) => (argv: string[]): Launch =>
  readLaunch({ options: {}, subcommands: [], unknown: (o) => `${agent}'s options aren't read for a chat yet (${o})` }, argv);
