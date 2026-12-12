// A finished block (code card, or markdown that's no longer the streaming
// tail) as a retained nested view (cx.new): it rebuilds
// only when its props change (set_props), not on every render of the chat,
// so a long answer streaming under a few big highlighted blocks stays cheap.
// Its clicks go back to the chat view that owns it (`owners`, by `owner` id).
//
// A code card's lines, and an open tool card's output (OutputView), scroll
// sideways by their scrollbar only and select with the mouse (selection.js).

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { alpha, codeLine, monoFont, plural, spansText } from "./util.js";
import { LINE_H, OUT_LINE_H, codeCard, markdown } from "./rich.js";
import { LineSelect } from "./selection.js";

export const owners = new Map(); // owner id → the chat view (main.js)

const PAD_X = 12, PAD_Y = 8;

export class CodeView extends View {
  init(props, cx) {
    this.p = props ?? {};
    if (this.p.markdown != null) return;
    this.select = new LineSelect(cx, (cx) => this.changed(cx));
    owners.get(this.p.owner)?.codeSel?.set(this.p.key, this.select); // the E2E's chat.codesel command
  }

  update(props) {
    this.p = props ?? {};
  }

  // A redraw, and the chat's debug dump (main.js) rewritten with it.
  changed(cx) {
    cx.notify();
    owners.get(this.p.owner)?.debug?.mark();
  }

  body(rendered, texts, t) {
    const owner = () => owners.get(this.p.owner);
    return this.select.element({ id: `code-${this.p.owner}-${this.p.key}`, rendered, texts, t, padX: PAD_X, padY: PAD_Y, lineH: LINE_H,
      onCopy: (text, cx) => owner()?.copySelection(text, cx), onClear: () => owner()?.focusInput() });
  }

  render() {
    const p = this.p;
    if (p.markdown != null) return markdown(p.id, p.markdown);
    const t = theme();
    const key = p.key;
    const owner = () => owners.get(p.owner);
    const c = {
      t, mono: monoFont(), line: alpha(t.border, 0.7), codeBg: t.background,
      expanded: new Set(p.full ? [`code:${key}`] : []),
      copied: () => Boolean(p.copied),
      copy: (id, text, cx) => owner()?.copy(id, text, cx),
      toggle: (id, cx) => owner()?.toggle(id, cx),
      codeBody: (rendered, texts) => this.body(rendered, texts, t),
    };
    return codeCard(key, p.lang, p.code ?? "", p.lines, false, c);
  }
}

// An open tool card's output (cards.js toolOutput: styled lines, an optional
// line-number gutter from `first`, the last `cap` lines) as a retained view, so
// its selection lives across the chat's renders. The gutter and the "… earlier
// lines" note stay out of the selection: only the output's own text copies.
// It holds the tool card's side padding (OUT_PAD_X) inside, as a code card does.
// Props: {owner, key ("out:<tool id>"), lines, first, cap, color (a theme key)}.
const OUT_PAD_X = 10;
export class OutputView extends View {
  init(props, cx) {
    this.p = props ?? {};
    this.select = new LineSelect(cx, (cx) => this.changed(cx));
    owners.get(this.p.owner)?.codeSel?.set(this.p.key, this.select); // the E2E's chat.codesel command
  }

  update(props) {
    this.p = props ?? {};
  }

  changed(cx) {
    cx.notify();
    owners.get(this.p.owner)?.debug?.mark();
  }

  render() {
    const p = this.p, t = theme();
    const owner = () => owners.get(p.owner);
    let lines = p.lines ?? [];
    if (lines.length > 1 && !lines[lines.length - 1]?.some?.((x) => x.text)) lines = lines.slice(0, -1);
    const n = lines.length;
    const from = Math.max(0, n - (p.cap ?? 400));
    const shown = lines.slice(from);
    const color = t[p.color] ?? t.muted;
    const out = this.select.element({ id: `out-${p.owner}-${p.key}`, rendered: shown.map((l) => codeLine(l, t, color)),
      texts: shown.map(spansText), t, padX: OUT_PAD_X, padY: 0, lineH: OUT_LINE_H,
      onCopy: (text, cx) => owner()?.copySelection(text, cx), onClear: () => owner()?.focusInput() });
    const gutter = p.first != null
      ? v_flex().flex_none().w(Math.max(2, String(p.first + n).length) * 7.6 + 14).pl(OUT_PAD_X).text_color(t.dim).opacity(0.7).items_end()
        .children(shown.map((_l, i) => div().child(String(p.first + from + i))))
      : null;
    return v_flex().w_full().font_family(monoFont()).text_size(12).line_height(`${OUT_LINE_H}px`)
      .when(from > 0, (e) => e.child(div().px(OUT_PAD_X).text_size(11).text_color(t.dim).child(`… ${plural(from, "earlier line")}`)))
      .child(h_flex().w_full().items_start().children(gutter ? [gutter] : []).child(div().flex_1().min_w(0).child(out)));
  }
}
