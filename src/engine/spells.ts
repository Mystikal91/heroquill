import { type ClassData, subclassData } from "../data/progression";
import type { Entry } from "../data/schema";
import type { ClassSpells } from "./character";
import type { PackIndex } from "./derive";
import { inEdition, onSpellList, spellFor2024, srdEditionOf, writtenForOther } from "./rulesets";
import { subclassDataOn, subclassReached } from "./subclass";
import { type Warning, warn } from "./warnings";

/** One list of spells a class picks: how many it may hold, the picks, and what it may pick from. */
export interface SpellPick {
  allowed: number;
  /** Valid picks only, at most `allowed`. */
  chosen: string[];
  pool: string[];
  /**
   * Only on a subclass caster limited to some schools (Eldritch Knight, Arcane Trickster): the
   * spells of other schools may be at most `free` of the picks.
   */
  restriction?: { schools: string[]; free: number };
  /** Only with a `restriction`: how many picks of the other schools are left. */
  freeLeft?: number;
  /**
   * Only on a spellbook with free spells of some schools (`spellbookSchool`): `allowed` counts them, and the
   * `restriction` keeps the spells of other schools to the size the book has without them.
   */
  bonus?: number;
}

/** The class levels at which a third caster may learn a spell of any school. */
export const FREE_SCHOOL_LEVELS = [3, 8, 14, 20];

export interface SpellLists {
  preparation: "known" | "prepared" | "spellbook";
  /** Highest spell level the class has slots for at its current level. */
  maxSpellLevel: number;
  cantrips?: SpellPick;
  /** Spells known (known casters) or the spellbook (wizards). */
  known?: SpellPick;
  /** Spells prepared today (prepared casters and wizards). */
  prepared?: SpellPick;
  /** Granted by the subclass, always prepared and not counted against any limit. */
  alwaysPrepared: string[];
}

/** What the `spellList` effects in force add to the list of a class (see `Effect` `spellList`). */
export interface SpellListAdd {
  spells: string[];
  fromClasses: string[];
  noCantrips?: boolean;
}

interface Input {
  /** The spells that effects (a feature, a trait) offer on top of the class's list. */
  added?: SpellListAdd[];
  classId: string;
  /** The character's edition: of a spell a book has in both, the version it is offered. */
  ruleset?: string;
  /** The class the character has, when `classId` is only the list its subclass picks from. */
  ownerId?: string;
  data: ClassData;
  level: number;
  /** Modifier of the class's spellcasting ability. */
  abilityModifier: number;
  picks: ClassSpells | undefined;
  index: PackIndex;
  subclass: Entry | undefined;
  /** Schools the spells known are limited to (see `SpellPick.restriction`). */
  schools?: string[];
  /** How many of the spells known are picked elsewhere (the bard's Magical Secrets). */
  knownElsewhere?: number;
  /** Free spells of a school in the spellbook, from the `spellbookSchool` effects in force at this level. */
  bookSchools?: { school: string; count: number }[];
  warnings: Warning[];
}

const spellLevel = (entry: Entry) => entry.data.level as number;

/**
 * Spell ids on a class's list with a level in [min, max], sorted by level then id. Of a spell that a book has in both
 * editions, the version of the character's edition (`edition`), else of the class's own.
 */
function classSpellPool(
  index: PackIndex,
  classId: string,
  min: number,
  max: number,
  edition = srdEditionOf(classId),
  picked: ReadonlySet<string> = new Set(),
): string[] {
  const found: Entry[] = [];
  for (const entry of index.values()) {
    if (entry.kind !== "spell") continue;
    if (!onSpellList(entry, classId, index, picked.has(entry.id))) continue;
    // A spell picked before stays, so a re-imported pack does not take a character's spells away.
    if (edition && writtenForOther(entry, edition) && !picked.has(entry.id)) continue;
    if (spellLevel(entry) >= min && spellLevel(entry) <= max) found.push(entry);
  }
  return found
    .sort((a, b) => spellLevel(a) - spellLevel(b) || a.id.localeCompare(b.id))
    .map((e) => e.id);
}

/**
 * The list of a class that a book names (the one an Eldritch Knight picks from, one a feature adds): a 2024 class
 * (`twin`) reads the 2024 list of the 2014 class named. A pick made from the 2014 list stays, as the 2024 spell of its
 * name when there is one, also where the 2024 list lost it.
 */
function namedClassPool(
  index: PackIndex,
  classId: string,
  min: number,
  max: number,
  twin: boolean,
  edition: string | undefined,
  picked: ReadonlySet<string> | undefined,
): string[] {
  const list = twin ? inEdition(classId, "srd52", index) : classId;
  const pool = classSpellPool(index, list, min, max, edition, picked);
  if (list === classId) return pool;
  const kept = classSpellPool(index, classId, min, max, edition, picked)
    .map((id) => spellFor2024(id, index))
    .filter((id) => picked?.has(id));
  return [...new Set([...pool, ...kept])];
}

/** The spells a patron adds to the list, within the levels the class can cast. */
function expandedPool(
  index: PackIndex,
  subclass: Entry | undefined,
  min: number,
  max: number,
  twin = false,
) {
  const ids = (subclass ? subclassData(subclass).expanded : []).map((id) =>
    twin ? spellFor2024(id, index) : id,
  );
  return ids.filter((id) => {
    const level = index.get(id)?.data.level;
    return typeof level === "number" && level >= min && level <= max;
  });
}

/** The spells that `spellList` effects add to the list, within the levels the class can cast. */
function addedPool(
  index: PackIndex,
  added: SpellListAdd[],
  min: number,
  max: number,
  twin = false,
  edition?: string,
  picked?: ReadonlySet<string>,
): string[] {
  const ids = added.flatMap((a) => [
    ...a.spells,
    ...a.fromClasses.flatMap((c) => namedClassPool(index, c, min, max, twin, edition, picked)),
  ]);
  return ids
    .map((id) => (twin ? spellFor2024(id, index) : id))
    .filter((id) => {
      const level = index.get(id)?.data.level;
      return typeof level === "number" && level >= min && level <= max;
    });
}

/** Keeps the valid picks, warning about invalid and surplus ones. */
function resolvePick(
  requested: string[],
  allowed: number,
  pool: string[],
  classId: string,
  warnings: Warning[],
  limit?: { restriction: { schools: string[]; free: number }; schoolOf: (spell: string) => string },
): SpellPick {
  const chosen: string[] = [];
  let outside = 0;
  for (const spell of requested) {
    if (!pool.includes(spell)) warn(warnings, "invalidSpell", { spell, class: classId });
    else if (chosen.length >= allowed) warn(warnings, "tooManySpells", { class: classId });
    else if (chosen.includes(spell)) continue;
    else if (limit && !limit.restriction.schools.includes(limit.schoolOf(spell))) {
      if (outside >= limit.restriction.free)
        warn(warnings, "spellSchool", { spell, class: classId });
      else {
        outside++;
        chosen.push(spell);
      }
    } else chosen.push(spell);
  }
  return {
    allowed,
    chosen,
    pool,
    ...(limit && { restriction: limit.restriction, freeLeft: limit.restriction.free - outside }),
  };
}

/**
 * The highest spell level a class can know at a level: the highest it has slots for, or for a class
 * without slots the cap its data gives (half the level, rounded up, or a column of its table).
 */
export function highestSpellLevel(data: ClassData, level: number): number {
  const casting = data.spellcasting;
  const row = data.levels.find((l) => l.level === level);
  if (casting?.slots === "none") {
    const cap = casting.maxLevel;
    const n =
      cap === "half"
        ? Math.ceil(level / 2)
        : cap
          ? Number(row?.classSpecific?.[cap.column] ?? 0)
          : 9;
    return Math.max(0, Math.min(9, Math.trunc(Number.isFinite(n) ? n : 0)));
  }
  return (row?.spellSlots ?? []).reduce((max, n, i) => (n > 0 ? i + 1 : max), 0);
}

/** The spell lists of one casting class at its current level (call only once it can cast). */
export function deriveSpellLists(input: Input): SpellLists {
  const { classId, data, level, abilityModifier, index, subclass, warnings } = input;
  const added = input.added ?? [];
  const casting = data.spellcasting;
  if (!casting) throw new Error(`${classId} is not a spellcasting class`);
  // The spells the subclass of a book names are those of the 2014 SRD: a 2024 class takes the 2024 spells.
  const twin = srdEditionOf(input.ownerId ?? classId) === "srd52";
  // A 2014 spell picked before the list was the 2024 one is the 2024 spell of its name.
  const now = (spells: string[]) => [
    ...new Set(twin ? spells.map((s) => spellFor2024(s, index)) : spells),
  ];
  const picks = input.picks && {
    cantrips: now(input.picks.cantrips),
    known: now(input.picks.known),
    prepared: now(input.picks.prepared),
  };
  const held = new Set([
    ...(picks?.cantrips ?? []),
    ...(picks?.known ?? []),
    ...(picks?.prepared ?? []),
  ]);
  const row = data.levels.find((l) => l.level === level);
  const maxSpellLevel = highestSpellLevel(data, level);

  // What a patron adds to the list waits for the subclass too.
  const adding =
    subclass && subclassReached(subclass, input.ownerId ?? classId, level) ? subclass : undefined;

  const alwaysPrepared = subclass
    ? subclassDataOn(subclass, input.ownerId ?? classId)
        .spells.filter((s) => s.classLevel <= level)
        .map((s) => (twin ? spellFor2024(s.spell, index) : s.spell))
    : [];

  // What the subclass gives takes no pick: it is not offered, and a pick of it made before (the
  // subclass of an older import did not give it) is left aside without a warning.
  const free = (spells: string[] | undefined) =>
    (spells ?? []).filter((s) => !alwaysPrepared.includes(s));

  const lists: SpellLists = {
    preparation: casting.preparation.type,
    maxSpellLevel,
    alwaysPrepared,
  };

  if (row?.cantripsKnown) {
    lists.cantrips = resolvePick(
      free(picks?.cantrips),
      row.cantripsKnown,
      free([
        ...new Set([
          ...namedClassPool(index, classId, 0, 0, twin, input.ruleset, held),
          ...expandedPool(index, adding, 0, 0, twin),
          ...addedPool(
            index,
            added.filter((a) => !a.noCantrips),
            0,
            0,
            twin,
            input.ruleset,
            held,
          ),
        ]),
      ]),
      classId,
      warnings,
    );
  }

  const leveled = [
    ...new Set([
      ...namedClassPool(index, classId, 1, maxSpellLevel, twin, input.ruleset, held),
      ...expandedPool(index, adding, 1, maxSpellLevel, twin),
      ...addedPool(index, added, 1, maxSpellLevel, twin, input.ruleset, held),
    ]),
  ];
  const preparation = casting.preparation;
  if (preparation.type === "known") {
    const schools = input.schools ?? [];
    lists.known = resolvePick(
      free(picks?.known),
      Math.max(0, (row?.spellsKnown ?? 0) - (input.knownElsewhere ?? 0)),
      free(leveled),
      classId,
      warnings,
      schools.length > 0
        ? {
            restriction: { schools, free: FREE_SCHOOL_LEVELS.filter((l) => l <= level).length },
            schoolOf: (spell) => {
              // A spell picked as the 2014 one keeps its place if 2024 moved it to another school (Sending).
              const before = (input.picks?.known ?? []).find(
                (s) => s !== spell && twin && spellFor2024(s, index) === spell,
              );
              const school = String(index.get(before ?? "")?.data.school ?? "");
              return schools.includes(school)
                ? school
                : String(index.get(spell)?.data.school ?? "");
            },
          }
        : undefined,
    );
  } else if (preparation.type === "prepared") {
    const count = preparation.fromTable
      ? (row?.spellsKnown ?? 0)
      : Math.max(1, abilityModifier + Math.floor(level / preparation.levelDivisor));
    lists.prepared = resolvePick(free(picks?.prepared), count, free(leveled), classId, warnings);
  } else {
    const bookSize = preparation.initial + preparation.perLevel * (level - 1);
    // Free spells of a school (a Savant): the book holds more, and the others stay as many as before.
    const extra = (input.bookSchools ?? []).reduce((sum, b) => sum + Math.max(0, b.count), 0);
    const bonusSchools = [...new Set((input.bookSchools ?? []).map((b) => b.school))];
    lists.known = resolvePick(
      picks?.known ?? [],
      bookSize + extra,
      leveled,
      classId,
      warnings,
      extra > 0
        ? {
            restriction: { schools: bonusSchools, free: bookSize },
            schoolOf: (spell) => String(index.get(spell)?.data.school ?? ""),
          }
        : undefined,
    );
    if (extra > 0) lists.known.bonus = extra;
    const count = preparation.fromTable
      ? (row?.spellsKnown ?? 0)
      : Math.max(1, abilityModifier + level);
    lists.prepared = resolvePick(
      free(picks?.prepared),
      count,
      free(lists.known.chosen),
      classId,
      warnings,
    );
  }
  return lists;
}
