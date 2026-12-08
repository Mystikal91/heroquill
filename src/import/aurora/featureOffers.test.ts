// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { parsePack } from "../../data/schema";
import { createCharacter } from "../../engine/character";
import { deriveSheet, indexPacks } from "../../engine/derive";
import { srd51Index, srd51Packs } from "../../test/srd51";
import { nameOf } from "./corpusSuite";
import { parseAurora } from "./index";

const option = (name: string, id: string, supports: string) => `
  <element name="${name}" type="Archetype Feature" source="Test Book" id="${id}">
    <supports>${supports}</supports>
  </element>`;

const FILE = `<?xml version="1.0" encoding="UTF-8"?><elements>
  <element name="Tactician" type="Archetype" source="Test Book" id="ID_T_ARCH">
    <supports>Martial Archetype</supports>
    <rules><grant type="Archetype Feature" id="ID_T_TACTICS" level="3" /></rules>
  </element>
  <element name="Tactics" type="Archetype Feature" source="Test Book" id="ID_T_TACTICS">
    <rules>
      <select type="Archetype Feature" name="Tactics (3)" supports="Tactic" number="2" />
      <select type="Archetype Feature" name="Tactics (7)" supports="(Tactic||Old Tactic)" level="7" />
      <select type="Archetype Feature" name="Leap" supports="Leap" default="ID_T_LEAP" level="10" />
    </rules>
  </element>
  ${option("Trip", "ID_T_TRIP", "Tactic")}
  ${option("Feint", "ID_T_FEINT", "Tactic")}
  ${option("Parry", "ID_T_PARRY", "Tactic")}
  ${option("Great Leap", "ID_T_LEAP", "Leap")}
</elements>`;

describe("the lists of features a class feature asks to pick from", () => {
  const result = parseAurora([FILE], { packId: "imp1", index: srd51Index, nameOf: nameOf() });
  const pack = parsePack({
    manifest: { id: "imp1", ruleset: "custom", version: "1", license: "x", attribution: "x" },
    entries: result.entries,
  });
  const index = indexPacks(...srd51Packs, pack);
  const at = (level: number) => {
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/fighter", level, subclassId: "imp1:subclass/tactician" }];
    const sheet = deriveSheet(c, index);
    return {
      picks: sheet.choices
        .filter((p) => p.source === "imp1:feature/tactics")
        .map((p) => [p.choose, p.options.length]),
      traits: JSON.stringify(sheet.traits),
    };
  };

  it("offers each at the level it comes", () => {
    expect(at(3).picks).toEqual([[2, 3]]);
    expect(at(7).picks).toEqual([
      [2, 3],
      [1, 3],
    ]);
  });

  it("makes a species wait for the level of a later pick", () => {
    const hybrid = parseAurora(
      [
        `<?xml version="1.0" encoding="UTF-8"?><elements>
  <element name="Hybrid" type="Race" source="Test Book" id="ID_T_RACE">
    <rules><select type="Racial Trait" supports="Graft,(1||5)" level="5" /></rules>
  </element>
  <element name="Claw" type="Racial Trait" source="Test Book" id="ID_T_CLAW">
    <supports>Graft, 1</supports>
  </element>
  <element name="Spit" type="Racial Trait" source="Test Book" id="ID_T_SPIT">
    <supports>Graft, 5</supports>
  </element>
</elements>`,
      ],
      { packId: "imp1", index: srd51Index, nameOf: nameOf() },
    );
    const grafted = indexPacks(
      ...srd51Packs,
      parsePack({
        manifest: { id: "imp1", ruleset: "custom", version: "1", license: "x", attribution: "x" },
        entries: hybrid.entries,
      }),
    );
    const asked = (level: number) => {
      const c = createCharacter("srd51");
      c.choices.species = "imp1:species/hybrid";
      c.classes = [{ classId: "srd51:class/fighter", level }];
      return deriveSheet(c, grafted)
        .choices.filter((p) => p.source === "imp1:species/hybrid")
        .map((p) => p.options.length);
    };
    expect(asked(4)).toEqual([]);
    expect(asked(5)).toEqual([2]);
  });

  // TEMPORARY, with INFUSIONS_AT_18 in classes.ts.
  it("moves the Artificer's 16th level infusions to the 18th", () => {
    const aid = "ID_WOTC_TCOE_CLASS_FEATURE_ARTIFICER_INFUSE_ITEM";
    const infusions = parseAurora(
      [FILE.replaceAll("ID_T_TACTICS", aid).replace('level="7"', 'level="16"')],
      { packId: "imp1", index: srd51Index, nameOf: nameOf() },
    );
    const written = JSON.stringify(infusions.entries);
    expect(written).toContain("[level:fighter:18]");
    expect(written).not.toContain("[level:fighter:16]");
  });

  it("gives the default of a list of one, at its level", () => {
    expect(at(9).traits).not.toContain("great-leap");
    expect(at(10).traits).toContain("great-leap");
  });
});
