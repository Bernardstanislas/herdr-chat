// Where a chat lives, for certain. `props()` names no pane and `panes()`
// lists mod panes without their props, so `focused()` was the only clue,
// and a chat that started while another tab had focus took that tab (two
// hosts in one tab, a Pi tab with Claude's icon). The core's layout
// document ("herdr-app", the one the app saves) has every mod pane with its
// props: the pane whose props name this chat is this chat's.

import { getDoc } from "./hostpane.js";
import { full } from "./machine.js";

// The app's layout document (machine `m`'s, machine.js), or null (no hc, no core).
export async function readDoc(m) {
  return (await getDoc(m)).value;
}

// Every mod pane of `mod`: [{pane, tab, space, props}], with the app's ids (a chat on another machine
// reads that machine's document: machine.js).
export function modPanes(doc, mod, m) {
  const out = [];
  const walk = (space, tab, n) => {
    const c = n?.content;
    if (c?.mod === mod) out.push({ pane: full(n.id, m), tab: full(tab, m), space: full(space, m), props: c.props ?? {} });
    for (const ch of n?.children ?? []) walk(space, tab, ch);
  };
  for (const s of doc?.spaces ?? []) for (const t of s.tabs ?? []) walk(s.id, t.id, t.root);
  return out;
}
