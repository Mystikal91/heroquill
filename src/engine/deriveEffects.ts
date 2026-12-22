import type { Ability, Effect } from "../data/schema";
import type { SourcedEffect } from "./choices";
import type { AbilityResult, DerivedSheet } from "./derive";
import type { ExtraDamage } from "./resources";
import type { SpellHealing } from "./spellRolls";

type EffectResults = Pick<
  DerivedSheet,
  | "conditionImmunities"
  | "critRange"
  | "initiativeAdvantage"
  | "attacksPerAction"
  | "rollDice"
  | "selfHeals"
  | "proficientSkillFloor"
  | "grantedSpells"
  | "lastingSpells"
  | "weaponMasteries"
  | "atWillSpells"
  | "spellHealing"
  | "spellDamage"
> & {
  /** Damage features add to attacks (Divine Strike), at the step the level reached. */
  featureDamage: ExtraDamage[];
  /** The sheet's `checkBoosts`, with the name of the value that sizes the die still to be read. */
  checkBoosts: (DerivedSheet["checkBoosts"][number] & { size?: string })[];
};

interface EffectsInput {
  effects: readonly Effect[];
  sourced: readonly SourcedEffect[];
  /** The effects that count in the shape of a beast too: without those of what is worn. */
  lasting: readonly SourcedEffect[];
  levelOf: (source: string) => number;
  abilities: Record<Ability, AbilityResult>;
  /** The martial arts die of a monk, for a heal that rolls it. */
  martialArts: string | undefined;
  ruleset: string;
}

/** Whether a granted spell has arrived: one with a `minLevel` waits for that level of what gives it. */
const reached = (
  effect: { minLevel?: number | undefined },
  source: string,
  levelOf: (source: string) => number,
) => effect.minLevel === undefined || levelOf(source) >= effect.minLevel;

/**
 * The parts of the sheet that effects give as they are, with no other number to weigh: immunities, the critical
 * range, extra attacks, dice added to rolls, heals, granted spells, masteries, what features do to spells, and the
 * damage features add.
 */
export function effectResults(input: EffectsInput): EffectResults {
  const { effects, sourced, levelOf, abilities, martialArts, ruleset } = input;
  return {
    conditionImmunities: [
      ...new Set(
        input.lasting.flatMap(({ effect: e }) =>
          e.type === "conditionImmunity" ? [`${ruleset}:condition/${e.condition}`] : [],
        ),
      ),
    ],
    critRange: Math.min(20, ...effects.flatMap((e) => (e.type === "critRange" ? [e.min] : []))),
    initiativeAdvantage: input.lasting.some(
      ({ effect: e }) => e.type === "rollAdvantage" && e.on === "initiative",
    ),
    attacksPerAction: Math.max(
      1,
      ...sourced.flatMap(({ effect, source }) =>
        effect.type === "extraAttack" && reached(effect, source, levelOf) ? [effect.attacks] : [],
      ),
    ),
    rollDice: sourced.flatMap(({ effect, source }) =>
      effect.type === "rollDie"
        ? [{ die: effect.die, on: effect.on, source, ...(effect.once && { once: true }) }]
        : [],
    ),
    checkBoosts: sourced.flatMap(({ effect, source }) =>
      effect.type === "checkBoost"
        ? [
            {
              feature: source,
              dice: effect.dice,
              spends: effect.spends,
              ...(effect.size && { size: effect.size }),
            },
          ]
        : [],
    ),
    selfHeals: Object.fromEntries(
      sourced.flatMap(({ effect, source }) => {
        if (effect.type !== "selfHeal") return [];
        const dice = effect.martialArts ? martialArts : effect.dice;
        return [
          [
            source,
            {
              ...(dice && { dice }),
              bonus:
                (effect.perLevel ?? 0) * levelOf(source) +
                (effect.plus ? abilities[effect.plus].modifier : 0),
              ...(effect.minimum !== undefined && { minimum: effect.minimum }),
            },
          ],
        ];
      }),
    ),
    proficientSkillFloor: Math.max(
      0,
      ...effects.flatMap((e) => (e.type === "d20Floor" ? [e.value] : [])),
    ),
    grantedSpells: [
      ...new Set(
        sourced.flatMap(({ effect, source }) =>
          effect.type === "grantSpell" && reached(effect, source, levelOf) ? [effect.spell] : [],
        ),
      ),
    ],
    lastingSpells: [
      ...new Set(
        sourced.flatMap(({ effect, source }) =>
          effect.type === "grantSpell" &&
          ruleset === "srd52" &&
          !effect.atWill &&
          reached(effect, source, levelOf)
            ? [effect.spell]
            : [],
        ),
      ),
    ],
    weaponMasteries: [
      ...new Set(
        sourced.flatMap(({ effect }) => (effect.type === "weaponMastery" ? [effect.item] : [])),
      ),
    ],
    atWillSpells: [
      ...new Set(
        sourced.flatMap(({ effect, source }) =>
          effect.type === "grantSpell" && effect.atWill && reached(effect, source, levelOf)
            ? [effect.spell]
            : [],
        ),
      ),
    ],
    spellHealing: sourced.reduce<SpellHealing>(
      (sum, { effect }) =>
        effect.type === "spellHealing"
          ? {
              plusSlotLevel: sum.plusSlotLevel + (effect.plusSlotLevel ?? 0),
              maxDice: sum.maxDice || effect.maxDice === true,
              selfPlusSlotLevel: sum.selfPlusSlotLevel + (effect.selfPlusSlotLevel ?? 0),
            }
          : sum,
      { plusSlotLevel: 0, maxDice: false, selfPlusSlotLevel: 0 },
    ),
    spellDamage: sourced.flatMap(({ effect }) =>
      effect.type === "spellDamage"
        ? [
            {
              value: abilities[effect.plus].modifier,
              once: effect.once === true,
              ...(effect.spell && { spell: effect.spell }),
              ...(effect.school && { school: effect.school }),
              ...(effect.damageType && { damageType: effect.damageType }),
            },
          ]
        : [],
    ),
    featureDamage: sourced.flatMap(({ effect, source }) => {
      if (effect.type !== "extraDamage") return [];
      const step = effect.steps
        .filter((x) => levelOf(source) >= x.minLevel)
        .sort((a, b) => b.minLevel - a.minLevel)[0];
      return step
        ? [
            {
              kind: "feature" as const,
              entry: source,
              dice: step.dice,
              damageType: effect.damageType,
              note: effect.note,
            },
          ]
        : [];
    }),
  };
}
