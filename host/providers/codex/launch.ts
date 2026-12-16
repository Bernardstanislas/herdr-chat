// The chat runs `codex -c … app-server`, which ignores the TUI's own options: each kept option becomes its config key.
import { KEEP, KEEP1, readLaunch, refuse, rules, type Rule, type Launch } from "../launch.ts";

/** `-x value` as `-c key="value"`; with `values`, only those (what the config takes). */
const config = (key: string, values?: string[]): Rule => ({
  take: 1,
  to: (v) => !values || values.includes(v) ? ["-c", `${key}=${JSON.stringify(v)}`] : { refuse: `${key} ${v}: a chat takes ${values.join(", ")}` },
});

const CODEX = {
  options: rules([
    [["--config", "-c", "--enable", "--disable"], KEEP1],
    [["--strict-config"], KEEP],
    [["--model", "-m"], config("model")],
    [["--sandbox", "-s"], config("sandbox_mode", ["read-only", "workspace-write", "danger-full-access"])],
    // The TUI's values (codex 0.163); the config refuses "untrusted".
    [["--ask-for-approval", "-a"], config("approval_policy", ["on-request", "never"])],
    [["--dangerously-bypass-approvals-and-sandbox"], { take: 0, to: () => ["-c", 'sandbox_mode="danger-full-access"', "-c", 'approval_policy="never"'] }],
    [["--profile", "-p"], refuse("-p picks a profile, which the chat's codex app-server doesn't take")],
    [["--oss", "--local-provider"], refuse("a local provider isn't set up for a chat yet")],
    [["--search"], refuse("--search isn't passed to a chat yet")],
    [["--add-dir"], refuse("--add-dir isn't passed to a chat yet")],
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
