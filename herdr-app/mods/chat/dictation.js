// Voice dictation into the composer, by a program of the person's choosing
// (settings.json `"dictation": {"command": …}`, README "Dictation"). The chat
// knows nothing of speech models: it runs
//   <command> listen --state <file>   until told to stop; what was said on stdout
//   <command> stop                    tells it to stop
// and, while it listens, reads <file> for how it goes:
//   {"phase": "loading"|"listening"|"transcribing"|"correcting"|"done", "text": "the words so far", "level": 0..1, "secs"}
// The text lands at the end of the composer. A non-zero exit with nothing on
// stdout is an error (its last stderr line in the hint line); stderr with a
// text is a warning. One microphone: one dictation at a time, across chats (a
// chat that starts one stops another's, whose text still goes to its own chat).
// Runs on this computer (the microphone's), whatever machine the chat is on.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, home, readTextFile } from "herdr";
import { stateDir } from "./connection.js";
import { alpha, icon, spinner } from "./util.js";

let owner = null; // the Dictation that has the microphone

const LABELS = {
  loading: "Starting the microphone…",
  listening: "Listening",
  transcribing: "Transcribing…",
  correcting: "Tidying the text…",
  done: "Done",
};

const lastLine = (s) => String(s ?? "").trim().split("\n").pop()?.trim() ?? "";

export class Dictation {
  // `cfg()`: readConfig()'s result once read (update.js keeps it), `insert(text, cx)`, `flash(text, cx)`.
  constructor({ cfg, insert, flash, log }) {
    this.cfg = cfg;
    this.insert = insert;
    this.flash = flash;
    this.log = log ?? (() => {});
    this.phase = null; // null: off; else LABELS' keys
    this.text = "";
    this.level = 0;
    this.secs = 0;
    this.state = null; // this run's state file
    this.reading = false;
  }

  argv() {
    const a = this.cfg()?.dictation;
    if (!a?.length) return null;
    return a.map((x, i) => (i === 0 && x.startsWith("~/") ? `${home()}${x.slice(1)}` : x));
  }

  available() {
    return Boolean(this.argv());
  }

  // Not listening: start. Listening: stop, the text follows. Transcribing: wait.
  toggle(cx) {
    const argv = this.argv();
    if (!argv) return this.flash('No dictation program: set "dictation": {"command": …} in settings.json', cx);
    if (this.phase === "loading" || this.phase === "listening") return this.stop(cx);
    if (this.phase) return this.flash("Still transcribing…", cx);
    // Another chat's (maybe one closed while it listened): it stops, this one starts.
    if (owner && owner !== this && owner.phase) owner.stop(cx);
    this.start(argv, cx);
  }

  start(argv, cx) {
    owner = this;
    this.phase = "loading";
    this.text = "";
    this.level = 0;
    this.secs = 0;
    this.state = `${stateDir()}/dictation-${Date.now()}.json`;
    const [cmd, ...args] = argv;
    this.log(`dictation: ${argv.join(" ")} listen`);
    cx.spawn(async (cx) => {
      let r;
      try {
        r = await exec(cmd, [...args, "listen", "--state", this.state], { timeout: 15 * 60_000 });
      } catch (e) {
        r = { code: -1, stdout: "", stderr: String(e?.message ?? e) };
      }
      const text = String(r.stdout ?? "").trim();
      const why = lastLine(r.stderr);
      this.log(`dictation: exit ${r.code}, ${text.length} chars${why ? `, ${why}` : ""}`);
      this.phase = null;
      this.text = "";
      if (owner === this) owner = null;
      if (text) this.insert(text, cx);
      if (why && (r.code !== 0 || text)) this.flash(`Dictation: ${why}`, cx);
      else if (!text && r.code === 0) this.flash("Dictation: nothing heard", cx);
      cx.notify();
    });
    cx.notify();
  }

  stop(cx) {
    const argv = this.argv();
    this.phase = "transcribing";
    if (argv) {
      const [cmd, ...args] = argv;
      exec(cmd, [...args, "stop"], { timeout: 10_000 }).catch((e) => this.log(`dictation stop: ${e?.message ?? e}`));
    }
    cx.notify();
  }

  // The state file, while a run is on (main.js calls it on a timer).
  poll(cx) {
    if (!this.phase || this.reading || !this.state) return;
    this.reading = true;
    const path = this.state;
    cx.spawn(async (cx) => {
      try {
        const s = JSON.parse((await readTextFile(path)) || "null");
        // A stop already asked for stays "transcribing" until the program says what comes next.
        if (s && this.phase && this.state === path && !(this.phase === "transcribing" && s.phase === "listening")) {
          this.phase = LABELS[s.phase] ? s.phase : this.phase;
          this.text = typeof s.text === "string" ? s.text : this.text;
          this.level = Number(s.level) || 0;
          this.secs = Number(s.secs) || 0;
          cx.notify();
        }
      } catch {
        // not written yet
      } finally {
        this.reading = false;
      }
    });
  }

  // The composer's button, left of Send.
  button(t, keyText) {
    const on = this.phase === "loading" || this.phase === "listening";
    const busy = this.phase && !on;
    return h_flex().id("dictate").flex_none().w(30).h(30).rounded(10).items_center().justify_center().cursor_pointer()
      .bg(on ? alpha(t.error ?? t.blocked, 0.18) : alpha(t.raised, 0))
      .text_color(on ? t.error ?? t.blocked : t.dim)
      .hover((s) => s.bg(on ? alpha(t.error ?? t.blocked, 0.28) : t.hover).text_color(on ? t.error ?? t.blocked : t.foreground))
      .tooltip(on ? `Stop and insert the text${keyText ? ` (${keyText})` : ""}` : busy ? LABELS[this.phase] : `Dictate${keyText ? ` (${keyText})` : ""}`)
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggle(cx); })
      .child(busy ? spinner(14, t.dim) : icon(on ? "square" : "mic", on ? 11 : 15));
  }

  // Above the composer while a run is on: what it does, the time, the words so far.
  strip(t) {
    if (!this.phase) return null;
    const on = this.phase === "listening";
    const red = t.error ?? t.blocked;
    const secs = Math.floor(this.secs);
    const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    // The dot follows the voice: a quiet room leaves it small.
    const dot = on
      ? div().flex_none().w(8 + Math.round(this.level * 6)).h(8 + Math.round(this.level * 6)).rounded(8).bg(red)
      : spinner(12, t.dim);
    return h_flex().id("dictation-strip").w_full().px(12).py(7).gap(8).items_center().rounded(10)
      .bg(alpha(on ? red : t.raised, on ? 0.08 : 1)).border_1().border_color(on ? alpha(red, 0.3) : t.border)
      .child(h_flex().flex_none().w(14).h(14).items_center().justify_center().child(dot))
      .child(div().flex_none().text_size(12).text_color(on ? red : t.muted).child(on ? `${LABELS.listening} ${time}` : LABELS[this.phase]))
      .child(div().flex_1().min_w(0).text_size(12).truncate().text_color(t.dim).child(this.text ? `…${this.text.slice(-160)}` : ""));
  }
}
