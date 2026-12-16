# Sub-agents a chat starts should open as chats

Status: research, 2026-12-16. **Not a design.** §1 and §2 are the goal and the
person's constraints. Everything after them is a lead: test it before you trust it.

## 1. The goal

You start agents in a chat (Pi, Claude Code, Codex, Antigravity, omp, Devin), and
those agents start other agents. Each of those agents should open as a chat, with
full streaming and the chat's controls. That applies to every way an agent starts
one:

- a helper with `hc run` (one helper, or "spawn 5 agents");
- an agent in a new tab, a split, or a new space, for example a worktree, through
  `herdr-app do space.new|tab.new|pane.split --argv …`;
- the helpers of those helpers, at any depth.

Today almost all of them open as TUIs. The pieces for a sub-agent that is a chat
already exist: `bin/herdr-chat-subagent`, the `pi-chat`/`claude-chat`/`codex-chat`
templates, and the click on a sub-agent's row that opens it as a chat
([subagent-chat.md](subagent-chat.md)). Agents don't use them, because:

- the `hc --skill` manual shows `hc run … pi …` and `hc run … claude "…"`;
- the person's own rules name the command (for example `hc run … -- pi --model …`
  for pstack subagents);
- the templates take no `--model`, `--thinking` or other agent options.

So advice (the note the install writes in each agent's `AGENTS.md`/`CLAUDE.md`) does
not fix it.

## 2. The person's constraints

1. **Herdr stays the way agents talk to agents.** A parent agent controls its
   helper with `hc read`, `hc send`, `hc wait`, `hc keys`, `hc interrupt`, the
   status and the parent's notes, as it does with a TUI. herdr-chat is a visual
   layer for the person. It must not change how agents see each other. A parent
   must be able to answer a helper's question (a permission, a trust dialog) the
   Herdr way.
2. **Full chats, not read-only views.** No design that gives up live streaming,
   the composer or the chat's controls.
3. **No changes to the person's system.** No changes to their shell, their global
   `PATH`, their agents' config files or their Herdr templates. The change applies
   only to agents a chat runs. The person's own terminals, and the new-agent menu
   (cmd+j p), start TUIs as they do today.
4. **A launch that can't become a chat opens as a terminal and says why.** The
   parent sees the reason in its output. It never fails quietly.
5. **No upstream change needed.** Herdr can change something later, but the
   solution can't wait for it.
6. **Every agent we support**, behind the provider seam (`host/providers/types.ts`).
   Agent-specific code goes in the agent's folder.
7. **Out of scope: memory.** A chat host costs about 70 MB (macOS footprint, 39–107 MB
   measured) on top of the agent (about 200 MB for Pi). A shared host for all chats
   is a separate project. Don't make it harder.

## 3. Ideas the person rejected, and why

| Idea | Why it was rejected |
|---|---|
| A read-only chat that reads a TUI's session file | It loses streaming and controls (§2.2) |
| Replace the TUI with a chat after it starts (Continue as chat, done automatically) | It kills the first turn, and the parent gets an exit note |
| Hooks in each agent that rewrite the command (`PreToolUse` and the like) | Six mechanisms. Antigravity's hook can only deny or ask. Changes the agents' config (§2.3) |
| Wait for a launch rule in herdr-core | Maybe never, and slow (§2.5) |
| A shim for `pi`/`claude` on the global `PATH` | Changes the system and the person's own terminals (§2.3) |
| Asking the agents better (instructions, templates) | Already tried. Agents follow the command their rules give |

## 4. Leads (test them; don't take them as given)

### 4.1 Facts checked on 2026-12-08…16 (hc 0.1.23, herdr-app 0.1.21)

- **hc has no launch hook.** Only template names are matched by name
  (`herdr-core crates/herdr-core/src/api/run.rs`, `templates.rs`). Any other argv
  runs as written.
- **A sub-agent gets nothing from its caller's environment.** The core builds the
  environment (`terminal_env`, `api/run.rs`). `FOO=bar hc run … sh -c 'echo $FOO'`
  prints nothing. So putting a `pi` shim on the caller's `PATH` doesn't work.
- **The caller's own `hc` is found on the caller's `PATH`.** A folder that the host
  puts first in its agent's environment (`host/providers/env.ts` `agentEnv`) wins:
  - Pi's bash tool: yes.
  - Claude Code's Bash tool: yes.
  - Codex: no by default (its login shell rebuilds `PATH`). Yes with
    `-c shell_environment_policy.set.PATH="<folder>:<host PATH>"`.
  - Antigravity, omp, Devin: not checked.
- **The agents write their session file during a turn,** not only at the end
  (Claude Code 35→62 lines, Pi 8→12, Codex 11→28 over a 24 s turn with two tools).
  This was relevant only to the rejected read-only idea.
- **Upstream, nothing helps yet.**
  - herdr-core #658 ("run_labels" config – default labels for runs that have no
    parent) shows that per-run config defaults are acceptable upstream. It doesn't
    apply to sub-agents.
  - herdr-core #337/#338 (a flag after a template's name becomes the task) make a
    template named `pi` a partial trick at most.
  - The sub-agent peek is still fixed in Rust (`peek_terminal`). Link handlers
    take URLs and files, not terminal addresses.
- **Memory** (macOS `footprint`, 9 running chats): host 39–107 MB, Pi under it
  163–385 MB, a Pi TUI about the same as Pi under a host.

### 4.2 One candidate design, from this research

**Not settled. Find a better one if it exists.**

1. **One launch command.** `herdr-chat <agent> [the agent's own TUI arguments]
   [task]` starts that agent as a chat. Each adapter translates its TUI's options
   (model, thinking, `@file`, the task). An option that makes no sense in a chat (a
   print mode like `-p` or `codex exec`) isn't translated: the launch stays a TUI.
2. **An `hc` wrapper on the PATH of agents that chats run.** It changes only
   `hc run … <agent> …` into `hc run … -- herdr-chat <agent> …`, and passes
   anything it can't read to the real `hc`, with a line saying why.
3. **The same for `herdr-app`** (`--argv` naming an agent → a chat tab, the way New
   chat opens one). Not tested.
4. **The chat's terminal answers like a TUI.** It already takes `hc send`, prints a
   transcript for `hc read`, and reports status. Missing: a parent that answers a
   question with `hc keys` or `hc send`.
5. **The host reports `working` until the launch task's turn ends,** so the
   parent's `hc wait` doesn't return before the task starts. (Today: `idle` when it
   starts listening. Without a launch task, `hc wait` treats a startup idle as
   stopped.)

Known risks of the candidate:
- It parses `hc run`'s flags, and depends on each agent's TUI options.
- An agent that runs `hc` by its full path, or talks to the core's socket
  directly, gets past the wrapper.
- `hc read` shows the chat's transcript, not the TUI's screen.

## 5. Open questions

1. Is there a cleaner place to intercept than the CLIs? For example the core
   socket, an agent's own launch tools, or something in the host.
2. How does a chat started with `herdr-app` know its parent, for nesting and
   lifetime?
3. Antigravity, omp, Devin: do their tools keep the `PATH` the host gives them?
4. Remove the install's sub-agents note from the agents' instruction files once
   this works?

## 6. What was chosen (2026-12-16)

### 6.1 Facts checked for this choice (hc 0.1.23, herdr-app 0.1.21, macOS)

Each was run, not read:

- **`hc` talks JSON-RPC to `$HC_SOCKET`.** A proxy on that path sees every call, one JSON line each
  (`terminal.run` with `argv` or `line`, `caller`, `env`, `labels`, …) until a `hello` with
  `framed: true` (`hc attach`), after which the stream is binary. `hc` passes `$HC_TERMINAL_ID` as the
  `caller` only when `$HC_TERMINAL_SOCKET` is the socket it uses, so both are set to the proxy. The
  core records the parent from `caller`, so a run through the proxy nests as before.
- **`herdr-app` talks to `$HERDR_APP_HOME/herdr-app.sock`**, one `{"do", "args"}` line each. A
  folder whose entries are links to the real home's, with a proxy as its `herdr-app.sock`, works for
  `ls`, `status`, `do` and `--skill`.
- **The agents' shell tools keep these variables.** Claude Code's Bash and Codex's shell (`codex
  exec`, its login shell) printed `HC_SOCKET` and `HERDR_APP_HOME` as given; Codex's login shell
  rebuilds `PATH` (§4.1) but not other variables. Pi's bash tool inherits the environment.
  Antigravity, omp and Devin: not installed here, not checked.
- **`terminal.run`'s `env` decides which program a name resolves to, templates included.** With
  `env: {PATH: "<folder>:…"}`, `argv: ["pi", …]` ran `<folder>/pi`, and a template whose command is
  `pi --model x` ran `<folder>/pi --model x`; the core still waited for its first status and pasted
  the body and the task (`first_message.sent: true`). So a launch is redirected without touching its
  argv, and the core keeps its template and launch-task rules.
- **`hc` prints the result's `output` field.** Piped (what agents see) it's in the JSON; a
  foreground run prints it after the program's own output. That is where a note reaches the parent.
- **Pi's RPC mode refuses `@file` arguments** ("not supported in RPC mode"): each agent's TUI
  arguments need translating, not passing through.
- **`hc wait` on a terminal that reports nothing until it works** waits for that work to end. The
  host reports `idle` as soon as it listens, so a plain `hc run pi "task"` followed by `hc wait`
  would return before the task starts.
- **A tab opened with `herdr-app` has no parent** (`hc get` → `parent: null`), TUI or not.

### 6.2 The options

| | Where it intercepts | Codex | `hc` by full path | Parses | Templates | Verdict |
|---|---|---|---|---|---|---|
| §4.2: `hc` and `herdr-app` wrappers on the agent's `PATH` | the CLIs | only with a `-c shell_environment_policy` override | missed | every `hc run` flag | rewrites them by hand | works, fragile |
| **Proxies on the agent's `HC_SOCKET` and `HERDR_APP_HOME`** | the wire (JSON-RPC, `{"do"}`) | yes, unchanged | caught | JSON params | the core runs them; `env.PATH` picks the chat | **chosen** |
| A `pi`/`claude` shim on the caller's `PATH` | the agent's name | — | — | — | — | doesn't work: the core builds a sub-agent's environment (§4.1) |
| A launch rule in herdr-core | the core | yes | yes | — | yes | rejected (§3, §2.5) |

### 6.3 The design

Each chat host gives its agent two private sockets, and nothing else changes:

- `HC_SOCKET` and `HC_TERMINAL_SOCKET` → the host's **core proxy**. It forwards every byte. For a
  `terminal.run` whose program is an agent (argv[0], a plain `line`, or a template whose command is
  one), it asks that agent's adapter whether its TUI arguments make sense in a chat. Yes: it adds
  the host's `as-chat` folder first on the run's `PATH` (`bin/as-chat/<agent>` → `herdr-chat-subagent
  --tui <agent> …`), so that name starts a sub-agent chat with the same arguments. No: the run goes
  through unchanged and the result's `output` says why (`herdr-chat: opened as a terminal: -p is a
  print mode`).
- `HERDR_APP_HOME` → a folder of links to the real home with the host's **app proxy** as its socket.
  `space.new`, `tab.new`, `pane.split` and `terminal.open` with an agent's `argv` start that chat's
  host (`terminal.run`, as the chat mod starts one, with the chat arguments and `--task`), wait for it
  to register, then become the same command with the chat mod (`mod: "chat"`, props `{chat, provider,
  cwd}`), the way New chat opens one; `space.new` opens the space, then the chat tab, and closes the
  shell tab. The proxy starts the host because Herdr runs a mod pane's view only once its tab shows: a
  background tab's chat would start nothing until the person opened it. The reply gains the host's
  `terminal`, so the caller can `hc wait` on it.

Each adapter translates its own TUI's arguments (`host/providers/<agent>/tuiargs.ts`, on the
`Factory`): model, thinking, the prompt and `@file`s become the agent's chat arguments and the
first message; anything else it can't map (a print mode, a subcommand, an unknown option) is a
"no" with the reason. The host takes the first message as a **launch task** (`--task`): it reports
`working` from its first status until that turn ends. A chat's terminal also answers a question
like a TUI: the transcript prints the dialog with numbered choices, and while it's open `hc send`
answers it (a number, an option, `y`/`n`, text) and `hc keys … down enter` moves and picks.

Nesting needs nothing more: a sub-agent chat's host gives its own agent the same proxies. A chat
opened with `herdr-app` has no parent, as a TUI tab has none.

What stays a terminal, and how the parent learns it: the result's `output` line (`hc run`), the
reply's `herdr-chat` field (`herdr-app`). A client that ignores `HC_SOCKET` (a hard-coded socket
path) isn't seen, and opens a TUI as before.

Windows: no proxies (the app's socket is AF_UNIX, which Node can't open there): launches stay TUIs.
