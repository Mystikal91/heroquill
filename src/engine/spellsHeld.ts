import type { PendingChoice } from "./choices";
import type { DerivedSheet, PackIndex } from "./derive";

type Held = Pick<DerivedSheet, "spellcasters" | "choices" | "grantedSpells" | "lastingSpells">;
type ListName = "cantrips" | "known" | "prepared";

const none: ReadonlySet<string> = new Set();

/** The spells granted by features, feats and traits that a second pick would give for nothing. */
function granted(s: Held, isCantrip: (id: string) => boolean): string[] {
  return [
    ...s.grantedSpells.filter(isCantrip),
    ...s.lastingSpells,
    ...s.choices.filter((c) => c.countsAsKnown).flatMap((c) => c.selected),
  ];
}

/** What a class can cast: its cantrips, the spells it knows or has prepared (not a whole spellbook). */
function castBy({ lists }: DerivedSheet["spellcasters"][number]): string[] {
  const main = lists.preparation === "known" ? lists.known : lists.prepared;
  return [...(lists.cantrips?.chosen ?? []), ...(main?.chosen ?? []), ...lists.alwaysPrepared];
}

const cantripIn = (index: PackIndex) => (id: string) => index.get(id)?.data.level === 0;

/** The spells the character has from somewhere else than a class: a feat, a species, another class. */
export function heldElsewhere(s: Held, index: PackIndex, classId: string): ReadonlySet<string> {
  return new Set([
    ...granted(s, cantripIn(index)),
    ...s.spellcasters.filter((c) => c.classId !== classId).flatMap(castBy),
  ]);
}

/** Whether the options that are not held are enough for the picks left: if not, holding them back is a dead end. */
export const enoughWithout = (
  held: ReadonlySet<string>,
  options: readonly string[],
  picked: readonly string[],
  allowed: number,
) =>
  options.filter((id) => !held.has(id) && !picked.includes(id)).length >= allowed - picked.length;

/**
 * The spells a list of a class does not offer, because the character has them from somewhere else. The books do not
 * forbid the second pick, but it would be wasted; so they are offered when nothing else can fill the list (the few
 * cantrips of a high level Cleric). A spellbook is never limited: it is where a wizard prepares from, not what the
 * wizard can cast.
 */
export function heldOutsideList(
  s: Held,
  index: PackIndex,
  classId: string,
  list: ListName,
): ReadonlySet<string> {
  const own = s.spellcasters.find((c) => c.classId === classId)?.lists;
  const pick = own?.[list];
  if (!pick || (list === "known" && own?.preparation === "spellbook")) return none;
  const held = heldElsewhere(s, index, classId);
  // A spellbook with room left can still take other spells to prepare.
  const book = own?.preparation === "spellbook" && list === "prepared" ? own.known : undefined;
  if (book && book.chosen.length < book.allowed) return held;
  return enoughWithout(held, pick.pool, pick.chosen, pick.allowed) ? held : none;
}

/**
 * The spells a choice of a feature, a feat or a trait does not offer, because the character has them already (again,
 * unless nothing else is left); its own picks are not among them. A choice that only adds a way to cast
 * (`addsCasting`: Spell Mastery picks from the spellbook) offers every spell but the cantrips already known.
 */
export function heldOutsideChoice(
  s: Held,
  index: PackIndex,
  choice: PendingChoice,
): ReadonlySet<string> {
  if (choice.grants !== "spell") return none;
  const isCantrip = cantripIn(index);
  const held = new Set(
    [...granted(s, isCantrip), ...s.spellcasters.flatMap(castBy)].filter(
      (id) => !choice.selected.includes(id) && (!choice.addsCasting || isCantrip(id)),
    ),
  );
  return enoughWithout(held, choice.options, choice.selected, choice.choose) ? held : none;
}
