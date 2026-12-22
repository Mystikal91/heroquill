import { ABILITIES, type Ability } from "../data/schema";
import type { AbilityResult, PackIndex } from "./derive";
import type { D20Mode } from "./dice";
import { combineModes } from "./exhaustion";
import { OVERRIDE, type Overrides, numberOverride } from "./overrides";

/** Half the proficiency bonus on checks that do not use it, as features give it. */
export interface HalfProficiency {
  round: "down" | "up";
  abilities?: Ability[];
  /** Only the checks that use a skill (the 2024 Jack of All Trades), so not initiative. */
  skillsOnly?: boolean;
}

/** What half proficiency adds to a check of this ability: the best of the features that apply. */
export function halfBonus(
  halves: HalfProficiency[],
  ability: Ability,
  proficiencyBonus: number,
): number {
  let best = 0;
  for (const half of halves) {
    if (half.abilities && !half.abilities.includes(ability)) continue;
    const value =
      half.round === "up" ? Math.ceil(proficiencyBonus / 2) : Math.floor(proficiencyBonus / 2);
    best = Math.max(best, value);
  }
  return best;
}

export interface CheckResult {
  bonus: number;
  proficient: boolean;
}

export interface SkillResult extends CheckResult {
  id: string;
  ability: Ability;
  /** The advantages and disadvantages the character has on this check (an item, the armor worn), if any. */
  modes?: D20Mode[];
}

/** What an advantage (+5) or a disadvantage (-5) on a check does to its passive score, in both editions. */
export function passiveShift(skill: Pick<SkillResult, "modes"> | undefined): number {
  const mode = combineModes(...(skill?.modes ?? []));
  return mode === "advantage" ? 5 : mode === "disadvantage" ? -5 : 0;
}

/** The passive score of a skill; `fallback` is the bonus where the rules have no such skill. */
export const passiveScore = (skill: SkillResult | undefined, fallback = 0): number =>
  10 + (skill?.bonus ?? fallback) + passiveShift(skill);

export interface ChecksResult {
  saves: Record<Ability, CheckResult>;
  skills: SkillResult[];
  /** 10 + Perception bonus, 5 more with advantage on it; 10 + Wisdom modifier if the ruleset has no Perception skill. */
  passivePerception: number;
}

interface ChecksInput {
  index: PackIndex;
  ruleset: string;
  abilities: Record<Ability, AbilityResult>;
  /** Held proficiencies as `category:target` keys. */
  held: Set<string>;
  proficiencyBonus: number;
  /** Skills (by slug) with expertise: the proficiency bonus counts twice. */
  expertise: Set<string>;
  halves: HalfProficiency[];
  /** Free edit values: a forced bonus replaces the calculated one. */
  overrides: Overrides;
  /** A bonus to every saving throw (a Ring of Protection). */
  saveBonus?: number;
  /** A bonus to a skill (by slug): items and features that add to skill checks. */
  skillBonus?: (slug: string) => number;
  /** The advantages and disadvantages on the checks of a skill (by slug). */
  skillModes?: (slug: string) => D20Mode[];
}

export function deriveChecks({
  index,
  ruleset,
  abilities,
  held,
  proficiencyBonus,
  expertise,
  halves,
  overrides,
  saveBonus = 0,
  skillBonus = () => 0,
  skillModes = () => [],
}: ChecksInput): ChecksResult {
  const saves = {} as Record<Ability, CheckResult>;
  for (const ability of ABILITIES) {
    const proficient = held.has(`save:${ability}`);
    saves[ability] = {
      bonus:
        numberOverride(overrides, OVERRIDE.save(ability)) ??
        abilities[ability].modifier + (proficient ? proficiencyBonus : 0) + saveBonus,
      proficient,
    };
  }

  const skills: SkillResult[] = [];
  for (const entry of index.values()) {
    if (entry.kind !== "skill" || !entry.id.startsWith(`${ruleset}:`)) continue;
    const ability = entry.data.ability as Ability;
    const slug = entry.id.split("/")[1] ?? "";
    const proficient = held.has(`skill:${slug}`);
    const modes = skillModes(slug);
    skills.push({
      id: entry.id,
      ability,
      bonus:
        numberOverride(overrides, OVERRIDE.skill(slug)) ??
        abilities[ability].modifier +
          (proficient
            ? proficiencyBonus * (expertise.has(slug) ? 2 : 1)
            : halfBonus(halves, ability, proficiencyBonus)) +
          skillBonus(slug),
      proficient,
      ...(modes.length > 0 && { modes }),
    });
  }

  const perception = skills.find((s) => s.id.endsWith("/perception"));
  return {
    saves,
    skills,
    passivePerception: passiveScore(perception, abilities.wis.modifier),
  };
}
