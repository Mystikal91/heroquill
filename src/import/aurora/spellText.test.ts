// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { spellRolls } from "../../engine/spellRolls";
import { srd51Index } from "../../test/srd51";
import { parseAurora } from "./index";
import { readSpellRolls } from "./spellText";

// Invented spells: they have the turns of phrase of the books, not their texts.
const HIGHER = "At Higher Levels. When you use a spell slot of 3rd level or higher,";
const slots = (from: number, dice: (slot: number) => string) =>
  Object.fromEntries(
    Array.from({ length: 10 - from }, (_, i) => [String(from + i), dice(from + i)]),
  );

describe("what a spell rolls, read from its text", () => {
  it("reads the attack, the damage and how it grows with the slot", () => {
    expect(
      readSpellRolls(2, [
        "Make a ranged spell attack against a kite. On a hit, it takes 3d6 cold damage.",
        `${HIGHER} the damage increases by 1d6 for each slot level above 2nd.`,
      ]),
    ).toEqual({
      attackType: "ranged",
      damage: [{ damageType: { index: "cold" }, damageAtSlotLevel: slots(2, (s) => `${s + 1}d6`) }],
    });
  });

  it("reads the save of both editions, and half the damage on a success", () => {
    const old = readSpellRolls(2, [
      "Each gnome nearby must make a Dexterity saving throw. It takes 4d4 acid damage on a failed save, or half as much damage on a successful one.",
    ]);
    expect(old.dc).toEqual({ dcType: { index: "dex" }, dcSuccess: "half" });
    const recent = readSpellRolls(2, [
      "Each gnome nearby makes a Dexterity saving throw, taking 4d4 Acid damage on a failed save or half as much damage on a successful one.",
      "Using a Higher-Level Spell Slot. The damage increases by 2d4 for each spell slot level above 2.",
    ]);
    expect(recent.dc).toEqual(old.dc);
    expect(recent.damage?.[0]?.damageAtSlotLevel).toEqual(slots(2, (s) => `${s * 2}d4`));
  });

  it("grows every two slots when the text says so, and adds the spellcasting modifier", () => {
    const read = readSpellRolls(2, [
      "Make a melee spell attack with the spoon. On a hit, the target takes force damage equal to 1d8 + your spellcasting ability modifier.",
      `${HIGHER} the damage increases by 1d8 for every two slot levels above the 2nd.`,
    ]);
    expect(read.damage?.[0]?.damageAtSlotLevel).toMatchObject({
      "2": "1d8 + MOD",
      "3": "1d8 + MOD",
      "4": "2d8 + MOD",
      "9": "4d8 + MOD",
    });
  });

  it("reads the steps of a cantrip in the words of both editions", () => {
    const text = "The frog must succeed on a Wisdom saving throw or take 1d6 psychic damage.";
    const steps = { "1": "1d6", "5": "2d6", "11": "3d6", "17": "4d6" };
    for (const grows of [
      "This spell's damage increases by 1d6 when you reach 5th level (2d6), 11th level (3d6), and 17th level (4d6).",
      "Cantrip Upgrade. The damage increases by 1d6 when you reach levels 5 (2d6), 11 (3d6), and 17 (4d6).",
    ])
      expect(readSpellRolls(0, [text, grows]).damage).toEqual([
        { damageType: { index: "psychic" }, damageAtCharacterLevel: steps },
      ]);
    // Steps at other levels are not the cantrip's: nothing is given.
    expect(
      readSpellRolls(0, [
        text,
        "The damage increases by 1d6 when you reach certain levels: 4th level (2d6) and 7th level (3d6).",
      ]).damage,
    ).toBeUndefined();
  });

  it("gives a cantrip with two dice one amount for each, with its own steps", () => {
    const read = readSpellRolls(0, [
      "The target must succeed on a Wisdom saving throw or take 1d8 necrotic damage. If it is sleepy, it takes 1d12 necrotic damage instead.",
      "The damage increases by one die when you reach levels 5 (2d8 or 2d12), 11 (3d8 or 3d12), and 17 (4d8 or 4d12).",
    ]);
    expect(
      spellRolls(read, { slotLevel: 0, characterLevel: 11, modifier: 3 }).damage.map((d) => d.dice),
    ).toEqual(["3d8", "3d12"]);
  });

  it("reads two amounts dealt together, and which one grows", () => {
    const text =
      "Each pie must make a Dexterity saving throw. It takes 2d8 bludgeoning damage and 4d6 cold damage on a failed save.";
    const grows = (what: string) =>
      readSpellRolls(2, [
        text,
        `${HIGHER} the ${what} by 1d8 for each slot level above 2nd.`,
      ]).damage?.map((d) => d.damageAtSlotLevel?.["3"] ?? d.damageAtSlotLevel?.["2"]);
    expect(grows("bludgeoning damage increases")).toEqual(["3d8", "4d6"]);
    // A die that is not the one of both, or no word on which of them: left to the person.
    expect(grows("bludgeoning and cold damage increase")).toBeUndefined();
    expect(grows("damage increases")).toBeUndefined();
    const same = text.replace("4d6", "2d8");
    const both = (what: string) =>
      readSpellRolls(2, [
        same,
        `${HIGHER} the ${what} by 1d8 for each slot level above 2nd.`,
      ]).damage?.map((d) => d.damageAtSlotLevel?.["3"] ?? d.damageAtSlotLevel?.["2"]);
    expect(both("bludgeoning and cold damage increase")).toEqual(["3d8", "3d8"]);
    expect(both("bludgeoning or cold damage (your choice) increases")).toBeUndefined();
  });

  it("gives the dice without a type when the person picks it", () => {
    expect(
      readSpellRolls(1, [
        "Make a ranged spell attack. On a hit, the target takes 3d8 damage of the type you chose.",
      ]).damage,
    ).toEqual([{ damageAtSlotLevel: { "1": "3d8" } }]);
  });

  it("reads healing", () => {
    expect(
      readSpellRolls(1, [
        "A friend regains a number of hit points equal to 1d8 + your spellcasting ability modifier.",
        "At Higher Levels. When you use a spell slot of 2nd level or higher, the healing increases by 1d8 for each slot level above 1st.",
      ]),
    ).toEqual({ healAtSlotLevel: slots(1, (s) => `${s}d8 + MOD`) });
  });

  it.each([
    ["damage the caster takes", ["You take 4d8 necrotic damage and a friend feels better."]],
    ["damage for each foot moved", ["A goat takes 2d4 piercing damage for every 5 feet it walks."]],
    [
      "damage that comes from something else than the save",
      [
        "Each goat must make a Dexterity saving throw or be stuck.",
        "The glue burns well. A fire deals 2d4 fire damage to whoever is in it.",
      ],
    ],
    [
      "another amount on a later turn",
      [
        "Make a ranged spell attack. On a hit, the target takes 4d4 acid damage immediately and 2d4 acid damage at the end of its next turn.",
      ],
    ],
    [
      "one of several things the spell can do",
      ["Choose one of these effects.", "Thorns. A goat that hits the hedge takes 2d6 cold damage."],
    ],
    [
      "dice that grow in a way that is not understood",
      [
        "A goat takes 2d8 psychic damage on a hit.",
        "At Higher Levels. With a spell slot of 3rd level or higher, the damage increases to 3d8.",
      ],
    ],
    [
      "a first roll that grows while the later ones do not",
      [
        "On a hit, the goat takes 1d12 lightning damage, and 1d12 lightning damage on each of your turns.",
        `${HIGHER} the initial damage increases by 1d12 for each slot level above 2nd.`,
      ],
    ],
  ])("leaves out %s", (_, text) => {
    expect(readSpellRolls(2, text).damage).toBeUndefined();
  });

  it.each([
    "The goat takes fire damage equal to 2d6 + your Wisdom modifier.",
    "The goat takes 2d6 fire damage plus your level.",
    "The goat takes cold or fire damage equal to 2d8.",
    "The shield absorbs 2d6 fire damage.",
    "The caster takes 2d6 necrotic damage.",
    "The goat takes 2d6 fire damage; add 1d6 to the damage if it is made of wood.",
  ])("leaves out an amount it does not read whole: %s", (text) => {
    expect(readSpellRolls(1, [text])).toEqual({});
  });

  it("leaves out healing with a bonus that is not the spellcasting modifier", () => {
    for (const plus of ["+ your Wisdom modifier", "+ your cleric level", "times the slot's level"])
      expect(readSpellRolls(1, [`A goat regains hit points equal to 1d8 ${plus}.`])).toEqual({});
  });

  it.each([
    "the number of dice rolled increases by one for each slot level above 1st.",
    "you roll one additional damage die for each slot level above 1st.",
    "the damage is doubled.",
    "the damage increases by 1d6 for each slot level above 1st, up to a maximum of five dice.",
  ])("leaves out damage that grows in other words: %s", (grows) => {
    const text = ["The goat takes 1d6 fire damage.", `${HIGHER} ${grows}`];
    expect(readSpellRolls(1, text).damage).toBeUndefined();
  });

  it("gives no attack and no save that the spell does not ask for", () => {
    for (const text of [
      "Whenever a creature makes a ranged spell attack against you, it sneezes.",
      "The goat makes its Wisdom saving throws with advantage.",
      "A goat in the area must make a Constitution saving throw to maintain its concentration.",
    ])
      expect(readSpellRolls(1, [text])).toEqual({});
  });

  it("says half only of the save that comes with the damage", () => {
    const first =
      "The goat must make a Strength saving throw. On a failed save, it takes 2d6 cold damage.";
    const success = (then: string) => readSpellRolls(2, [first, then]).dc?.dcSuccess;
    expect(success("On a successful save, it takes half as much damage.")).toBe("half");
    expect(
      success(
        "Later it must make a Strength saving throw. It takes 2d6 cold damage on a failed save, or half as much damage on a successful one.",
      ),
    ).toBeUndefined();
    expect(success("You take half damage from its attacks.")).toBeUndefined();
  });

  it("merges two printings of a spell when only one has its rolls read", () => {
    const element = (id: string, stop: string) => `
      <element name="Pop" type="Spell" source="Book ${id}" id="ID_TEST_SPELL_${id}">
        <supports>Wizard</supports>
        <description><p>The goat must succeed on a Dexterity saving throw or take 1d6 force damage${stop} This spell's damage increases by 1d6 when you reach 5th level (2d6), 11th level (3d6), and 17th level (4d6).</p></description>
        <setters><set name="level">0</set><set name="school">Evocation</set></setters>
      </element>`;
    for (const stops of [
      ["", "."],
      [".", ""],
    ]) {
      const body = stops.map((stop, i) => element(`POP_${i}`, stop)).join("");
      const { entries } = parseAurora([`<elements><info><name>T</name></info>${body}</elements>`], {
        packId: "imp1",
        index: srd51Index,
        nameOf: (id) => id,
      });
      const spells = entries.filter((e) => e.kind === "spell");
      expect(spells).toHaveLength(1);
      expect(spells[0]?.data).toMatchObject({ dc: { dcType: { index: "dex" } } });
      expect(spells[0]?.data.damage).toHaveLength(1);
    }
  });

  it("gives nothing for a creature that is summoned", () => {
    expect(
      readSpellRolls(2, [
        "A goat appears. It uses the stat block below.",
        "Its horns need a Strength saving throw: the target must make a Strength saving throw or take 2d6 piercing damage.",
      ]),
    ).toEqual({});
  });

  it("gives no save when there are two, or when it is a bonus to one", () => {
    const save = (text: string) => readSpellRolls(1, [text]).dc;
    expect(
      save("The goat must make a Strength saving throw. Then it must make a Wisdom saving throw."),
    ).toBeUndefined();
    expect(
      save("The goat must succeed on a Strength or Dexterity saving throw or fall."),
    ).toBeUndefined();
    expect(save("The goat has advantage on Dexterity saving throws.")).toBeUndefined();
    expect(
      save("When the goat makes a Dexterity saving throw, it rolls twice and smiles."),
    ).toBeUndefined();
    expect(
      save("An effect that allows it to make a Dexterity saving throw does no damage."),
    ).toBeUndefined();
  });

  it("is put in the spells of a pack", () => {
    const element = (name: string, supports: string) => `
      <element name="${name}" type="Spell" source="Test Book" id="ID_TEST_SPELL_${name.toUpperCase()}">
        <supports>${supports}</supports>
        <description><p>Make a melee spell attack. On a hit, the target takes 2d6 cold damage.</p>
          <p class="indent"><b><i>At Higher Levels.</i></b>When you cast it with a spell slot of 2nd level or higher, the damage increases by 1d6 for each slot level above 1st.</p></description>
        <setters><set name="level">1</set><set name="school">Evocation</set></setters>
      </element>`;
    const result = parseAurora(
      [
        `<elements><info><name>T</name></info>${element("Brr", "Wizard")}${element("Mind", "Psionic Disciplines")}</elements>`,
      ],
      { packId: "imp1", index: srd51Index, nameOf: (id) => id },
    );
    const data = (slug: string) => result.entries.find((e) => e.id === `imp1:spell/${slug}`)?.data;
    expect(data("brr")).toMatchObject({
      level: 1,
      attackType: "melee",
      damage: [{ damageType: { index: "cold" }, damageAtSlotLevel: { "1": "2d6", "9": "10d6" } }],
    });
    expect(data("mind")).not.toHaveProperty("damage");
  });
});
