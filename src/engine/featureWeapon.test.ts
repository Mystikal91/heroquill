import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { EffectSchema, type Entry } from "../data/schema";
import { bothIndex } from "../test/srd52";
import { type Character, createCharacter } from "./character";
import { deriveSheet } from "./derive";
import { doubleDice } from "./dice";
import { allAttacks } from "./equipment";
import { explain } from "./explain";

/** A feat that gives the Psychic Blades of Tasha's: 1d6 psychic, finesse and thrown (60 ft), a 1d4 second blade. */
const blades: Entry = {
  id: "test:feat/psychic-blades",
  kind: "feat",
  effects: [
    {
      type: "featureWeapon",
      dice: "1d6",
      damageType: "psychic",
      properties: ["srd51:property/finesse", "srd51:property/thrown"],
      range: 60,
      magical: true,
      bonusDice: "1d4",
    },
  ],
  data: { prerequisites: [], requirements: "" },
};
/** The 2024 printing: a long range and the Vex mastery. */
const blades2024: Entry = {
  id: "test:feat/psychic-blades-2024",
  kind: "feat",
  effects: [
    {
      type: "featureWeapon",
      dice: "1d6",
      damageType: "psychic",
      properties: ["srd51:property/finesse", "srd51:property/thrown"],
      range: 60,
      longRange: 120,
      mastery: "vex",
      bonusDice: "1d4",
    },
  ],
  data: { prerequisites: [], requirements: "" },
};
/** A bonus to melee attack rolls, to see the feature's weapon take the bonuses of a melee weapon. */
const sharp: Entry = {
  id: "test:feat/sharp",
  kind: "feat",
  effects: [{ type: "modifier", target: "attack", value: 1, when: "melee" }],
  data: { prerequisites: [], requirements: "" },
};
const index = new Map<string, Entry>([
  ...bothIndex,
  ...[blades, blades2024, sharp].map((e) => [e.id, e] as const),
]);

function make(level: number, scores: Partial<Character["abilityBase"]>, ...feats: Entry[]) {
  const c = createCharacter("srd51");
  c.choices.species = "srd51:species/human";
  c.classes = [{ classId: "srd51:class/rogue", level }];
  c.abilityBase = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, ...scores };
  c.feats = feats.map((f) => f.id);
  return c;
}

describe("a weapon a feature makes", () => {
  it("is in the schema, which wants its dice and kind of damage", () => {
    for (const effect of [...blades.effects, ...blades2024.effects])
      expect(v.safeParse(EffectSchema, effect).success).toBe(true);
    expect(v.safeParse(EffectSchema, { type: "featureWeapon", dice: "1d6" }).success).toBe(false);
    expect(
      v.safeParse(EffectSchema, {
        type: "featureWeapon",
        dice: "1d6",
        damageType: "psychic",
        properties: ["finesse"],
      }).success,
    ).toBe(false);
  });

  it("is an attack of its own, not an item: Dexterity when better, proficient, 1d6 + the modifier", () => {
    const sheet = deriveSheet(make(3, { str: 12, dex: 16 }, blades), index);
    expect(sheet.attacks).toEqual([]);
    expect(sheet.featureAttacks).toEqual([
      expect.objectContaining({
        itemId: blades.id,
        feature: true,
        ability: "dex",
        proficient: true,
        magical: true,
        ranged: false,
        // +3 Dexterity, +2 proficiency at the 3rd level.
        attackBonus: 5,
        damage: { dice: "1d6", bonus: 3, type: "psychic" },
        bonusAttack: { dice: "1d4", bonus: 3, type: "psychic" },
        properties: ["srd51:property/finesse", "srd51:property/thrown"],
        range: { normal: 60 },
      }),
    ]);
    // The unarmed strike is still there (no weapon in hand), after it.
    expect(allAttacks(sheet).map((a) => a.itemId)).toEqual([blades.id, "unarmed"]);
  });

  it("takes Strength when it is better, and the proficiency bonus of the level", () => {
    const attack = deriveSheet(make(9, { str: 18, dex: 14 }, blades), index).featureAttacks[0];
    expect(attack).toMatchObject({
      ability: "str",
      attackBonus: 4 + 4,
      damage: { bonus: 4 },
      bonusAttack: { bonus: 4 },
    });
  });

  it("keeps the long range and the mastery named, and is not magic unless the effect says so", () => {
    const attack = deriveSheet(make(3, { dex: 14 }, blades2024), index).featureAttacks[0];
    expect(attack).toMatchObject({
      // Only the 2024 SRD has masteries: a 2014 character with the feature finds it there.
      mastery: "srd52:property/mastery-vex",
      range: { normal: 60, long: 120 },
      magical: false,
      properties: ["srd51:property/finesse", "srd51:property/thrown"],
    });
    // The mastery is the blade's own: it is not added to the masteries the character picked.
    expect(deriveSheet(make(3, { dex: 14 }, blades2024), index).weaponMasteries).toEqual([]);
  });

  it("shows a 2024 character the 2024 properties", () => {
    const c = make(3, { dex: 14 }, blades2024);
    c.ruleset = "srd52";
    c.choices.species = "srd52:species/human";
    c.classes = [{ classId: "srd52:class/rogue", level: 3 }];
    expect(deriveSheet(c, index).featureAttacks[0]).toMatchObject({
      mastery: "srd52:property/mastery-vex",
      properties: ["srd52:property/finesse", "srd52:property/thrown"],
    });
  });

  it("takes a mastery that is not in the index as nothing", () => {
    const odd: Entry = {
      ...blades2024,
      id: "test:feat/odd",
      effects: [{ type: "featureWeapon", dice: "1d6", damageType: "psychic", mastery: "nope" }],
    };
    const own = new Map([...index, [odd.id, odd]]);
    expect(deriveSheet(make(3, {}, odd), own).featureAttacks[0]?.mastery).toBeUndefined();
  });

  it("is there with a weapon in hand too", () => {
    const c = make(3, { dex: 16 }, blades);
    c.inventory = [{ itemId: "srd51:item/shortsword", quantity: 1, equipped: true }];
    const sheet = deriveSheet(c, index);
    expect(sheet.attacks).toHaveLength(1);
    expect(sheet.featureAttacks).toHaveLength(1);
  });

  it("takes the bonuses of a melee weapon, and explains its attack bonus so that it adds up", () => {
    const c = make(3, { dex: 16 }, blades, sharp);
    const sheet = deriveSheet(c, index);
    const attack = sheet.featureAttacks[0];
    expect(attack?.attackBonus).toBe(3 + 2 + 1);
    const explained = explain({ kind: "attack", itemId: blades.id }, sheet, c, index);
    expect(explained?.total).toBe(6);
    expect(explained?.lines.reduce((sum, l) => sum + l.value, 0)).toBe(6);
    expect(explained?.lines).toContainEqual({ part: "feature", value: 1, ref: sharp.id });
  });

  it("doubles its dice on a critical hit, the second blade's too", () => {
    const attack = deriveSheet(make(3, { dex: 16 }, blades), index).featureAttacks[0];
    expect(doubleDice(`${attack?.damage?.dice}+${attack?.damage?.bonus}`)).toBe("2d6+3");
    expect(doubleDice(`${attack?.bonusAttack?.dice}+${attack?.bonusAttack?.bonus}`)).toBe("2d4+3");
  });

  it("is not there without the feature", () => {
    expect(deriveSheet(make(3, { dex: 16 }), index).featureAttacks).toEqual([]);
  });
});
