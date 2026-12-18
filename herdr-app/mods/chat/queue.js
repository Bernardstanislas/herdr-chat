// The two lanes just above the composer (protocol v3.2), each first in, first out and each a card: steering
// (blue, the agent's next turn), then the follow-ups (yellow, after this run). A row the host can take back
// (queue.*Removable) opens in the composer on a click and has its buttons: Steer or Later (to the other lane),
// the pencil (edit in the composer) and ×. A report's row says who sent it.
// Follow-ups reorder by their grip (v3.15): the rows follow the pointer, the release sends the new order
// (main.js queueRow, `queue:reorder:<id>:<index>`).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { alpha, icon, uiScale } from "./util.js";

const HEAD = 40; // a lane's title row, as tall as a row
const ROW = 40; // one queued message

// Queued steers and follow-ups: [label, text]. A subagent's report (an
// `hc send`, queue.steeringFrom / followUpFrom, set by the host) says so:
// "Report from t7 review".
export function queueLabels(s) {
  const label = (k, x, from) => (from ? [`Report from ${from}`, x.trim()] : [k, x]);
  return [...s.queue.steering.map((x, i) => label("Steer", x, s.queue.steeringFrom?.[i])),
    ...s.queue.followUp.map((x, i) => label("Follow-up", x, s.queue.followUpFrom?.[i]))];
}

export function queueChips(v, s, t) {
  const q = s.queue ?? {};
  const lane = (kind, texts, ids, removable, from, color, iconName, title) => {
    if (!texts?.length) return null;
    const n = texts.length;
    const listed = texts.map((x, i) => {
      const id = ids?.[i] ?? null;
      return { i, id, can: Boolean(id && removable?.[i]), who: from?.[i] ?? null, text: x.trim() };
    });
    // Only the follow-ups reorder (the host holds them), two or more, each one the host can take back, and only
    // with a host that has queue_reorder (an older one answered "Unknown op": main.js queueRow).
    const sortable = kind === "followUp" && n > 1 && listed.every((r) => r.can) && v.canReorder();
    const key = listed.map((r) => r.id).join();
    if (kind === "followUp" && v.queueDrag && (!sortable || v.queueDrag.key !== key)) v.queueDrag = null; // the lane changed under it
    const drag = kind === "followUp" ? v.queueDrag : null;
    const rows = [...listed];
    if (drag && drag.to !== drag.from) rows.splice(drag.to, 0, ...rows.splice(drag.from, 1));

    const iconBtn = (r, name, tip, what) => div().id(`queued-${what}-${kind}-${r.id}`).flex_none().w(26).h(26).rounded(7)
      .flex().items_center().justify_center().cursor_pointer().text_color(t.dim)
      .hover((st) => st.text_color(t.foreground).bg(alpha(t.foreground, 0.08))).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); v.control(`queue:${what}:${r.id}`, cx); })
      .child(icon(name, 13));
    // To the other lane: "Steer" on a follow-up (blue), "Later" on a steer (yellow).
    const moveBtn = (r) => {
      const [name, label, tip, c] = kind === "steer"
        ? ["clock", "Later", "Move to the follow-ups (after this run)", t.ansi3]
        : ["corner-up-right", "Steer", "Steer with it now (an agent that can stops its current step)", t.ansi4];
      return h_flex().id(`queued-move-${kind}-${r.id}`).flex_none().h(26).px(9).gap(5).rounded(7)
        .items_center().cursor_pointer().text_size(12).font_medium().text_color(c).bg(alpha(c, 0.12))
        .hover((st) => st.bg(alpha(c, 0.22))).tooltip(tip)
        .on_click((_e, cx) => { cx.stop_propagation(); v.control(`queue:move:${r.id}`, cx); })
        .child(icon(name, 12)).child(label);
    };
    const grip = (r, dragged) => div().id(`queued-grip-${r.id}`).flex_none().w(18).h(26).rounded(5).flex().items_center().justify_center()
      .text_color(dragged ? t.foreground : t.dim).tooltip("Drag to reorder")
      .when(!drag, (g) => g.cursor_grab().hover((st) => st.text_color(t.foreground).bg(alpha(t.foreground, 0.08))))
      .when(Boolean(drag), (g) => g.cursor_grabbing())
      .on_mouse_down("left", (_e, cx) => { v.queueDrag = { key, id: r.id, from: r.i, to: r.i }; cx.stop_propagation(); cx.notify(); })
      .on_click((_e, cx) => cx.stop_propagation())
      .child(icon("grip-vertical", 13));

    const rowEls = rows.map((r) => {
      const dragged = Boolean(drag && r.i === drag.from);
      // Steer only for an agent that takes steers.
      const movable = r.can && (kind === "steer" || s.capabilities?.steer !== false);
      return h_flex().id(`queued-${kind}-${r.id ?? r.i}`).h(ROW).flex_none().pl(sortable ? 6 : 14).pr(8).gap(8).items_center().text_size(13)
        .border_t_1().border_color(alpha(t.foreground, 0.06)) // under the title row too
        .when(dragged, (e) => e.bg(alpha(color, 0.1)))
        // The release of a drag isn't a click on the row it ends over.
        .when(r.can && !drag, (e) => e.cursor_pointer().hover((st) => st.bg(alpha(t.foreground, 0.04))).tooltip("Click to edit it in the composer")
          .on_click((_e, cx) => { if (Date.now() - (v.queueDropped ?? 0) > 300) v.control(`queue:edit:${r.id}`, cx); }))
        .when(sortable, (e) => e.child(grip(r, dragged)))
        .when(Boolean(r.who), (e) => e.child(div().flex_none().text_color(t.dim).child(`Report from ${r.who}`)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.text))
        .when(r.can, (e) => e.child(h_flex().flex_none().gap(2).items_center()
          .when(movable, (b) => b.child(moveBtn(r)).child(div().w(4)))
          .child(iconBtn(r, "pencil", "Edit in the composer", "edit"))
          .child(iconBtn(r, "x", "Remove from the queue", "remove"))));
    });

    return v_flex().id(`queue-${kind}`).w_full().rounded(12).border_1().border_color(alpha(t.foreground, 0.09)).bg(t.surface).overflow_hidden()
      // While a grip is held: every move in the window, against this card (window pt, so divided by the UI
      // zoom), picks the row it is over; the release anywhere drops it there.
      .when(Boolean(drag), (e) => e
        .on_window_mouse_move((ev, cx) => {
          const d = v.queueDrag;
          if (!d || !ev.local_position) return;
          const to = Math.max(0, Math.min(n - 1, Math.floor((ev.local_position.y / uiScale() - HEAD) / ROW)));
          if (to !== d.to) { d.to = to; cx.notify(); }
        })
        .on_window_mouse_up("left", (_e, cx) => {
          const d = v.queueDrag;
          v.queueDrag = null;
          if (d && d.to !== d.from) {
            v.queueDropped = Date.now();
            v.control(`queue:reorder:${d.id}:${d.to}`, cx);
          }
          cx.notify();
        }))
      .child(h_flex().h(HEAD).flex_none().px(14).gap(8).items_center().text_size(12).text_color(t.muted)
        .child(div().text_color(color).child(icon(iconName, 13)))
        .child(div().font_medium().child(title))
        .when(n > 1, (e) => e.child(div().px(6).rounded(6).text_size(11).text_color(t.dim).bg(alpha(t.foreground, 0.06)).child(String(n)))))
      .children(rowEls);
  };
  const steer = lane("steer", q.steering, q.steeringIds, q.steeringRemovable, q.steeringFrom, t.ansi4, "corner-up-right", "Steer: next turn");
  const follow = lane("followUp", q.followUp, q.followUpIds, q.followUpRemovable, q.followUpFrom, t.ansi3, "clock", "Follow-up: after this run");
  if (!follow) v.queueDrag = null;
  if (!steer && !follow) return null;
  return v_flex().w_full().gap(8).children([steer, follow].filter(Boolean));
}
