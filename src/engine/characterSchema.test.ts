import { describe, expect, it } from "vitest";
import { createCharacter } from "./character";
import { CharacterParseError, parseCharacter } from "./characterSchema";

describe("parseCharacter", () => {
  it("accepts a character and returns an equal copy", () => {
    const c = createCharacter("srd51");
    c.name = "Elowen";
    c.choices.species = "srd51:species/elf";
    c.classes = [{ classId: "srd51:class/wizard", level: 3, hpRolls: [0, 4, 5] }];
    c.inventory = [{ itemId: "srd51:item/dagger", quantity: 2, equipped: true }];
    c.overrides.ac = 15;
    expect(parseCharacter(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });

  it("turns the bundles of ammunition of version 6 into pieces", () => {
    const line = (itemId: string, quantity: number) => ({ itemId, quantity, equipped: false });
    const v6 = {
      ...createCharacter("srd52"),
      schemaVersion: 6,
      inventory: [
        line("srd52:item/arrows", 2),
        line("srd51:item/blowgun-needle", 1),
        line("srd52:item/bullets-firearm", 3),
        // up to 1.26 the inventory held pieces: a count of a whole bundle or more is left as it is
        line("srd51:item/crossbow-bolt", 20),
        line("srd51:item/arrow", 25),
        line("srd51:item/sling-bullet", 21),
        line("srd52:item/torch", 10),
        { ...line("srd52:item/arrows", 3), custom: { name: "Arrows" } },
      ],
    };
    expect(parseCharacter(JSON.parse(JSON.stringify(v6))).inventory.map((i) => i.quantity)).toEqual(
      [40, 50, 30, 20, 25, 21, 10, 3],
    );
  });

  it("keeps the deity the player picked", () => {
    const c = createCharacter("srd51");
    c.story.deity = "imp1:deity/auril";
    expect(parseCharacter(JSON.parse(JSON.stringify(c))).story.deity).toBe("imp1:deity/auril");
  });

  it.each([
    ["a non-object", 42],
    ["a missing schemaVersion", { ...createCharacter("srd51"), schemaVersion: undefined }],
    ["a newer schemaVersion", { ...createCharacter("srd51"), schemaVersion: 99 }],
    ["an unknown ruleset", { ...createCharacter("srd51"), ruleset: "dnd35" }],
    [
      "a level above 20",
      { ...createCharacter("srd51"), classes: [{ classId: "x:class/y", level: 21 }] },
    ],
    ["a non-numeric ability score", { ...createCharacter("srd51"), abilityBase: { str: "10" } }],
    ["an empty id", { ...createCharacter("srd51"), id: "" }],
  ])("rejects %s", (_label, input) => {
    expect(() => parseCharacter(input)).toThrow(CharacterParseError);
  });
});
