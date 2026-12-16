// Codex's TUI arguments (`codex [options] [prompt]`), for a chat (host/providers/launch.ts). The chat runs
// `codex [options] app-server`: its options are the TUI's global ones.
import { KEEP, KEEP1, readLaunch, refuse, rules, type Launch } from "../launch.ts";

const CODEX = {
  options: rules([
    [["--model", "-m", "--config", "-c", "--enable", "--disable", "--sandbox", "-s", "--ask-for-approval", "-a", "--profile", "-p",
      "--local-provider", "--add-dir"], KEEP1],
    [["--oss", "--search", "--dangerously-bypass-approvals-and-sandbox", "--strict-config"], KEEP],
    [["--image", "-i"], refuse("-i attaches images, which a chat's first message can't take yet")],
    [["--cd", "-C"], refuse("-C picks the folder: use hc run --cwd")],
    [["--remote", "--remote-auth-token-env", "--worktree"], refuse("it runs the session somewhere else")],
    [["--help", "-h", "--version", "-V"], refuse("prints and exits")],
  ]),
  subcommands: ["agents", "exec", "e", "review", "login", "logout", "mcp", "plugin", "app-server", "remote-control", "app", "completion", "update",
    "doctor", "sandbox", "debug", "apply", "a", "resume", "queue", "archive", "delete", "migrate-rollouts", "unarchive", "fork", "cloud",
    "exec-server", "features", "help"],
};

export const codexTuiLaunch = (argv: string[]): Launch => readLaunch(CODEX, argv);
