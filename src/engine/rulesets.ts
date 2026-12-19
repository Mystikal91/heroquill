/**
 * The edition of an entry is decided in two ways, by the helpers below (an id compared with one SRD's prefix, such
 * as `srd52:`, is a check of one known entry, not of an edition):
 * - an entry of an SRD pack carries it in the id prefix (`srd51:`, `srd52:`), and no SRD entry sets `data.ruleset`;
 * - an entry of a pack the person added (Aurora, homebrew) belongs to both editions, unless a book of the other
 *   edition writes it again under the same name (Aurora's Sage of 2014 and of 2024): then `data.ruleset` names it.
 */
type EntryLike = { id: string; data: Record<string, unknown> };

/** The SRD edition of an id (`srd51`, `srd52`), or undefined for an entry of any other pack. */
export const srdEditionOf = (id: string): string | undefined => /^(srd\d+):/.exec(id)?.[1];

/** Whether an id is an entry of an SRD pack. */
export const isSrdId = (id: string): boolean => srdEditionOf(id) !== undefined;

/**
 * The edition an entry is written for (see above): the SRD prefix, else the string `data.ruleset` holds, else undefined
 * when it serves both. A `data.ruleset` that names no edition is returned as it is and matches no character.
 */
export const editionOf = (entry: EntryLike): string | undefined =>
  srdEditionOf(entry.id) ??
  (typeof entry.data.ruleset === "string" ? entry.data.ruleset : undefined);

/**
 * Whether a book wrote an entry for the other edition (`data.ruleset`). Unlike `offeredIn`, a 2014 SRD entry is not
 * "of the other edition" for a 2024 character here: a list that names it (a subclass's spells) gives its 2024 twin.
 */
export const writtenForOther = (entry: EntryLike | undefined, ruleset: string): boolean =>
  typeof entry?.data.ruleset === "string" && entry.data.ruleset !== ruleset;

/**
 * Which rules an entry belongs to, by its id alone. A character sees its own edition's SRD plus the packs
 * the person added, never the other SRD.
 */
export const inRuleset = (entryId: string, ruleset: string): boolean =>
  (srdEditionOf(entryId) ?? ruleset) === ruleset;

/** Whether an entry is offered to a character of an edition: the entries written for it and those that serve both. */
export const offeredIn = (entry: EntryLike, ruleset: string): boolean =>
  (editionOf(entry) ?? ruleset) === ruleset;

/** The flag that the backgrounds of the 2024 books set: they give the ability increases, so the species gives none. */
const BACKGROUND_ASI_FLAG = "ID_INTERNAL_GRANTS_BACKGROUND_ASI";

/**
 * Whether a background is written for the 2024 rules, where the background gives the ability score increases
 * (an element of Aurora that sets the flag for it). A 2014 character cannot use one: the flag takes the increases
 * of its species away and the background's own are not given, so the scores are lost.
 */
export function isBackgroundOf2024(entry: {
  kind: string;
  effects: readonly { type: string; id?: string; effects?: unknown }[];
}): boolean {
  if (entry.kind !== "background") return false;
  const holds = (effects: readonly { type: string; id?: string; effects?: unknown }[]): boolean =>
    effects.some(
      (e) =>
        (e.type === "flag" && e.id === BACKGROUND_ASI_FLAG) ||
        (e.type === "when" && Array.isArray(e.effects) && holds(e.effects)),
    );
  return holds(entry.effects);
}

/**
 * The spell a 2024 character gets where a book wrote a 2014 one: `srd51:spell/fireball` becomes
 * `srd52:spell/fireball` when the 2024 SRD has a spell with that name (all but Branding Smite and Feeblemind do).
 * Anything else is left as it is.
 */
export function spellFor2024(id: string, index: { has(id: string): boolean }): string {
  const match = /^srd51:spell\/(.+)$/.exec(id);
  const twin = match ? `srd52:spell/${match[1]}` : undefined;
  return twin && index.has(twin) ? twin : id;
}

/** `value` with every id of the other SRD inside it turned into the same entry of this edition, when it has one. */
export function inEdition<T>(value: T, ruleset: string, index: { has(id: string): boolean }): T {
  if (typeof value === "string") {
    const edition = srdEditionOf(value);
    if (!edition || edition === ruleset) return value;
    const twin = `${ruleset}${value.slice(edition.length)}`;
    return (index.has(twin) ? twin : value) as T;
  }
  if (Array.isArray(value)) return value.map((x) => inEdition(x, ruleset, index)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, x]) => [k, inEdition(x, ruleset, index)]),
    ) as T;
  return value;
}

/** `value` with every 2014 spell id inside it (an effect, a list of ids) turned into the 2024 spell. */
export function localizeSpells<T>(value: T, index: { has(id: string): boolean }): T {
  if (typeof value === "string") return spellFor2024(value, index) as T;
  if (Array.isArray(value)) return value.map((v) => localizeSpells(v, index)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, localizeSpells(v, index)]),
    ) as T;
  return value;
}

/**
 * Whether a subclass belongs to a class. The parent of a subclass from a book (Aurora) is the 2014 SRD class it
 * was written for (`srd51:class/fighter`): the 2024 class of the same name takes it too, as a table plays a 2014
 * subclass on the new class. The subclasses of the SRD itself stay with their own edition's class.
 */
export function subclassOf(sub: SubclassLike, classId: string): boolean {
  if (writtenForClass(sub, classId)) return true;
  return !isSrdId(sub.id) && classesOf(sub).some((id) => ownedBy(id, classId));
}

type SubclassLike = {
  id: string;
  parent?: string | undefined;
  data?: Record<string, unknown> | undefined;
};

/** Whether a subclass was written for this very class: its parent, or another class its book offers it to (`alsoFor`). */
export function writtenForClass(sub: SubclassLike, classId: string): boolean {
  return classesOf(sub).includes(classId);
}

const classesOf = (sub: SubclassLike): unknown[] => [
  sub.parent,
  ...(Array.isArray(sub.data?.alsoFor) ? sub.data.alsoFor : []),
];

/**
 * Whether the class an entry names as its own (`data.class` of a feature) is one the character has: that class, or
 * the 2024 class of the same name where a book wrote the 2014 one. It is asked of what the character already
 * holds, so it also takes a feature of the 2014 SRD that a subclass of a book gives.
 */
export function ownedBy(owner: unknown, classId: string): boolean {
  if (owner === classId) return true;
  const slug = /^srd52:class\/(.+)$/.exec(classId)?.[1];
  return slug !== undefined && owner === `srd51:class/${slug}`;
}

/**
 * Whether a spell is on the list a class picks from. The spell of a book names the 2014 classes whatever its edition
 * (the importer writes them so): the 2024 class of the same name has it too, but for a spell that the 2024 SRD has on
 * that class's list itself (the warlock's Hex, not in the 2014 SRD), which is offered alone. The spells of an SRD stay
 * on the lists of their edition.
 * `kept` is for a pick the character already made, which stays beside the SRD's.
 */
export function onSpellList(
  spell: EntryLike,
  classId: string,
  index: { get(id: string): EntryLike | undefined },
  kept = false,
): boolean {
  const classes = classesOfSpell(spell);
  if (classes.includes(classId)) return true;
  if (isSrdId(spell.id) || !classes.some((c) => ownedBy(c, classId))) return false;
  return kept || !classesOfSpell(index.get(srd52Namesake(spell.id))).includes(classId);
}

/** The id the 2024 SRD would give to a pack's spell. The second version of a name in a pack is numbered (`hex-2`). */
const srd52Namesake = (id: string): string =>
  `srd52:spell/${(id.split("/")[1] ?? "").replace(/-\d+$/, "")}`;

/**
 * Whether a pack's spell would repeat one of the 2024 SRD in a list that offers the spells of every class: `offered`
 * has the SRD's, and the pack does not write its own for a 2024 class.
 */
export const repeatsSrd52Spell = (spell: EntryLike, offered: ReadonlySet<string>): boolean =>
  !isSrdId(spell.id) &&
  offered.has(srd52Namesake(spell.id)) &&
  !classesOfSpell(spell).some((c) => typeof c === "string" && srdEditionOf(c) === "srd52");

const classesOfSpell = (spell: EntryLike | undefined): unknown[] =>
  Array.isArray(spell?.data.classes) ? spell.data.classes : [];
