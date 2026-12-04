import { describe, expect, it } from "vitest";
import type { Entry } from "../data/schema";
import { srd51Index } from "../test/srd51";
import { bothIndex } from "../test/srd52";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";
import { ORIGIN_LANGUAGES_SOURCE } from "./originLanguages";

const KEY = `${ORIGIN_LANGUAGES_SOURCE}/standard`;

describe("the languages of a 2024 character", () => {
  it("are Common and two Standard languages, whatever the species", () => {
    for (const species of ["human", "elf", "orc", "goliath"]) {
      const c = createCharacter("srd52");
      c.choices.species = `srd52:species/${species}`;
      const sheet = deriveSheet(c, bothIndex);
      expect(sheet.proficiencies.language).toEqual(["common"]);
      const choice = sheet.choices.find((ch) => ch.source === ORIGIN_LANGUAGES_SOURCE);
      expect(choice).toMatchObject({ choose: 2, remaining: 2 });
      // The Standard Languages table of SRD 5.2.1, Draconic included; no rare language, no Common again.
      expect([...(choice?.options ?? [])].sort()).toEqual([
        "common-sign-language",
        "draconic",
        "dwarvish",
        "elvish",
        "giant",
        "gnomish",
        "goblin",
        "halfling",
        "orc",
      ]);
    }
  });

  it("does not offer the Standard languages of a setting book", () => {
    const kender: Entry = {
      id: "imp1:language/kenderspeak",
      kind: "language",
      effects: [],
      data: { type: "standard" },
    };
    const c = createCharacter("srd52");
    c.choices.species = "srd52:species/human";
    const sheet = deriveSheet(c, new Map([...bothIndex, [kender.id, kender]]));
    const choice = sheet.choices.find((ch) => ch.source === ORIGIN_LANGUAGES_SOURCE);
    expect(choice?.options).not.toContain("kenderspeak");
  });

  it("takes the two languages picked", () => {
    const c = createCharacter("srd52");
    c.choices.species = "srd52:species/dwarf";
    c.selections[KEY] = ["dwarvish", "giant"];
    expect(deriveSheet(c, bothIndex).proficiencies.language.sort()).toEqual([
      "common",
      "dwarvish",
      "giant",
    ]);
  });

  it("leaves a species that gives languages of its own as it is", () => {
    const c = createCharacter("srd52");
    c.choices.species = "srd51:species/dwarf";
    const sheet = deriveSheet(c, bothIndex);
    expect(sheet.proficiencies.language.sort()).toEqual(["common", "dwarvish"]);
    expect(sheet.choices.some((ch) => ch.source === ORIGIN_LANGUAGES_SOURCE)).toBe(false);

    // An Aurora race of 2024 writes the rule itself, behind a requirement.
    const race: Entry = {
      id: "imp1:species/folk",
      kind: "species",
      effects: [
        {
          type: "when",
          requires: "!ID_WOTC_TCOE_OPTION_CUSTOMIZED_LANGUAGE",
          effects: [
            { type: "proficiency", category: "language", target: "common" },
            { type: "choice", id: "c1", choose: 2, grants: "language", from: [] },
          ],
        },
      ],
      data: {},
    } as Entry;
    const all = new Map([...bothIndex, [race.id, race]]);
    const d = createCharacter("srd52");
    d.choices.species = race.id;
    const languageChoices = deriveSheet(d, all).choices.filter((ch) => ch.grants === "language");
    expect(languageChoices).toHaveLength(1);
    expect(languageChoices[0]?.source).toBe(race.id);
  });

  it("are not a rule of the 2014 characters", () => {
    const c = createCharacter("srd51");
    c.choices.species = "srd51:species/dwarf";
    expect(
      deriveSheet(c, srd51Index).choices.some((ch) => ch.source === ORIGIN_LANGUAGES_SOURCE),
    ).toBe(false);
  });
});
