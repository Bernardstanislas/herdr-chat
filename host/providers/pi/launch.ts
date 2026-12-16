// Pi's TUI arguments (`pi [options] [@files…] [messages…]`), for a chat (host/providers/launch.ts).
import { KEEP, KEEP1, readLaunch, refuse, rules, type Launch } from "../launch.ts";

const PI = {
  options: rules([
    [["--model", "--provider", "--thinking", "--api-key", "--models", "--name", "-n", "--append-system-prompt", "--system-prompt",
      "--extension", "-e", "--skill", "--prompt-template", "--theme", "--tools", "-t", "--exclude-tools", "-xt", "--agent-dir", "--session-dir"], KEEP1],
    [["-nt", "-nbt", "-ne", "-ns", "-np", "-nc", "-na", "--approve", "-a", "--offline", "--verbose"], KEEP],
    [["--print", "-p"], refuse("-p is a print mode")],
    [["--mode"], refuse("--mode picks a print or RPC mode")],
    [["--export"], refuse("--export writes a file and exits")],
    [["--list-models"], refuse("--list-models prints and exits")],
    [["--continue", "-c", "--resume", "-r", "--session", "--session-id", "--fork"], refuse("a chat starts its own session (to open one, use Continue as chat)")],
    [["--use-theme", "--tui-mode"], refuse("a TUI display option")],
    [["--help", "-h", "--version", "-v"], refuse("prints and exits")],
  ]),
  prefixes: [["--no-", KEEP]] as [string, typeof KEEP][],
  subcommands: ["install", "remove", "uninstall", "update", "list", "config", "auth", "mcp"],
  atFiles: true,
  unknown: (o: string) => `unknown option ${o} (an extension's flags aren't read for a chat)`,
};

export const piTuiLaunch = (argv: string[]): Launch => readLaunch(PI, argv);
