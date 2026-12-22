import type { Entry } from "../data/schema";
import type { Character } from "./character";
import { passiveScore } from "./checks";
import type { DerivedSheet } from "./derive";

/** What a beast's stat block gives in place of the druid's own, for the bonuses in force to add to. */
export interface BeastBase {
  armorClass?: number;
  walk?: number;
}

export function beastBase(beast: Entry): BeastBase {
  const armorClass = (beast.data.armorClass as { value?: number }[] | undefined)?.[0]?.value;
  const walk = (beast.data.speed as Record<string, unknown> | undefined)?.walk;
  return {
    ...(typeof armorClass === "number" && { armorClass }),
    ...(typeof walk === "number" && { walk }),
  };
}

/**
 * In the shape of a beast the game statistics are the beast's, but the druid keeps their mind
 * (Intelligence, Wisdom, Charisma), their proficiencies and their level. This is the character as
 * the sheet counts them then: the physical scores of the beast take the place of their own (not the
 * hit points: `deriveSheet` keeps the druid's), and no armor class or speed forced by hand stands in
 * the way of the beast's (`beastBase`).
 */
export function inBeastShape(character: Character, beast: Entry): Character {
  const overrides = { ...character.overrides };
  const scores = beast.data.abilities as Record<string, number> | undefined;
  for (const ability of ["str", "dex", "con"]) {
    const score = scores?.[ability];
    if (typeof score === "number") overrides[`ability.${ability}`] = score;
  }
  const base = beastBase(beast);
  const theirs = [base.armorClass !== undefined && "ac", base.walk !== undefined && "speed"];
  for (const key of theirs) if (key) delete overrides[key];
  return { ...character, overrides };
}

/**
 * The skills and saving throws the beast is good at count when their bonus is higher than the
 * druid's own (who keeps their proficiencies and gains those of the beast).
 */
export function withBeastChecks(sheet: DerivedSheet, beast: Entry): DerivedSheet {
  const skills = (beast.data.skills ?? {}) as Record<string, number>;
  const saves = (beast.data.saves ?? {}) as Record<string, number>;
  const nextSkills = sheet.skills.map((skill) => {
    const own = skills[skill.id.split("/")[1] ?? ""];
    return own !== undefined && own > skill.bonus
      ? { ...skill, bonus: own, proficient: true }
      : skill;
  });
  const nextSaves = { ...sheet.saves };
  for (const [ability, bonus] of Object.entries(saves)) {
    const key = ability as keyof typeof nextSaves;
    if (nextSaves[key] && bonus > nextSaves[key].bonus)
      nextSaves[key] = { bonus, proficient: true };
  }
  const perception = nextSkills.find((s) => s.id.endsWith("/perception"));
  return {
    ...sheet,
    skills: nextSkills,
    saves: nextSaves,
    ...(perception && { passivePerception: passiveScore(perception) }),
  };
}
