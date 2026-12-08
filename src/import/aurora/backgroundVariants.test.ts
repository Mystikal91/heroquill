// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { parsePack } from "../../data/schema";
import { createCharacter } from "../../engine/character";
import { deriveSheet, indexPacks } from "../../engine/derive";
import { srd51Index, srd51Packs } from "../../test/srd51";
import { nameOf } from "./corpusSuite";
import { parseAurora } from "./index";

const FILE = `<?xml version="1.0" encoding="UTF-8"?><elements>
  <element name="Watch" type="Background" source="Test Book" id="ID_T_WATCH">
    <rules><select type="Background Variant" name="v" supports="Watch Variant" optional="true" /></rules>
  </element>
  <element name="Variant Watch: Sleuth" type="Background Variant" source="Test Book" id="ID_T_SLEUTH">
    <supports>Watch Variant</supports>
    <description><p>You solve crimes.</p></description>
    <rules>
      <grant type="Proficiency" id="ID_PROFICIENCY_SKILL_INVESTIGATION" />
      <grant type="Background Feature" id="ID_T_EYE" />
    </rules>
  </element>
  <element name="Feature: Keen Eye" type="Background Feature" source="Test Book" id="ID_T_EYE">
    <description><p>You see it.</p></description>
  </element>
  <element name="Flier" type="Race" source="Test Book" id="ID_T_FLIER">
    <rules><stat name="innate speed:fly" value="30" bonus="base" equipped="![armor:medium], ![armor:heavy]" /></rules>
  </element>
</elements>`;

const result = parseAurora([FILE], { packId: "imp1", index: srd51Index, nameOf: nameOf() });
const index = indexPacks(
  ...srd51Packs,
  parsePack({
    manifest: { id: "imp1", ruleset: "custom", version: "1", license: "x", attribution: "x" },
    entries: result.entries,
  }),
);
const variant = "imp1:option/variant-watch-sleuth";

describe("the variants of a background", () => {
  const proficient = (background: string) => {
    const c = createCharacter("srd51");
    c.choices.background = background;
    c.options = [variant];
    return deriveSheet(c, index).proficiencies.skill.includes("investigation");
  };

  it("is an option of its background, with the words of the feature it grants", () => {
    expect(index.get(variant)?.data.backgroundVariant).toBe("imp1:background/watch");
    expect(result.strings[`${variant}.name`]).toBe("Sleuth");
    expect(result.strings[`${variant}.desc`]).toContain("You see it.");
  });

  it("works only with that background", () => {
    expect(proficient("imp1:background/watch")).toBe(true);
    expect(proficient("srd51:background/acolyte")).toBe(false);
  });
});

describe("flight without medium or heavy armor", () => {
  it("is read from Aurora", () => {
    expect(index.get("imp1:species/flier")?.effects).toContainEqual({
      type: "movement",
      mode: "fly",
      feet: 30,
      when: "lightOrNoArmor",
    });
  });
});
