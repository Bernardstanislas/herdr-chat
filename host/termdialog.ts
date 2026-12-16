// A chat's open dialog on its terminal, for a parent that answers the Herdr way (`hc read`, `hc send`, `hc keys`):
// the dialog as numbered lines, and typed text read as its answer (chat.dialogAnswer's arguments).
import type { Dialog } from "./chat.ts";

export type DialogAnswer = { dialog: string; cancelled?: true; confirmed?: boolean; value?: string; choice?: string; answers?: Record<string, string | string[]> };

/** An open dialog on the terminal: which question (`questions`), the answers so far, and the arrow keys' choice. */
export type TermAsk = { dialog: Dialog; question: number; answers: Record<string, string | string[]>; selected: number };

export const openAsk = (dialog: Dialog): TermAsk => ({ dialog, question: 0, answers: {}, selected: firstSelected(dialog, 0) });

function firstSelected(d: Dialog, q: number): number {
  if (d.method !== "questions") return 0;
  return Math.max(0, d.questions[q]?.options.findIndex((o) => o.recommended) ?? 0);
}

/** The numbered choices, or [] for a free answer. */
export function choices(a: TermAsk): string[] {
  const d = a.dialog;
  switch (d.method) {
    case "confirm":
      return ["Yes", "No"];
    case "select":
      return d.options ?? [];
    case "permission":
      return d.choices.map((c) => c.label);
    case "questions":
      return d.questions[a.question]?.options.map((o) => o.label) ?? [];
    default:
      return [];
  }
}

/** What the terminal prints for the open dialog (or its next question). */
export function askLines(a: TermAsk): string {
  const d = a.dialog;
  const q = d.method === "questions" ? d.questions[a.question] : undefined;
  const of = d.method === "questions" && d.questions.length > 1 ? ` (${a.question + 1}/${d.questions.length})` : "";
  const head = [`? ${d.title}${of}`, ...(q ? [q.question] : [])];
  const message = "message" in d && d.message ? [d.message] : [];
  const list = choices(a);
  const free = d.method === "input" || d.method === "editor" || (q?.allowOther ?? false);
  const body = list.map((c, i) => `${i + 1}. ${c}`);
  const how = list.length
    ? [`(a number or a choice${q?.multiSelect ? ", several with commas" : ""}${free ? ", or type the answer" : ""}; Esc cancels)`]
    : ["(type the answer; Esc cancels)"];
  return [...head, ...message, ...body, ...how].join("\n");
}

/** The arrow keys' choice, as the terminal prints it on a move. */
export function selectedLine(a: TermAsk): string {
  return `> ${a.selected + 1}. ${choices(a)[a.selected]}`;
}

export function move(a: TermAsk, by: 1 | -1): TermAsk | null {
  const n = choices(a).length;
  if (!n) return null;
  return { ...a, selected: (a.selected + by + n) % n };
}

/**
 * Typed text (`null`: Enter alone, the arrow keys' choice) as the dialog's answer: the answer to send, the next
 * question with this one's answer kept, or why it isn't one. `sent` text (`hc send`, which a core note or a helper's
 * report also is) answers only by a choice: never an input, an editor or a question's free answer.
 */
export function readAnswer(a: TermAsk, text: string | null, sent = false): { answer: DialogAnswer } | { next: TermAsk } | { error: string } {
  const d = a.dialog;
  const list = choices(a);
  const t = text?.trim() ?? null;
  const pick = (): number | null => {
    if (t === null) return list.length ? a.selected : null;
    if (/^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= list.length) return Number(t) - 1;
    const i = list.findIndex((c) => c.toLowerCase() === t.toLowerCase());
    return i >= 0 ? i : null;
  };
  const notOne = { error: `Not one of the choices: answer 1–${list.length}${list.length ? ` or a choice's name` : ""}.` };
  switch (d.method) {
    case "confirm": {
      if (t && /^(y|yes)$/i.test(t)) return { answer: { dialog: d.id, confirmed: true } };
      if (t && /^(n|no)$/i.test(t)) return { answer: { dialog: d.id, confirmed: false } };
      const i = pick();
      return i === null ? { error: "Answer y or n (or 1 or 2)." } : { answer: { dialog: d.id, confirmed: i === 0 } };
    }
    case "select": {
      const i = pick();
      return i === null ? notOne : { answer: { dialog: d.id, value: list[i]! } };
    }
    case "permission": {
      const i = pick();
      return i === null ? notOne : { answer: { dialog: d.id, choice: d.choices[i]!.id } };
    }
    case "input":
    case "editor":
      return t === null || sent ? { error: "Type the answer." } : { answer: { dialog: d.id, value: text! } };
    case "questions": {
      const q = d.questions[a.question]!;
      let value: string | string[];
      if (q.multiSelect && t !== null && t.includes(",")) {
        const parts = t.split(",").map((s) => s.trim()).filter(Boolean);
        const picked = parts.map((p) => (/^\d+$/.test(p) ? list[Number(p) - 1] : list.find((c) => c === p)));
        if (picked.some((x) => x === undefined)) return notOne;
        value = picked as string[];
      } else {
        const i = pick();
        if (i !== null) value = q.multiSelect ? [list[i]!] : list[i]!;
        else if (q.allowOther && t && !sent) value = text!.trim();
        else return notOne;
      }
      const answers = { ...a.answers, [q.id]: value };
      if (a.question + 1 < d.questions.length) return { next: { dialog: d, question: a.question + 1, answers, selected: firstSelected(d, a.question + 1) } };
      return { answer: { dialog: d.id, answers } };
    }
  }
}
