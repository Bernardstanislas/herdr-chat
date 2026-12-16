// Claude Code's TUI arguments (`claude [options] [prompt]`), for a chat (host/providers/launch.ts).
import { KEEP, KEEP1, KEEP_MANY, readLaunch, refuse, rules, type Launch } from "../launch.ts";

const CLAUDE = {
  options: rules([
    [["--model", "--effort", "--permission-mode", "--append-system-prompt", "--system-prompt", "--settings", "--setting-sources",
      "--agent", "--agents", "--plugin-dir", "--fallback-model", "--name", "-n"], KEEP1],
    [["--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools", "--add-dir", "--mcp-config", "--tools", "--betas"], KEEP_MANY],
    [["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--strict-mcp-config", "--disable-slash-commands",
      "--verbose", "--ide", "--chrome", "--no-chrome"], KEEP],
    [["--print", "-p"], refuse("-p is a print mode")],
    [["--continue", "-c", "--resume", "-r", "--session-id", "--fork-session", "--from-pr", "--teleport"], refuse("a chat starts its own session (to open one, use Continue as chat)")],
    [["--bg", "--background", "--cloud", "--desktop", "--remote-control", "--tmux", "--worktree", "-w"], refuse("it runs the session somewhere else")],
    [["--output-format", "--input-format", "--json-schema", "--max-budget-usd", "--include-partial-messages", "--replay-user-messages"], refuse("a print-mode option")],
    [["--help", "-h", "--version", "-v"], refuse("prints and exits")],
  ]),
  subcommands: ["accept-program", "agents", "attach", "auth", "auto-mode", "doctor", "gateway", "import", "install", "logs", "mcp", "plugin", "plugins",
    "purge", "respawn", "rm", "setup-token", "stop", "kill", "ultrareview", "update", "upgrade"],
};

export const claudeTuiLaunch = (argv: string[]): Launch => readLaunch(CLAUDE, argv);
