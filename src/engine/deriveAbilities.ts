import { classData } from "../data/progression";
import { ABILITIES, type Ability, type Effect, type Entry } from "../data/schema";
import { abilityModifier } from "./abilities";
import type { Character } from "./character";
import type { AbilityResult } from "./derive";
import type { ClassEntry } from "./deriveClasses";
import { needsOf, unmetScores } from "./optionNeeds";
import { forcedNumber } from "./overrides";
import { type Warning, warn } from "./warnings";

/**
 * Ability Score Improvements: +2 to one ability or +1 to two different ones, per slot. Feats take their slots first;
 * the rest are ability increases, added to `effects` as bonuses. Says how many slots the classes give and how many
 * are taken.
 */
export function applyScoreImprovements(
  character: Character,
  classEntries: readonly ClassEntry[],
  featIds: readonly string[],
  effects: Effect[],
  warnings: Warning[],
): { available: number; used: number } {
  const available = classEntries.reduce((sum, { cl, entry }) => {
    const row = entry && classData(entry).levels.find((l) => l.level === cl.level);
    return sum + (row?.abilityScoreImprovements ?? 0);
  }, 0);
  if (character.asi.length + featIds.length > available)
    warn(warnings, "asiTooMany", { available });
  let used = Math.min(featIds.length, available);
  character.asi.slice(0, Math.max(0, available - featIds.length)).forEach((slot, i) => {
    if (new Set(slot).size !== slot.length) {
      warn(warnings, "asiInvalid", { slot: i + 1 });
      return;
    }
    used += 1;
    for (const ability of slot) {
      effects.push({ type: "abilityBonus", ability, value: slot.length === 1 ? 2 : 1 });
    }
  });
  return { available, used };
}

/** The six ability scores: the base, the bonuses with their maximums, the floors an item sets, and Free edit. */
export function deriveAbilities(
  character: Character,
  effects: readonly Effect[],
  warnings: Warning[],
): Record<Ability, AbilityResult> {
  const abilities = {} as Record<Ability, AbilityResult>;
  for (const ability of ABILITIES) {
    const base = character.abilityBase[ability];
    const bonuses = effects.flatMap((e) =>
      e.type === "abilityBonus" && e.ability === ability ? [e] : [],
    );
    // A bonus without a maximum (an ability score increase) adds in full: a score above 20 is warned about.
    // A bonus with one ("to a maximum of 20", a barbarian's 24) does not take the score past it, nor
    // lowers a score already higher. The higher maximums come first: a barbarian's Con 16 is 20 with
    // Primal Champion, and a belt's "+2, to a maximum of 20" adds nothing to that.
    const uncapped = bonuses.reduce((sum, e) => (e.max === undefined ? sum + e.value : sum), base);
    let raised = uncapped;
    for (const e of bonuses
      .filter((b) => b.max !== undefined)
      .sort((a, b) => (b.max ?? 0) - (a.max ?? 0)))
      raised = Math.max(raised, Math.min(raised + e.value, e.max ?? 20));
    const bonus = raised - base;
    const override = forcedNumber(character.overrides, `ability.${ability}`);
    const overridden = override !== undefined;
    const floor = effects.reduce(
      (most, e) =>
        e.type === "abilityFloor" && e.ability === ability ? Math.max(most, e.value) : most,
      0,
    );
    const score = override ?? Math.max(raised, floor);
    // The highest the score may go: 20, or what a feature raises it to (a barbarian's 24). A score an item sets
    // (a belt of giant strength's 29) is allowed, like a raised maximum.
    const limit = bonuses.reduce((most, e) => Math.max(most, e.max ?? 20), Math.max(20, floor));
    // Too high also when the increases alone pass 20 before a raised maximum hides it.
    if (!overridden && (score > limit || uncapped > Math.max(20, floor)))
      warn(warnings, "abilityTooHigh", { ability, score });
    abilities[ability] = {
      base,
      bonus: overridden ? bonus : score - base,
      score,
      modifier: abilityModifier(score),
      overridden,
    };
  }
  return abilities;
}

/**
 * A feat may ask for minimum ability scores, read from all it asks for (`needsOf`: Aurora's requirement, or the list of
 * the SRD and of homebrew), so that "Strength or Dexterity 13" stays an "or". Its other prerequisites (a level, a
 * feature) are the picker's to check, not warned about here; what can stand in for the scores (a flag of Aurora) is
 * looked up in what the character holds.
 */
export function warnFeatPrerequisites(
  chosen: readonly Entry[],
  abilities: Record<Ability, AbilityResult>,
  held: ReadonlySet<string>,
  warnings: Warning[],
): void {
  const scores = Object.fromEntries(ABILITIES.map((a) => [a, abilities[a].score]));
  for (const entry of chosen) {
    if (entry.kind !== "feat") continue;
    const unmet = unmetScores(needsOf(entry), scores, (word) => held.has(word));
    if (!unmet) continue;
    const [first, second] = unmet.needs;
    if (unmet.either && first && second)
      warn(warnings, "featPrerequisiteEither", {
        feat: entry.id,
        ability: first.ability,
        minimum: first.minimum,
        otherAbility: second.ability,
        otherMinimum: second.minimum,
      });
    else
      for (const need of unmet.needs)
        warn(warnings, "featPrerequisite", {
          feat: entry.id,
          ability: need.ability,
          minimum: need.minimum,
        });
  }
}
