// The host's pane, hidden. A chat's host terminal is a pane of the chat's
// tab, so Herdr lists it as an agent (the agents list, the tab and space
// dots, cmd-]/cmd-[, its own toasts), but that pane is marked `hidden: true`
// in the core's layout document ("herdr-app"): Herdr doesn't draw it and
// gives it no room, through splits, closes and restarts. No command reaches
// a pane's `hidden`, so the document is written here (doc.get, edit, doc.set
// with the version read; docs/dev/research/split-glitch.md §2–§3).
//
// A chat on another machine (machine.js): its tab is in that machine's core and document, which name
// things without the "<machine>/" the app puts in front. Ids go in bare and come out full. `m`: the
// chat's machine (machine.js machineOf), null for this one.

import { exec, panes, spaces } from "herdr";
import * as fs from "fs/promises";
import { readConfig, remoteSetup, stateDir } from "./connection.js";
import { bare, full, onMachine, onThisMachine } from "./machine.js";
import { PLATFORM } from "./platform.js";
import { hexId } from "./util.js";

const HELLO = '{"jsonrpc":"2.0","id":1,"method":"hello","params":{"generation":1}}';
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// One request over `hc connect`: its result, or a thrown error (`kind` set from the core's error data).
// `at` (epoch ms): connected first, the request is sent then (the process start doesn't delay it).
async function rpc(m, method, params, at = null) {
  const req = JSON.stringify({ jsonrpc: "2.0", id: 2, method, params });
  const wait = at ? `perl -MTime::HiRes=time,sleep -e '$d = $ARGV[0] - time; sleep($d) if $d > 0' ${(at / 1000).toFixed(3)}; ` : "";
  // The core of the chat's machine: its hc, there.
  const hcBin = m ? (await remoteSetup(m))?.hc || "hc" : "hc";
  const r = PLATFORM.win && !m ? await winRpc(req, at)
    : await exec("/bin/sh", ["-c", `{ printf '%s\\n' ${q(HELLO)}; ${wait}printf '%s\\n' ${q(req)}; } | ${q(hcBin)} connect`], onMachine(m));
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `hc connect: exit ${r.code}`);
  const res = r.stdout.trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x?.id === 2);
  if (!res) throw new Error(`${method}: no answer`);
  if (res.error) throw Object.assign(new Error(res.error.message ?? `${method} failed`), { kind: res.error.data?.kind ?? null });
  return res.result;
}

// Windows: no sh to pipe into hc connect, and the document can outgrow a command line (32 767 characters):
// the lines go in a file, which the host's core-rpc (bin/herdr-chat-host.mjs) sends and then deletes. A node that
// never started leaves it: deleted here then (hideHost retries).
async function winRpc(req, at) {
  const cfg = await readConfig();
  const dir = `${stateDir()}/rpc`;
  await fs.mkdir(dir, { recursive: true });
  const file = `${dir}/${hexId(16)}.jsonl`;
  await fs.writeFile(file, `${HELLO}\n${req}\n`);
  try {
    return await exec(cfg.node || "node", [cfg.host, ...(cfg.hc ? [`HERDR_CHAT_HC=${cfg.hc}`] : []), "core-rpc", "--lines-file", file, ...(at ? ["--at", String(Math.round(at))] : [])]);
  } finally {
    await fs.unlink(file).catch(() => {});
  }
}

// The layout document and its version: {value, version}.
export async function getDoc(m) {
  const r = await rpc(m, "doc.get", { name: "herdr-app" });
  return { value: r?.value ?? null, version: r?.version ?? 0 };
}

// Write it if nobody wrote since `version` read it: the new version, else throws (kind "conflict").
export async function setDoc(m, value, version, at = null) {
  return (await rpc(m, "doc.set", { name: "herdr-app", value, version }, at))?.version ?? null;
}

function walk(n, f, parent = null) {
  if (!n) return;
  f(n, parent);
  for (const c of n.children ?? []) walk(c, f, n);
}

// Where things are in the document: the chat's own pane and the host's.
// {chat: {pane, tab, space} | null, host: {pane, tab, space, hidden, px} | null}
export function locate(doc, chat, terminal, m) {
  let me = null, host = null;
  terminal = bare(terminal, m);
  for (const s of doc?.spaces ?? []) for (const t of s.tabs ?? []) walk(t.root, (n) => {
    const c = n.content;
    if (c?.mod && c.props?.chat === chat && !me) me = { pane: full(n.id, m), tab: full(t.id, m), space: full(s.id, m) };
    if (terminal && c?.terminal === terminal && !host) host = { pane: full(n.id, m), tab: full(t.id, m), space: full(s.id, m), hidden: Boolean(n.hidden), px: n.size?.px ?? null };
  });
  return { chat: me, host };
}

// The edit that hides `terminal` in `tab`: its node marked hidden, or a
// hidden node appended to the tab's root. Returns what it did, or null when
// there's nothing to do (already hidden) or no such tab.
export function hideIn(doc, tab, terminal, m) {
  tab = bare(tab, m);
  terminal = bare(terminal, m);
  let node = null;
  for (const s of doc?.spaces ?? []) for (const x of s.tabs ?? []) walk(x.root, (n) => { if (n.content?.terminal === terminal) node = n; });
  if (node) {
    if (node.hidden) return null;
    node.hidden = true;
    return { did: "flagged", pane: full(node.id, m) };
  }
  const t = (doc?.spaces ?? []).flatMap((s) => s.tabs ?? []).find((x) => x.id === tab);
  if (!t?.root) return null;
  const block = { id: `p${hexId(32)}`, type: "block", hidden: true, content: { terminal } };
  // A tab's root is a container; a lone block (another client's shape) is wrapped in a row.
  if (!t.root.children) t.root = { id: `s${hexId(32)}`, type: "row", children: [t.root] };
  t.root.children.push(block);
  return { did: "added", pane: full(block.id, m) };
}

// Whether the document holds what the app shows now: the same tabs and
// panes. The app writes its own changes a moment after it makes them, and a
// write of ours that lands first makes it take our document and drop its
// change (a new tab gone: "Layout changed elsewhere"). So ours waits until
// the app's latest change is in the document. (The chat's machine's only:
// the app puts "<machine>/" in front of another machine's ids.)
export function inStep(doc, except, m) {
  except = except && bare(except, m);
  const docTabs = new Set(), docPanes = new Set();
  for (const s of doc?.spaces ?? []) for (const t of s.tabs ?? []) {
    docTabs.add(t.id);
    walk(t.root, (n) => { if (!n.children?.length && n.id !== except) docPanes.add(n.id); }); // the leaves: panes (`except`: the one we add)
  }
  const appTabs = spaces().flatMap((s) => s.tabs.map((t) => t.id)).filter((id) => onThisMachine(id, m)).map((id) => bare(id, m));
  const appPanes = panes().map((p) => p.pane).filter((id) => onThisMachine(id, m)).map((id) => bare(id, m));
  return appTabs.length === docTabs.size && appTabs.every((t) => docTabs.has(t))
    && appPanes.length === docPanes.size && appPanes.every((p) => docPanes.has(p));
}

// Hide the host: read, edit, write with the version read; a conflict reads
// again (the edit is idempotent). {did: "flagged"|"added"|"already"|"waiting", pane} or throws.
// "waiting": the app has a change it hasn't written yet (inStep); nothing written.
// `beforeWrite()`: awaited between the edit and the write, it gives the time the write
// should land (main.js: just before the app's next read of the document), or false: not
// now. The app must not have moved meanwhile.
export async function hideHost(m, tab, terminal, { tries = 4, force = false, beforeWrite = null } = {}) {
  for (let i = 0; ; i++) {
    const { value, version } = await getDoc(m);
    if (!value?.spaces) throw new Error("no layout document");
    if (!force && !inStep(value, null, m)) return { did: "waiting", pane: null, tab };
    const edit = hideIn(value, tab, terminal, m);
    if (!edit) {
      const where = locate(value, null, terminal, m).host;
      if (!where) throw new Error(`no tab ${tab} in the layout document`);
      return { did: "already", pane: where.pane, tab: where.tab };
    }
    let at = null;
    if (beforeWrite) {
      at = await beforeWrite();
      if (at === false && !force) return { did: "waiting", pane: null, tab };
      if (!force && !inStep(value, edit.did === "added" ? edit.pane : null, m)) return { did: "waiting", pane: null, tab };
    }
    try {
      await setDoc(m, value, version, typeof at === "number" ? at : null);
      return { ...edit, tab };
    } catch (e) {
      if (e?.kind !== "conflict" || i + 1 >= tries) throw e;
    }
  }
}
