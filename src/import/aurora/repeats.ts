import type { Entry } from "../../data/schema";
import type { Context } from "./registry";

/**
 * Text compared by its words: spacing, case, quotes and punctuation do not count, so a colon
 * where another printing has a full stop does not make a second spell.
 */
const plain = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The texts of each entry, by entry id. */
function textsByEntry(strings: Record<string, string>): Map<string, [string, string][]> {
  const found = new Map<string, [string, string][]>();
  for (const [key, value] of Object.entries(strings)) {
    const dot = key.indexOf(".");
    if (dot < 0) continue;
    const id = key.slice(0, dot);
    const list = found.get(id) ?? [];
    list.push([key.slice(dot + 1), value]);
    found.set(id, list);
  }
  return found;
}

/** What a spell rolls, read from its text (`spellText.ts`). */
const ROLLS = ["attackType", "damage", "dc", "healAtSlotLevel"];
const rollsOf = (data: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(data).filter(([key]) => ROLLS.includes(key)));

/**
 * What makes two entries the same: kind, name, text, effects and data. The raw `requirements` and `requires`
 * text is left out: a feat that can be taken again is written as copies, each asking for the
 * one before it, and those are one feat.
 */
function signature(entry: Entry, texts: [string, string][] | undefined): string {
  const body = (texts ?? [])
    // What the book says an entry asks for is left out with the requirement itself.
    .filter(([field]) => field !== "prerequisite")
    .map(([field, value]) => [field, plain(value)] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  // The classes that have a spell grow with each book that adds some (the artificer came later):
  // the same spell with another list of classes is the same spell, with all the classes.
  const {
    requirements: _raw,
    requires: _words,
    classes: _classes,
    // A feat that can be taken again is written as copies, and Aurora tags only the first with its category.
    category: _category,
    builtIn: _builtIn,
    ...data
  } = entry.data as Record<string, unknown>;
  if (entry.kind !== "spell") Object.assign(data, { classes: _classes });
  // The rolls come from the text, and a printing that lacks a full stop can have fewer of them read.
  else for (const key of ROLLS) delete data[key];
  if (entry.kind !== "feat") Object.assign(data, { category: _category, builtIn: _builtIn });
  return JSON.stringify([entry.kind, entry.parent ?? null, entry.effects, data, body]);
}

/** Replaces ids in anything made of objects, arrays and strings; arrays lose repeated ids. */
function remap(value: unknown, replace: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return replace.get(value) ?? value;
  if (Array.isArray(value)) {
    const mapped = value.map((v) => remap(v, replace));
    const strings = mapped.filter((v): v is string => typeof v === "string");
    if (strings.length === mapped.length) return [...new Set(mapped)];
    return mapped;
  }
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v, replace)]));
  return value;
}

/** Takes the entries out and points whatever referred to them at the ones that replace them. */
function drop(ctx: Context, replace: ReadonlyMap<string, string>): void {
  const result = ctx.result;
  result.entries = result.entries
    .filter((entry) => !replace.has(entry.id))
    .map((entry) => remap(entry, replace) as Entry);
  for (const key of Object.keys(result.strings)) {
    if (replace.has(key.slice(0, key.indexOf(".")))) delete result.strings[key];
  }
  for (const source of [...ctx.needed]) {
    if (source.id && replace.has(source.id)) ctx.needed.delete(source);
  }
  // What was made from a dropped element is now the entry that took its place.
  for (const [aid, id] of Object.entries(result.aids)) {
    const kept = replace.get(id);
    if (kept) result.aids[aid] = kept;
  }
}

/** The kinds people pick from a list: a re-edited feature or trait is not a second choice. */
const LISTED = new Set([
  "spell",
  "feat",
  "item",
  "species",
  "subspecies",
  "background",
  "class",
  "subclass",
  "language",
  "deity",
  "monster",
]);

export const is2024 = (source: { source: string; aid: string }) =>
  /\(202[45]\)/.test(source.source) || /^ID_[A-Z]+_[A-Z0-9]*2[45]_/.test(source.aid);

/**
 * The books of 2024 repeat much of the 2014 ones with new words (the Sage of 2024 gives Magic
 * Initiate and the ability increases). When something has both versions, each keeps the edition
 * it is written for in `data.ruleset` (`srd51` or `srd52`), so a character is offered the one of
 * its own rules (`offeredIn`). Things that exist in one edition only are left for both, as before.
 * Run after `mergeRepeats`: two versions that say the same are one entry for everyone. Returns
 * how many 2024 entries were marked.
 */
export function markEditions(ctx: Context): number {
  // The editions of the elements each entry stands for: one that merged a 2014 and a 2024 printing of the same
  // words is for both, whichever of the two the files listed first.
  const editions = new Map<string, Set<boolean>>();
  for (const [aid, id] of Object.entries(ctx.result.aids)) {
    const source = ctx.byAid.get(aid);
    if (!source) continue;
    const set = editions.get(id) ?? new Set<boolean>();
    set.add(is2024(source));
    editions.set(id, set);
  }
  const groups = new Map<string, { old: Entry[]; fresh: Entry[] }>();
  for (const entry of ctx.result.entries) {
    const of = editions.get(entry.id);
    if (!LISTED.has(entry.kind) || of?.size !== 1) continue;
    const key = `${entry.kind}|${plain(ctx.result.strings[`${entry.id}.name`] ?? "")}`;
    const group = groups.get(key) ?? { old: [], fresh: [] };
    group[of.has(true) ? "fresh" : "old"].push(entry);
    groups.set(key, group);
  }
  let marked = 0;
  for (const { old, fresh } of groups.values()) {
    if (old.length === 0 || fresh.length === 0) continue;
    for (const entry of old) entry.data = { ...entry.data, ruleset: "srd51" };
    for (const entry of fresh) entry.data = { ...entry.data, ruleset: "srd52" };
    marked += fresh.length;
  }
  return marked;
}

/**
 * The same element often comes from several books (a spell reprinted, a feat in two editions
 * with the same words). Entries with one name that say exactly the same, in text and in effects,
 * become one, and whatever pointed at the others points at the one that stays. An entry that
 * differs in any word stays, so the people who want that version can pick it. Entries that
 * only differed by pointing at repeats are the same after one pass, so it goes on until nothing
 * more merges. Returns how many entries were merged away.
 */
export function mergeRepeats(ctx: Context): number {
  const result = ctx.result;
  let merged = 0;
  for (let round = 0; round < 8; round++) {
    const texts = textsByEntry(result.strings);
    const first = new Map<string, string>();
    const replace = new Map<string, string>();
    for (const entry of result.entries) {
      const name = plain(result.strings[`${entry.id}.name`] ?? "");
      if (!name) continue;
      const key = `${name}|${signature(entry, texts.get(entry.id))}`;
      const kept = first.get(key);
      if (kept) replace.set(entry.id, kept);
      else first.set(key, entry.id);
    }
    if (replace.size === 0) break;

    // A spell kept takes the classes of the copies that go; a feat, the category of the copy that has one.
    const byId = new Map(result.entries.map((e) => [e.id, e]));
    for (const [gone, kept] of replace) {
      const to = byId.get(kept);
      const from = byId.get(gone);
      if (to?.kind === "feat" && from?.kind === "feat") {
        if (to.data.category === undefined && from.data.category !== undefined)
          to.data = { ...to.data, category: from.data.category };
        if (to.data.builtIn === undefined && from.data.builtIn !== undefined)
          to.data = { ...to.data, builtIn: from.data.builtIn };
      }
      if (to?.kind !== "spell" || from?.kind !== "spell") continue;
      const classes = new Set([
        ...((to.data.classes as string[] | undefined) ?? []),
        ...((from.data.classes as string[] | undefined) ?? []),
      ]);
      const own = rollsOf(to.data);
      const other = rollsOf(from.data);
      const more = Object.keys(other).length > Object.keys(own).length;
      to.data = { ...to.data, ...(more && other), classes: [...classes] };
    }
    drop(ctx, replace);
    merged += replace.size;
  }
  return merged;
}
