import { readLaunch, type Launch } from "../launch.ts";

/** Each ACP agent's subcommands, from its CLI reference (Antigravity's, oh-my-pi's docs/cli-reference.md, Devin's). */
export const ACP_SUBCOMMANDS = {
  agy: ["acp", "agents", "agent", "changelog", "conversations", "help", "install", "login", "logout", "mcp", "mic-serve", "models", "plugin",
    "plugins", "remote-control", "update", "usage"],
  omp: ["launch", "acp", "auth-broker", "auth-gateway", "agents", "bench", "browser-relay", "cleanse", "collab", "clip", "commit", "completions",
    "compress", "config", "debug", "dry-balance", "find", "gc", "grep", "gallery", "git", "grievances", "if-bench", "images", "img", "install",
    "join", "login", "models", "plugin", "plugins", "play", "predict", "ps", "say", "share", "setup", "shell", "read", "render", "skill",
    "skills", "ssh", "stats", "stream", "update", "usage", "tiny-models", "token", "toks", "ttsr", "worktree", "wt", "wm-bench", "size-bench",
    "search", "q", "web-search"],
  devin: ["auth", "mcp", "models", "rules", "skills", "plugins", "migrate", "list", "ls", "cloud", "connect", "version", "acp", "update",
    "sandbox", "setup", "doctor", "airgap", "ssh", "forward", "worker", "uninstall"],
};

export const acpTuiLaunch = (agent: string, subcommands: string[]) => (argv: string[]): Launch =>
  readLaunch({ options: {}, subcommands, unknown: (o) => `${agent}'s options aren't read for a chat yet (${o})` }, argv);
