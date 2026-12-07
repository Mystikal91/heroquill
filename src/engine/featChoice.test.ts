import { describe, expect, it } from "vitest";
import type { Entry } from "../data/schema";
import { srd51Index } from "../test/srd51";
import { bothIndex } from "../test/srd52";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";

const feat = (slug: string, effects: Entry["effects"] = []): Entry => ({
  id: `test:feat/${slug}`,
  kind: "feat",
  effects,
  data: {},
});

const custom: Entry = {
  id: "test:species/custom",
  kind: "species",
  effects: [{ type: "choice", id: "feat", choose: 1, grants: "feat", from: [] }],
  data: { speed: 30, size: "medium" },
};

const index = new Map([
  ...srd51Index,
  [custom.id, custom],
  ["test:feat/tough", feat("tough")],
  ["test:feat/sharp", feat("sharp", [{ type: "abilityBonus", ability: "int", value: 1 }])],
  [
    "test:species/gifted",
    {
      id: "test:species/gifted",
      kind: "species",
      effects: [{ type: "trait", id: "test:feat/tough" }],
      data: { speed: 30, size: "medium" },
    } satisfies Entry,
  ],
]);

function make(species: string) {
  const c = createCharacter("srd51");
  c.choices.species = species;
  c.classes = [{ classId: "srd51:class/fighter", level: 1 }];
  return c;
}

describe("prerequisites of a feat taken at an ability score improvement", () => {
  const grappler = (str: number, dex: number) => {
    const c = createCharacter("srd52");
    c.choices.species = "srd52:species/human";
    c.classes = [{ classId: "srd52:class/fighter", level: 4 }];
    c.abilityBase = { str, dex, con: 10, int: 10, wis: 10, cha: 10 };
    c.feats = ["srd52:feat/grappler"];
    return deriveSheet(c, bothIndex);
  };
  const scoreWarnings = (sheet: ReturnType<typeof deriveSheet>) =>
    sheet.warnings.filter((w) => w.code.startsWith("featPrerequisite"));

  it("derives the sheet of a 2024 character whose feat asks for a level as well as a score", () => {
    const sheet = grappler(13, 8);
    expect(sheet.feats).toContain("srd52:feat/grappler");
    expect(scoreWarnings(sheet)).toEqual([]);
  });

  it("takes the 2024 Grappler's Strength or Dexterity 13 as an or", () => {
    expect(scoreWarnings(grappler(8, 13))).toEqual([]);
    expect(scoreWarnings(grappler(8, 8))).toEqual([
      {
        code: "featPrerequisiteEither",
        params: {
          feat: "srd52:feat/grappler",
          ability: "str",
          minimum: 13,
          otherAbility: "dex",
          otherMinimum: 13,
        },
      },
    ]);
  });

  it("reads a book's requirement over its list of scores, which cannot say or", () => {
    // As the Aurora importer writes Ritual Caster: the list has both scores, the requirement says either.
    const ritual: Entry = {
      ...feat("ritual-caster"),
      data: {
        prerequisites: [
          { ability: "int", minimum: 13 },
          { ability: "wis", minimum: 13 },
        ],
        requires: "[int:13]||[wis:13]",
      },
    };
    const index = new Map([...srd51Index, [ritual.id, ritual]]);
    const c = createCharacter("srd51");
    c.choices.species = "srd51:species/human";
    c.classes = [{ classId: "srd51:class/fighter", level: 4 }];
    c.abilityBase = { str: 10, dex: 10, con: 10, int: 8, wis: 14, cha: 10 };
    c.feats = [ritual.id];
    expect(scoreWarnings(deriveSheet(c, index))).toEqual([]);
  });
});

describe("feats given by a species", () => {
  it("offers every feat when the choice lists none, and applies the one picked", () => {
    const c = make("test:species/custom");
    const before = deriveSheet(c, index);
    expect(before.choices[0]?.options.sort()).toEqual(["test:feat/sharp", "test:feat/tough"]);
    expect(before.choices[0]?.remaining).toBe(1);
    expect(before.feats).toEqual([]);

    c.selections["test:species/custom/feat"] = ["test:feat/sharp"];
    const sheet = deriveSheet(c, index);
    expect(sheet.feats).toEqual(["test:feat/sharp"]);
    expect(sheet.traits).not.toContain("test:feat/sharp");
    expect(sheet.abilities.int.bonus).toBe(1);
    expect(sheet.warnings).toEqual([]);
  });

  it("rejects something that is not a feat", () => {
    const c = make("test:species/custom");
    c.selections["test:species/custom/feat"] = ["srd51:class/fighter"];
    expect(deriveSheet(c, index).warnings.map((w) => w.code)).toContain("invalidChoice");
  });

  it("lists a feat that is simply granted with the feats, not with the traits", () => {
    const sheet = deriveSheet(make("test:species/gifted"), index);
    expect(sheet.feats).toEqual(["test:feat/tough"]);
    expect(sheet.traits).not.toContain("test:feat/tough");
  });
});
