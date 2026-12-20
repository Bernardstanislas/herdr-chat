// A chat on another machine: `props.machine` names one of the app's machines (`hc machine ls`), and the
// chat's host runs there, in a terminal of that machine's core, next to the agent and the files. The chat
// pane stays a pane of that machine's space, as any pane there.
//
// - The app names that machine's spaces, tabs, panes and terminals "<machine>/<id>"; its core, its layout
//   document and the host's own registry know them as "<id>" (bare, full).
// - The host is the machine's own herdr-chat (a release in ~/.local/share/herdr-chat/current, or
//   herdr-chat-host on its login PATH), found once per machine (connection.js remoteSetup), its state in
//   the host's default ~/.local/state/herdr-chat there.
// - Files go through the machine's core (`hc exec --on`); the host's WebSocket, which listens on that
//   machine's 127.0.0.1 only, through an ssh port forward (one shared ssh connection per machine).

import { exec, home, setShared, shared } from "herdr";

/**
 * The machine a chat's props name, or null for this one. Read it once, in the view's init, and pass it on
 * (`m` below): the app's props() is only this copy's during a call into it; after an await it can be
 * another chat's (Herdr 0.1.21), and a chat on this machine then started its host on another one.
 */
export function machineOf(p) {
  const m = p?.machine;
  return typeof m === "string" && m ? m : null;
}

/** exec / readTextFile options that run on machine `m`. */
export const onMachine = (m) => (m ? { on: m } : undefined);

/** An id as machine `m`'s core knows it: "<machine>/t7" → "t7". */
export function bare(id, m) {
  return m && typeof id === "string" && id.startsWith(`${m}/`) ? id.slice(m.length + 1) : id;
}

/** An id of machine `m`'s core as the app names it: "t7" → "<machine>/t7". */
export function full(id, m) {
  return m && id && !String(id).includes("/") ? `${m}/${id}` : id;
}

/** Whether an app id (a tab, a pane, a terminal) is on machine `m`. */
export function onThisMachine(id, m) {
  return m ? String(id).startsWith(`${m}/`) : !String(id).includes("/");
}

const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// ---- the host's port, through ssh ------------------------------------------------------------

const forwards = new Map(); // "<ssh>:<port>" → the local port
// The same, kept across the app's restarts (shared values are saved): a restart reuses a forward still open on
// the shared connection instead of adding one. Without it, forwards piled up on the connection past ssh's open
// files limit, and new chats stayed "Starting".
const SAVED = "herdr-chat.forwards";
const saved = () => shared(SAVED) ?? {};
function save(key, local) {
  const all = { ...saved() };
  if (local) all[key] = local;
  else delete all[key];
  setShared(SAVED, all);
}

const controlPath = (ssh) => `${home()}/.ssh/herdr-chat-${String(ssh).replace(/[^\w.-]/g, "_")}.sock`;

/**
 * The local port that reaches 127.0.0.1:<port> on the chat's machine: a forward on one shared ssh
 * connection per machine (ControlMaster, kept open), made once. `ssh`: the destination, the machine's
 * name unless settings.json says otherwise (connection.js).
 */
export async function forwardPort(ssh, port) {
  const key = `${ssh}:${port}`;
  if (forwards.has(key)) return forwards.get(key);
  const old = Number(saved()[key]) || 0;
  const script = [
    `S=${q(controlPath(ssh))}; H=${q(ssh)}; OLD=${old}`,
    // The shared connection holds one open file per forward: it starts with room for many.
    `ssh -o ControlPath="$S" -O check "$H" >/dev/null 2>&1 || (ulimit -n 4096 2>/dev/null; ssh -o BatchMode=yes -o ControlMaster=yes -o ControlPath="$S" -o ControlPersist=yes -o ServerAliveInterval=30 -fN "$H" </dev/null >/dev/null 2>&1) || { echo "ssh $H failed" >&2; exit 1; }`,
    // The forward of an earlier run of the app, still listening: reused (a wrong one fails to connect, and is dropped).
    `if [ "$OLD" -gt 0 ] && (exec 3<>"/dev/tcp/127.0.0.1/$OLD") 2>/dev/null; then echo "$OLD"; exit 0; fi`,
    `for i in 1 2 3 4 5 6 7 8; do P=$((20000 + RANDOM % 20000)); if ssh -o ControlPath="$S" -O forward -L "$P:127.0.0.1:${Number(port)}" "$H" >/dev/null 2>&1; then echo "$P"; exit 0; fi; done`,
    `echo "no free local port" >&2; exit 1`,
  ].join("\n");
  const r = await exec("/bin/bash", ["-c", script]);
  const local = Number(r.stdout.trim());
  if (r.code !== 0 || !local) throw new Error(`the host's port on ${ssh}: ${(r.stderr || r.stdout).trim()}`);
  forwards.set(key, local);
  if (local !== old) save(key, local);
  return local;
}

/** Forgets a forward that didn't connect (the host moved to another port), and closes it. */
export function dropForward(ssh, port) {
  const key = `${ssh}:${port}`;
  const local = forwards.get(key);
  if (!local) return;
  forwards.delete(key);
  save(key, null);
  exec("ssh", ["-o", `ControlPath=${controlPath(ssh)}`, "-O", "cancel", "-L", `${local}:127.0.0.1:${Number(port)}`, ssh]).catch(() => {});
}

// ---- files to and from the machine (through its core: hc exec --on) ---------------------------

// Into <cwd>/.context/ on the machine, which git ignores there (the repository's info/exclude) and
// which goes with the worktree. A name already there gets the time in front. Prints each file's path.
const UPLOAD = String.raw`hc=$1 m=$2 cwd=$3; shift 3
"$hc" exec --on "$m" -- /bin/sh -c 'mkdir -p "$1/.context" || exit 1
ex=$(git -C "$1" rev-parse --git-path info/exclude 2>/dev/null) && cd "$1" && mkdir -p "$(dirname "$ex")" && { grep -qxF .context/ "$ex" 2>/dev/null || echo .context/ >> "$ex"; }
exit 0' sh "$cwd" >/dev/null || exit 1
for f in "$@"; do
  name=$(basename "$f" | tr -c 'A-Za-z0-9._\n-' '-')
  dest=$("$hc" exec --on "$m" -- /bin/sh -c 'd="$1/.context/$2"; [ -e "$d" ] && d="$1/.context/$(date +%H%M%S)-$2"; printf %s "$d"' sh "$cwd" "$name") || exit 1
  "$hc" exec --on "$m" -i --timeout 600 -- /bin/sh -c 'cat > "$1"' sh "$dest" < "$f" || exit 1
  printf '%s\n' "$dest"
done`;

/** Copies local files to the chat's folder on machine `m` (<cwd>/.context/): their paths there. */
export async function uploadFiles(hc, m, cwd, files) {
  const r = await exec("/bin/sh", ["-c", UPLOAD, "upload", hc || "hc", m, cwd, ...files], { timeout: 660_000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `exit ${r.code}`).trim().split("\n").pop());
  return r.stdout.split("\n").filter(Boolean);
}

/** Copies a file of machine `m` to `local` (its folder made). */
export async function fetchFile(hc, m, path, local) {
  const script = 'mkdir -p "$(dirname "$4")" && "$1" exec --on "$2" --timeout 120 -- cat -- "$3" > "$4.part" && mv "$4.part" "$4"';
  const r = await exec("/bin/sh", ["-c", script, "fetch", hc || "hc", m, path, local], { timeout: 130_000 });
  if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim().split("\n").pop());
  return local;
}
