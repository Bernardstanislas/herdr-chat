# herdr-chat

[![CI](https://github.com/ChmaraX/herdr-chat/actions/workflows/ci.yml/badge.svg)](https://github.com/ChmaraX/herdr-chat/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ChmaraX/herdr-chat)](https://github.com/ChmaraX/herdr-chat/releases/latest)
[![License](https://img.shields.io/github/license/ChmaraX/herdr-chat)](LICENSE)

<p align="center">
  <a href="#features">features</a> · <a href="#install">install</a> · <a href="#quick-start">quick start</a> · <a href="#keys">keys</a> · <a href="#configuration">configuration</a> · <a href="#limitations">limitations</a> · <a href="CHANGELOG.md">changelog</a>
</p>

A native chat for **Pi, Claude Code, Codex, Antigravity, omp and Devin** in the
[Herdr](https://herdr.dev) desktop app, in place of their terminal UIs. Each
agent is the CLI you already use, with your login, settings, extensions,
skills and sessions. The chat only draws it.

https://github.com/user-attachments/assets/cefe4c53-19f6-4c3b-8188-f8480f4c2816

> **Pairs well with**
> - [herdr-gitview](https://github.com/ChmaraX/herdr-gitview): review, stage, and commit agent changes
> - [herdr-nvim](https://github.com/ChmaraX/herdr-nvim): a persistent nvim sidebar, one key away

## Features

- **One chat for every agent** - the same timeline, keys and pickers for Pi,
  Claude Code, Codex, Antigravity, omp and Devin. Each control shows only where the agent
  supports it.
- **Readable answers** - streaming markdown, highlighted code, Mermaid
  diagrams you can zoom, and tool cards with diffs and exit codes.
- **Approvals** - allow once, always, or deny with a reason, by key.
- **Steer or queue** - while the agent works, Enter steers it and ⌥Enter
  queues a follow-up. Queued messages can be edited, moved or removed.
- **Pickers** - model, thinking effort and permission mode, from the chips
  under the composer or by key.
- **The branch** - under the composer, a click copies it. It follows
  switches made anywhere, the agent's own included.
- **Usage limits** - your Claude Code or Codex subscription's windows under
  the composer (`5h 12% · week 57%`), with where they come from and when
  each starts over in the tooltip. Pi, Antigravity, omp and Devin report
  none, so they show none. They come with the agent's responses, so a new
  chat shows them after its first answer.
- **Background tasks** - what Claude Code runs in the background (a
  command started with `run_in_background`, an async sub-agent) shows under
  the composer as "N in background". A click opens each one live beside the
  chat: a command's output, or the sub-agent's transcript.
- **Slash commands and skills** - your commands, prompt templates and
  skills, plus the built-ins (`/model`, `/compact`, `/resume`, `/fork`,
  `/tui`…). A skill becomes a pill in your message.
- **The agent's own screens** - `/login`, `/settings` and the commands that
  only exist in the agent's terminal UI open in a dialog over the chat.
  `/tui` continues the session there.
- **`/fork`** - a new session up to any earlier message, with that message
  back in the composer.
- **Continue as chat** - right-click a running Pi, Claude Code, Codex,
  Antigravity or omp terminal → **Continue as chat**: the chat takes over its session.
- **Sub-agent chats** - your agents start their helpers as chats. Click a
  helper's row in the agents list to read along or type to it.
- **A normal Herdr agent** - each chat has a status in the agents list and
  tab bar, `hc send` reaches it and `hc read` prints its transcript.

## Requirements

- The **Herdr desktop app** (0.1.12 or later), and herdr-core (`hc`) on
  `PATH`.
- **Node 20** or later.
- At least one agent on `PATH`, signed in: `pi` (1.5 or later), `claude`,
  `codex`, `agy` (Antigravity), `omp` (oh-my-pi) or `devin` (Devin CLI).
- macOS, Linux or Windows. On Linux, pasting an image needs `wl-paste`
  (wl-clipboard, Wayland) or `xclip` (X11), and large images are shrunk with
  ImageMagick when it's installed (else sent as they are). On Windows, the
  install runs in Git Bash ([Git for Windows](https://gitforwindows.org)), and
  the clipboard, the process list and image shrinking go through the built-in
  Windows PowerShell (ImageMagick's `magick` first, when installed). Agents
  installed with npm (`claude.cmd`, `codex.cmd`, `pi.cmd`) work as they are.

## Install

With the Herdr app open (on Windows, in Git Bash):

Windows (Git Bash): experimental. Not tested in CI; please report what breaks.

```sh
curl -fsSL https://raw.githubusercontent.com/ChmaraX/herdr-chat/main/install.sh | sh -s -- --app
```

It downloads the release, checks it, adds its mods, binds ⌘I
(Ctrl+Alt+Shift+P on Linux and Windows) to the launcher where it's free, and points the agents list and the right-click
menu at the chat. No clone, no npm install. Or ask the agent in your Herdr
window to "add the mod at github.com/ChmaraX/herdr-chat".

- **Update:** once a day the app looks for a new release and offers it
  (**Update** installs it), or run the same command again. Then it asks to
  restart the open chats on the new version: each keeps its conversation,
  and one that's working restarts when it's done. **Later** leaves a
  Restart button in each of them; `/reload` does the same.
- **Uninstall:** the same command with `--uninstall`. It puts back exactly
  what install changed.
- **Options:** `--no-subagents` (no sub-agent templates or notes),
  `--no-layout` (leave your layout alone). The full list of what install
  changes is in [herdr-app/RECIPE.md](herdr-app/RECIPE.md).

## Quick start

1. **Open a chat.** ⌘I, then **P**i, **C**laude Code or Code**X**. It opens
   in a new tab, in the focused terminal's folder.
2. **Talk to it.** Enter sends. `@` finds files; paste or drop an image to
   attach it (files copied in Finder or a file manager are attached too, not
   pasted as their name). While it works, Enter steers and ⌥Enter queues; Esc stops.
3. **Pick a model or effort.** Click the chips under the composer, or
   `/model` and `/thinking`.
4. **Approve.** An approval card takes 1, 2 or 3: allow once, always, deny.
5. **Go further.** `/fork` from an earlier message, `/resume` another
   session, `/tui` for the agent's own terminal UI on the same session.

## Keys

| Key | Where | What |
|---|---|---|
| ⌘I | anywhere | The launcher (⌘J A when ⌘I is taken) |
| Enter / ⌥Enter | composer | Send; while the agent works, steer / queue a follow-up |
| Esc, ⌃C | chat | Stop the run (Esc also closes a menu or dialog) |
| 1–9, ↑↓, Space, Enter | an approval or question card | Answer it, with nothing typed |
| ⇧⌘M / ⇧⌘T / ⇧⌘A | chat | Model, effort, permission-mode picker |
| ⇧Tab | composer | Next permission mode (next thinking level for Pi) |
| ⌥⌘T | chat | `/tui` |
| ⇧⌘R | chat | Resume another session |
| ⇧⌘N | chat | A new chat with the same agent, same folder |

On Linux and Windows the chat's keys use Ctrl where macOS uses ⌘: [the Linux
keys](herdr-app/mods/chat/KEYS.md).

Change them, or bind a key per agent, in
`~/.config/herdr-app/data/herdr-chat/keys.json`:
[herdr-app/mods/chat/KEYS.md](herdr-app/mods/chat/KEYS.md).

## Configuration

The model, effort, permissions, MCP servers and the rest stay in each
agent's own settings: the chat runs the same CLI you use in a terminal.
What the chat itself takes goes in
`~/.config/herdr-app/data/herdr-chat/settings.json` (install never writes
it; every key is optional):

```json
{
  "env": { "KEY": "value" },
  "pi":     { "command": "/path/to/pi", "args": ["--model", "anthropic/claude-sonnet-4-5"] },
  "claude": { "env": { "CLAUDE_CONFIG_DIR": "/path/to/config" } },
  "codex":  { "tui": ["my-wrapper", "codex"] },
  "updates": { "check": false },
  "cost": false,
  "limits": false,
  "titles": { "enabled": true, "model": "haiku", "language": "English" }
}
```

`env` is for every agent. Per agent: `command` (instead of the one install
found), `args` (added to the agent's), `env`, and `tui` (the program `/tui`
runs). A new chat picks up a change. `updates.check: false` stops the daily
look for a new release (a release install only); `updates.feed` points it at
another URL with GitHub's release JSON. `cost: false` hides the cost, both
next to the context meter and under each answer (the context and tokens
stay). `limits: false` hides the usage limits under the composer.
`titles.enabled: true` names a chat's tab with a short title (2 to 5
words) that the agent's small model writes once it has answered, instead
of the first line of your first message. It's off by default because each
title is one call to the model (once per session; a restart or `/resume`
reuses it). `model` is the model it runs on (default `haiku`), `language`
the title's language (default English). Only Claude Code makes titles for
now; with other agents the tab keeps the first line. A name you give the
session (`/rename`) or the tab still wins.

Claude Code chats start in the mode of your `permissions.defaultMode`. To
start chats in another one, set `HERDR_CHAT_CLAUDE_MODE` in `claude.env`
(for example `"bypassPermissions"`: naming Bypass there also offers it in the
mode picker). In Bypass the chat never shows a permission card: it allows the
few checks Claude Code still asks about in that mode. Questions and plan
approval still ask.

### Chats on another machine

New chat in another machine's space (`hc machine`: a server, a VM) runs the
chat's host on that machine, next to the agent and the files. Install
herdr-chat there too, without the app: the one-liner with `--host-only`
(`… | sh -s -- --host-only`; in a clone, `./install.sh --host-only` after
`npm ci`) puts it in `~/.local/share/herdr-chat/current`; `herdr-chat-host`
on the machine's login PATH works too. It needs Node and `hc` there, and
`ssh <machine>` from this computer without a password. The chat finds
herdr-chat, `node`, `hc` and the agent there by itself; `machines.<name>` in
`settings.json` names them instead, and the ssh destination for the host's
port (default: the machine's name):

```json
{ "machines": { "box": { "ssh": "me@box.example", "stateDir": "/srv/chat-state", "claude": { "command": "/opt/claude/bin/claude" } } } }
```

Each key is optional: `ssh`, `host`, `node`, `hc`, `stateDir` (default
`~/.local/state/herdr-chat` there) and `<agent>.command`. A layout or a
script can open such a chat as a `chat` pane with `props.machine`, the
machine's name in `hc machine ls`. A paste (⌘V) or a drop sends the files to
`.context/` in the chat's folder there, which git ignores.

## Dictation

A microphone button in the composer (and the `dictate` shortcut, ⇧⌘Space) runs
a dictation program of your choosing, on this computer. The chat has no speech
model of its own: it starts the program, shows its progress above the composer,
and puts what it prints at the end of the composer. Set it in settings.json:

```json
{ "dictation": { "command": "~/bin/my-dictation" } }
```

`command` is a path or an argv. The program is run as:

- `<command> listen --state <file>`: listen until told to stop, then print the
  text on stdout and exit 0. A non-zero exit with nothing printed is an error,
  its last stderr line shown under the composer. While it listens it may write
  `<file>` (JSON, replaced whole) with `phase` (`loading`, `listening`,
  `transcribing`, `correcting`), `text` (the words so far), `level` (the voice,
  0 to 1) and `secs`;
- `<command> stop`: make the running `listen` stop (the button again, or the shortcut).

One dictation runs at a time, across chats. Without `dictation` in settings.json
there is no button.

## Limitations

- **Chats on another machine** need herdr-chat and Node installed there, and
  `ssh <machine>` working from this computer without a password (the chat's
  link to its host goes through it). `/tui`, the other hand-offs and Continue
  as chat stay this computer's.
- **The end-to-end tests drive macOS only** (`tests/e2e/`); on Linux and
  Windows the host's tests run, and the mods were tried by hand.
- **Windows (Git Bash): experimental.** Not tested in CI; please report what breaks.
- **Windows:** a chat's tab has two panes (the chat and its hidden host), so a
  layout that frames focused panes only in a split draws that frame around the
  chat. Continue as chat stops the TUI with `taskkill` (Windows has no SIGTERM):
  the agents keep their sessions as they go, so nothing is lost, but a TUI gets
  no chance to say goodbye.
- **Run the install again after a Herdr update.** The agents list and the
  right-click menu are copies of Herdr's, made at install time.
- **Only herdr-chat's agents list highlights the chat you're in.** Herdr's own
  list and other sidebars don't: Herdr has no way for a chat's pane to stand
  for its agent's terminal.
- **The agents list forgets its folds once.** In Herdr 0.1.19+'s sidebar,
  install and uninstall swap the agents block's mod, and Herdr keeps a mod's
  state by its name: the Idle group folds again, helpers unfold and the times
  start over. Pins stay.
- **Continue as chat on Codex guesses the session** when Codex runs on its
  shared daemon (the default): the newest session in that folder. With
  `codex --no-daemon` it's exact.
- **Codex reports no cost**, so its meter shows tokens only.
- **Not in the command palette.** Use the keys.

## Development

```sh
git clone https://github.com/ChmaraX/herdr-chat
cd herdr-chat && npm ci            # Node 24: a checkout runs the TypeScript itself
./install.sh --app                 # installs this checkout into the running app
```

`npm test` runs the host's tests (fake agents; `LIVE=1` for the real ones),
`npm run e2e` drives a private Herdr app. How it's built:
[docs/dev/](docs/dev/), [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
