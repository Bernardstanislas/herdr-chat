// A short title for the chat's tab, by a small model of the agent's own (opt-in: it costs a call to the
// agent's model). The person's settings.json `"titles": {"enabled": true, "model": …, "language": …}`
// (host/settings.ts) turns it on; the adapter answers with `oneShot` (host/providers/types.ts), and an agent
// without one has no generated title. Asked once per session, once the agent has answered (or the person has
// sent two messages), from the first asks and the start of the first reply. Kept in <stateDir>/titles.json
// by session, so a restart or a resume doesn't ask again (protocol.md v3.16).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite } from "./registry.ts";

/** At most this many characters: a Herdr tab shows about that much. */
export const TITLE_MAX = 32;
/** Sessions whose titles are kept (the newest). */
export const TITLES_KEPT = 400;
const ASKS = 3;
const ASK_CHARS = 500;
const REPLY_CHARS = 600;

/**
 * What the model is asked, in English whatever the title's language. `asks`: the person's first messages;
 * `reply`: the start of the agent's first answer ("" when there is none yet).
 */
export function titlePrompt(asks: string[], reply: string, language: string): string {
  return "You name a work conversation between a person and a coding agent, for the tab that shows it. "
    + `From the start of the conversation below, give a short title (2 to 5 words, at most ${TITLE_MAX} characters, in ${language}, `
    + "without quotes or final punctuation) that says what the work is about. Answer with the title only.\n\n"
    + "What the person asked:\n- " + asks.slice(0, ASKS).map((a) => a.slice(0, ASK_CHARS)).join("\n- ")
    + (reply ? "\n\nThe start of the agent's answer:\n" + reply.slice(0, REPLY_CHARS) : "");
}

/**
 * The model's answer as a title: its first line, without a "Title:" label, quotes, markdown emphasis or final
 * punctuation, cut at TITLE_MAX on a word boundary. Null when nothing is left.
 */
export function cleanTitle(answer: string): string | null {
  const line = answer.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const QUOTES = `"'\`“”‘’«»„*_`;
  let t = line.replace(/^title\s*:\s*/i, "").replace(/\s+/g, " ");
  for (let before = ""; before !== t;) {
    before = t;
    t = t.trim();
    while (t && QUOTES.includes(t[0]!)) t = t.slice(1);
    while (t && (QUOTES.includes(t.at(-1)!) || ".,;:!?…".includes(t.at(-1)!))) t = t.slice(0, -1);
  }
  if (!t) return null;
  if (t.length <= TITLE_MAX) return t;
  const cut = t.slice(0, TITLE_MAX + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : t.slice(0, TITLE_MAX)).replace(/[\s.,;:!?…\-–—]+$/, "") || null;
}

/** What a title is asked from: the person's first messages and the start of the agent's first answer. Null: not yet. */
export function titleSource(asks: string[], reply: string): { asks: string[]; reply: string } | null {
  const a = asks.map((x) => x.trim()).filter(Boolean);
  // The first message alone can be a bare path or an image: wait for the answer, or a second message.
  if (!a.length || (!reply.trim() && a.length < 2)) return null;
  return { asks: a.slice(0, ASKS), reply: reply.trim() };
}

/** <stateDir>/titles.json: {"<provider>:<session id>": title}, oldest first, the newest TITLES_KEPT. */
export class TitleCache {
  private path: string;
  constructor(stateDir: string) {
    this.path = join(stateDir, "titles.json");
  }

  private read(): Record<string, string> {
    try {
      const v = JSON.parse(readFileSync(this.path, "utf8"));
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  }

  get(key: string): string | null {
    const t = this.read()[key];
    return typeof t === "string" && t ? t : null;
  }

  /** Read again just before the write, so other chats' titles since are kept. */
  set(key: string, title: string): void {
    const all = this.read();
    delete all[key];
    all[key] = title;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - TITLES_KEPT))) delete all[k];
    atomicWrite(this.path, JSON.stringify(all, null, 1) + "\n");
  }
}
