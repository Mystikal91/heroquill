import type { ClassData } from "../data/progression";
import type { Ability } from "../data/schema";

/**
 * How a class casts spells: full casters (bard, cleric, druid, sorcerer, wizard), half casters
 * (paladin, ranger), and the warlock's Pact Magic. SRD 5.1 has no third casters: those are
 * subclasses (Eldritch Knight, Arcane Trickster) that the SRD does not include.
 */
export type CasterKind = "full" | "half" | "third" | "pact";

export function casterKind(classId: string, data: ClassData): CasterKind | undefined {
  if (!data.spellcasting) return undefined;
  if (data.spellcasting.pact || classId.endsWith("/warlock")) return "pact";
  return isHalfCaster(data) ? "half" : "full";
}

/**
 * Whether a class gets its slots as slowly as a paladin: by the highest spell level of its table, which at a class
 * level is a quarter of it (rounded up) and for a full caster half of it. The level it starts at tells them apart only
 * in 2014: the 2024 paladin and ranger, and the Artificer, cast from level 1.
 */
export function isHalfCaster(data: Pick<ClassData, "spellcasting" | "levels">): boolean {
  const last = data.levels
    .filter((l) => l.spellSlots?.some((n) => n > 0))
    .reduce<ClassData["levels"][number] | undefined>(
      (best, l) => (best && best.level > l.level ? best : l),
      undefined,
    );
  // Too short a table to tell.
  if (!last?.spellSlots || last.level < 3) return (data.spellcasting?.startsAtLevel ?? 1) > 1;
  const top = last.spellSlots.reduce((highest, n, i) => (n > 0 ? i + 1 : highest), 0);
  return top <= Math.ceil(last.level / 4);
}

/**
 * Spell slots of a multiclass spellcaster by combined caster level (SRD 5.1, "Multiclass
 * Spellcaster: Spell Slots per Spell Level"). Index 0 is caster level 1; each row lists the
 * slots of spell levels 1 to 9.
 */
export const MULTICLASS_SLOTS: number[][] = [
  [2, 0, 0, 0, 0, 0, 0, 0, 0],
  [3, 0, 0, 0, 0, 0, 0, 0, 0],
  [4, 2, 0, 0, 0, 0, 0, 0, 0],
  [4, 3, 0, 0, 0, 0, 0, 0, 0],
  [4, 3, 2, 0, 0, 0, 0, 0, 0],
  [4, 3, 3, 0, 0, 0, 0, 0, 0],
  [4, 3, 3, 1, 0, 0, 0, 0, 0],
  [4, 3, 3, 2, 0, 0, 0, 0, 0],
  [4, 3, 3, 3, 1, 0, 0, 0, 0],
  [4, 3, 3, 3, 2, 0, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 0, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 0, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 0],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

export interface CasterInput {
  kind: CasterKind;
  level: number;
  /** Half of the levels of a half caster that casts from level 1 (2024, and the Artificer) is rounded up. */
  roundUp?: boolean;
  /** The slots this class has on its own table at its own level. */
  ownSlots: number[];
}

export interface SlotPools {
  /** Slots of spell levels 1 to 9 that every spellcasting class can use. */
  slots: number[];
  /** Pact Magic slots, when a warlock multiclasses with another caster: all of one level. */
  pact?: { level: number; count: number };
}

const NO_SLOTS = Array.from({ length: 9 }, () => 0);

/**
 * Combined caster level: full caster levels plus half of the half casters' (rounded down in 2014, up in 2024) and a
 * third of the third casters'. The book counts the levels of the classes of a kind together, and rounds once.
 */
export function casterLevel(casters: CasterInput[]): number {
  const levels = (which: (c: CasterInput) => boolean) =>
    casters.filter(which).reduce((sum, c) => sum + c.level, 0);
  return (
    levels((c) => c.kind === "full") +
    Math.floor(levels((c) => c.kind === "half" && !c.roundUp) / 2) +
    Math.ceil(levels((c) => c.kind === "half" && c.roundUp === true) / 2) +
    Math.floor(levels((c) => c.kind === "third") / 3)
  );
}

/**
 * The slots a character shares among its classes. One casting class keeps its own table; two or
 * more (not counting the warlock) use the multiclass table; a warlock alongside another caster
 * keeps Pact Magic slots apart because they come back on a short rest.
 */
export function slotPools(casters: CasterInput[]): SlotPools {
  const shared = casters.filter((c) => c.kind !== "pact");
  const warlock = casters.find((c) => c.kind === "pact");

  let slots: number[];
  if (shared.length >= 2) {
    const level = Math.min(20, casterLevel(shared));
    slots = level >= 1 ? [...(MULTICLASS_SLOTS[level - 1] ?? NO_SLOTS)] : [...NO_SLOTS];
  } else if (shared.length === 1) {
    slots = [...(shared[0]?.ownSlots ?? NO_SLOTS)];
  } else {
    // A warlock on its own: its slots are the only ones, shown like any other.
    slots = [...(warlock?.ownSlots ?? NO_SLOTS)];
    return { slots };
  }

  if (!warlock) return { slots };
  const at = warlock.ownSlots.findIndex((n) => n > 0);
  return at === -1
    ? { slots }
    : { slots, pact: { level: at + 1, count: warlock.ownSlots[at] ?? 0 } };
}

export interface ScoreRequirement {
  ability: Ability;
  minimum: number;
}

/** The ability minimums a class asks of someone who multiclasses into (or out of) it. */
export function unmetPrerequisites(
  data: ClassData,
  score: (ability: Ability) => number,
): ScoreRequirement[] {
  const { prerequisites, prerequisiteOptions } = data.multiclassing;
  const unmet = prerequisites.filter((r) => score(r.ability) < r.minimum);
  if (prerequisiteOptions) {
    const met = prerequisiteOptions.from.filter((r) => score(r.ability) >= r.minimum).length;
    if (met < prerequisiteOptions.choose) unmet.push(...prerequisiteOptions.from);
  }
  return unmet;
}
