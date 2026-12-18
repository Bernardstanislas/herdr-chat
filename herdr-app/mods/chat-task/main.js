// chat-task: one task a chat's agent runs in the background (protocol.md v3.13), live, in a pane beside the
// chat. The chat's "N in background" chip opens one per task, stacked in a column at its right (main.js
// openBackground). props: {chat, task, kind: "shell" | "agent", title, file, machine}.
// - A shell task reads like a terminal: its output file, tailed.
// - A sub-agent reads like a chat: its transcript (Claude Code's JSONL), with its prompt, its words, its tool
//   calls and their results.
// `file` is read on `machine` when the chat runs there (exec's `on`), every READ_MS; only its new bytes when it
// grew. Running or finished: the chat says, in shared `herdr-chat.background.<chat>` (the ids it still lists).

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { exec, props, run, settings, shared, theme } from "herdr";

const MOD = "chat-task";
const READ_MS = 1200;
const TAIL = { shell: 64_000, agent: 600_000 }; // bytes read from the end of the file
const LINES = 500; // terminal lines kept on screen
const ITEMS = 200; // transcript entries kept on screen

const icon = (name, size, color) => svg(`mods/${MOD}/icons/${name}.svg`).size(size).flex_none().text_color(color);
const spinner = (size, color) => svg(`mods/${MOD}/icons/spinner.svg`).size(size).flex_none().spin(900).text_color(color);
const mono = () => { const s = settings() ?? {}; return s.font_family ?? s.font ?? "JetBrains Mono"; };
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\r(?!\n)/g;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// The shared keys the chat writes (chat/main.js openBackground, backgroundTick).
const runningKey = (chat) => `herdr-chat.background.${chat}`;
const paneKey = (task) => `herdr-chat.background-pane.${task}`;

function colors() {
  const t = theme();
  return { bg: t.background, deep: t.canvas ?? t.background, line: t.border, fg: t.foreground, sub: t.muted, dim: t.dim,
    accent: t.accent, red: t.ansi1, green: t.ansi2, raised: t.raised ?? t.hover };
}

// The file to read. Without one from the host (an older CLI's result that didn't name it): where Claude Code
// writes a task's output, or a sub-agent's transcript, found by the task's id.
function findScript(p, kind) {
  const id = /^[\w-]+$/.test(String(p.task ?? "")) ? p.task : "-";
  if (p.file) return `f=${q(p.file)}`;
  return kind === "shell"
    ? `f=$(ls "\${TMPDIR:-/tmp}"/claude-*/*/*/tasks/${id}.output /tmp/claude-*/*/*/tasks/${id}.output 2>/dev/null | head -1)`
    : `f=$(ls "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects/*/*/subagents/agent-${id}.jsonl 2>/dev/null | head -1)`;
}

export default class ChatTask extends View {
  init(_p, cx) {
    const p = props() ?? {};
    this.p = p;
    this.kind = p.kind === "agent" ? "agent" : "shell";
    this.size = -1; // the file's size at the last read
    this.text = "";
    this.items = [];
    this.error = null;
    this.scroll = ScrollHandle.new();
    this.stick = 3; // frames left to scroll to the end (after new output, once the layout settles)
    this.busy = false;
    this.read(cx);
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    cx.timer.every(100, (cx) => { if (this.stick > 0) cx.notify(); });
  }

  close() {
    this.scroll?.release();
  }

  // Still running? The chat says; a chat that publishes nothing (closed, older) leaves it "running".
  running() {
    const ids = shared(runningKey(this.p.chat));
    return Array.isArray(ids) ? ids.includes(this.p.task) : true;
  }

  // The file's size, then (when it changed) its last TAIL bytes: one exec per read.
  read(cx) {
    if (this.busy) return;
    this.busy = true;
    const script = `${findScript(this.p, this.kind)}; [ -f "$f" ] || { echo NOFILE; exit 0; }; s=$(wc -c < "$f" | tr -d ' '); echo "$s"; [ "$s" = ${q(this.size)} ] && exit 0; tail -c ${TAIL[this.kind]} "$f"`;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", script], { ...(this.p.machine ? { on: this.p.machine } : {}), timeout: 20000 });
        const out = r.stdout ?? "";
        const nl = out.indexOf("\n");
        const head = (nl < 0 ? out : out.slice(0, nl)).trim();
        if (r.code !== 0) this.error = (r.stderr || `exit ${r.code}`).trim().split("\n")[0];
        else if (head === "NOFILE") this.error = this.kind === "shell" ? "No output yet." : "No transcript yet.";
        else {
          this.error = null;
          const size = Number(head);
          if (size !== this.size && nl >= 0) {
            const body = out.slice(nl + 1);
            const whole = size > TAIL[this.kind] ? body.slice(body.indexOf("\n") + 1) : body; // a cut first line goes
            if (this.kind === "shell") this.text = whole.replace(ANSI, "");
            else this.items = parseTranscript(whole);
            const atEnd = this.scroll.offset().y + this.scroll.viewport_size().height >= this.scroll.content_size().height - 24;
            if (this.size < 0 || atEnd) this.stick = 3; // follow the output, unless the person scrolled up
            this.size = size;
          }
        }
      } catch (e) {
        this.error = String(e?.message ?? e).split("\n")[0];
      } finally {
        this.busy = false;
      }
      cx.notify();
    });
  }

  render(cx) {
    const c = colors();
    const live = this.running();
    const children = this.kind === "shell" ? this.terminalLines(c) : this.chatItems(c);
    if (this.stick > 0) { this.stick--; this.scroll.scroll_to_item(Math.max(0, children.length - 1)); }
    const pane = shared(paneKey(this.p.task));
    return v_flex().id("chat-task").size_full().min_h(0).bg(this.kind === "shell" ? c.deep : c.bg).text_color(c.fg)
      .child(h_flex().flex_none().h(32).px(10).gap(8).items_center().border_b(1).border_color(c.line).bg(c.bg)
        .child(icon(this.kind === "shell" ? "terminal" : "bot", 13, c.sub))
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().child(String(this.p.title || this.p.task || "Background task")))
        .child(live ? spinner(11, c.accent) : icon("check", 12, c.green))
        .child(div().flex_none().text_size(11).text_color(c.dim).child(live ? "running" : "finished"))
        .when(Boolean(pane), (e) => e.child(h_flex().id("task-close").flex_none().size(20).items_center().justify_center().rounded(5)
          .cursor_pointer().hover((s) => s.bg(c.raised)).tooltip("Close")
          .on_click(() => run("pane.close", { pane }))
          .child(icon("x", 12, c.sub)))))
      .child(v_flex().id("task-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .px(this.kind === "shell" ? 10 : 14).py(8).gap(this.kind === "shell" ? 0 : 8)
        .children(children)
        .when(Boolean(this.error) && !children.length, (e) => e.child(div().text_size(11.5).text_color(c.dim).child(this.error))));
  }

  terminalLines(c) {
    const lines = this.text.replace(/\n$/, "").split("\n").slice(-LINES);
    if (lines.length === 1 && !lines[0]) return [];
    return lines.map((l) => div().w_full().text_size(11.5).line_height("16px").font_family(mono()).text_color(c.fg).child(l || " "));
  }

  chatItems(c) {
    return this.items.slice(-ITEMS).map((it) => {
      if (it.kind === "prompt") return v_flex().w_full().px(10).py(6).rounded(8).bg(c.raised)
        .child(div().text_size(10.5).text_color(c.dim).child("Prompt"))
        .child(div().text_size(12).line_height("17px").text_color(c.sub).child(clip(it.text, 600)));
      if (it.kind === "text") return div().w_full().text_size(12.5).line_height("18px").text_color(c.fg).child(it.text);
      return v_flex().w_full().gap(2)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_none().text_size(11).font_semibold().text_color(c.accent).child(it.name))
          .child(div().flex_1().min_w(0).truncate().text_size(11).font_family(mono()).text_color(c.sub).child(it.arg)))
        .when(it.result != null, (e) => e.child(div().w_full().pl(8).border_l(2).border_color(it.error ? c.red : c.line)
          .text_size(10.5).line_height("14px").font_family(mono()).text_color(it.error ? c.red : c.dim)
          .child(clip(it.result, 700, 8))));
    });
  }
}

function clip(s, chars, lines = 0) {
  let t = String(s ?? "").replace(ANSI, "");
  if (lines) {
    const ls = t.split("\n");
    if (ls.length > lines) t = ls.slice(0, lines).join("\n") + `\n… ${ls.length - lines} more lines`;
  }
  return t.length > chars ? t.slice(0, chars) + "…" : t;
}

// A sub-agent's transcript (Claude Code's JSONL) as a chat: its prompt, its words, its tool calls with their results.
function parseTranscript(body) {
  const out = [];
  const tools = new Map();
  let prompted = false;
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    const content = d.message?.content;
    if (d.type === "user") {
      if (typeof content === "string") {
        if (!prompted) { out.push({ kind: "prompt", text: content }); prompted = true; }
        continue;
      }
      for (const b of content ?? []) {
        if (b.type === "text" && !prompted) { out.push({ kind: "prompt", text: b.text }); prompted = true; }
        if (b.type === "tool_result") {
          const t = tools.get(b.tool_use_id);
          const r = typeof b.content === "string" ? b.content : (b.content ?? []).map((x) => x.text ?? "").join("\n");
          if (t) { t.result = r; t.error = Boolean(b.is_error); }
        }
      }
    } else if (d.type === "assistant") {
      for (const b of content ?? []) {
        if (b.type === "text" && b.text.trim()) out.push({ kind: "text", text: b.text.trim() });
        if (b.type === "tool_use") {
          const i = b.input ?? {};
          const arg = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.url ?? i.query ?? i.description ?? i.prompt ?? JSON.stringify(i);
          const t = { kind: "tool", name: b.name, arg: String(arg).split("\n")[0].slice(0, 300), result: null, error: false };
          tools.set(b.id, t);
          out.push(t);
        }
      }
    }
  }
  return out;
}
