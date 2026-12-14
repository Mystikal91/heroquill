import type { Effect } from "../../data/schema";

type FeatureWeapon = Extract<Effect, { type: "featureWeapon" }>;

/**
 * The weapons features make, written by hand. Aurora has them only as text (the 2024 Psychic Blades
 * also have a stat for the modifier, which the sheet does not need): the dice, the properties and the
 * range are in no rule. Each line was read in the book's own text.
 *
 * - Tasha's Cauldron of Everything: a magic simple melee weapon with finesse and thrown, a normal range
 *   of 60 feet and no long range, 1d6 psychic; the second blade as a bonus action deals 1d4.
 * - Player's Handbook (2024): the same with Thrown (range 60/120 feet) and the Vex mastery, which the
 *   rogue can use without counting it among the masteries.
 */
export const FEATURE_WEAPONS: Record<string, Omit<FeatureWeapon, "type">> = {
  ID_WOTC_TCOE_ARCHETYPE_FEATURE_SOULKNIFE_PSYCHIC_BLADES: {
    dice: "1d6",
    damageType: "psychic",
    properties: ["srd51:property/finesse", "srd51:property/thrown"],
    range: 60,
    magical: true,
    bonusDice: "1d4",
  },
  ID_WOTC_PHB24_ARCHETYPE_FEATURE_ROGUE_SOULKNIFE_PSYCHIC_BLADES: {
    dice: "1d6",
    damageType: "psychic",
    // A pack of the books points at the 2014 SRD only: the sheet shows a 2024 character the 2024 properties.
    properties: ["srd51:property/finesse", "srd51:property/thrown"],
    range: 60,
    longRange: 120,
    mastery: "vex",
    magical: true,
    bonusDice: "1d4",
  },
};

/** The weapon a feature makes, as its effect. */
export function featureWeaponEffects(aid: string): Effect[] {
  const weapon = FEATURE_WEAPONS[aid];
  return weapon ? [{ type: "featureWeapon", ...weapon }] : [];
}
