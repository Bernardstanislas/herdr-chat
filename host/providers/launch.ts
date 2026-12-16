// An agent's TUI command line, read for a chat: what each option becomes (a chat argument, the
// first message, or a reason the launch stays a terminal). Each agent gives a table
// (host/providers/<agent>/launch.ts); one reader walks it.

/** A TUI launch, read: a chat's arguments, its first message and the `@file`s to read into it; or why not. */
export type Launch =
  | { chat: true; args: string[]; task: string | null; files: string[] }
  | { chat: false; why: string };

/**
 * What one option does: kept as a chat argument with `take` values ("many": up to the next option), or refused.
 * `to` turns the option and its value into the chat's arguments (a refusal: the value has no chat form).
 */
export type Rule = { take: 0 | 1 | "many"; to?: (value: string) => string[] | { refuse: string } } | { refuse: string };

export type LaunchTable = {
  /** Options by every name they have (`-m`, `--model`). */
  options: Record<string, Rule>;
  /** Options by prefix (`--no-`), after `options`. */
  prefixes?: [string, Rule][];
  /** A first word that is a subcommand (`pi install`), not a task. */
  subcommands: string[];
  /** `@path` words are files to read into the task (Pi). */
  atFiles?: boolean;
  /** For an option the table lacks. */
  unknown?: (option: string) => string;
};

const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i;

export const KEEP: Rule = { take: 0 };
export const KEEP1: Rule = { take: 1 };
export const KEEP_MANY: Rule = { take: "many" };
export const refuse = (why: string): Rule => ({ refuse: why });

/** Names for one rule: `names("-m", "--model")`. */
export function rules(entries: [string[], Rule][]): Record<string, Rule> {
  const out: Record<string, Rule> = {};
  for (const [names, rule] of entries) for (const n of names) out[n] = rule;
  return out;
}

export function readLaunch(table: LaunchTable, argv: string[]): Launch {
  const args: string[] = [];
  const words: string[] = [];
  const files: string[] = [];
  let image: string | null = null;
  const word = (w: string) => {
    if (!table.atFiles || !w.startsWith("@") || w.length < 2) return void words.push(w);
    if (IMAGE.test(w)) image ??= w;
    files.push(w.slice(1));
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      for (const w of argv.slice(i + 1)) word(w);
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      if (!words.length && !files.length && table.subcommands.includes(a)) return { chat: false, why: `${a} is a subcommand, not a session` };
      word(a);
      continue;
    }
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const name = eq > 0 ? a.slice(0, eq) : a;
    const rule = table.options[name] ?? table.prefixes?.find(([p]) => name.startsWith(p))?.[1];
    if (!rule) return { chat: false, why: table.unknown?.(name) ?? `unknown option ${name}` };
    if ("refuse" in rule) return { chat: false, why: rule.refuse };
    if (rule.to) {
      const value = eq > 0 ? a.slice(eq + 1) : rule.take === 1 ? argv[++i] : "";
      if (value === undefined) return { chat: false, why: `${name} needs a value` };
      const to = rule.to(value);
      if (!Array.isArray(to)) return { chat: false, why: to.refuse };
      args.push(...to);
      continue;
    }
    args.push(a);
    if (eq > 0 || rule.take === 0) continue;
    if (rule.take === 1) {
      if (i + 1 >= argv.length) return { chat: false, why: `${name} needs a value` };
      args.push(argv[++i]!);
      continue;
    }
    while (i + 1 < argv.length && !argv[i + 1]!.startsWith("-")) args.push(argv[++i]!);
  }
  if (image) return { chat: false, why: `${image} is an image: images aren't sent to a chat's first message yet` };
  return { chat: true, args, task: words.length ? words.join(" ") : null, files };
}
