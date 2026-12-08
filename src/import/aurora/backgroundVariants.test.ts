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
    <rules>
      <select type="Background Variant" name="v" supports="Watch Variant" optional="true" />
      <grant type="Background Feature" id="ID_T_PRIVILEGE" requirements="!ID_T_EYE,!ID_T_BAD" />
      <select type="Background Feature" name="Variant Feature" supports="Background Feature, Watch || Optional Background Feature" optional="true" />
      <select type="Proficiency" name="Tool" supports="Artisan tools" requirements="!ID_T_SLEUTH" />
    </rules>
  </element>
  <element name="Feature: Privilege" type="Background Feature" source="Test Book" id="ID_T_PRIVILEGE">
    <supports>Background Feature, Watch</supports>
    <description><p>Doors open.</p></description>
  </element>
  <element name="Variant Feature: Bad Name" type="Background Feature" source="Test Book" id="ID_T_BAD">
    <supports>Background Feature, Watch</supports>
    <description><p>They know you.</p></description>
  </element>
  <element name="Homeland" type="Background Feature" source="Test Book" id="ID_T_HOME">
    <supports>Background Feature, Watch</supports>
  </element>
  <element name="Navigator Option" type="Background Feature" source="Test Book" id="ID_T_NAV">
    <supports>Sleuth Option</supports>
    <rules><grant type="Proficiency" id="ID_PROFICIENCY_TOOL_PROFICIENCY_NAVIGATORS_TOOLS" /></rules>
  </element>
  <element name="Variant Watch: Sleuth" type="Background Variant" source="Test Book" id="ID_T_SLEUTH">
    <supports>Watch Variant</supports>
    <description><p>You solve crimes.</p></description>
    <rules>
      <grant type="Proficiency" id="ID_PROFICIENCY_SKILL_INVESTIGATION" />
      <grant type="Background Feature" id="ID_T_EYE" />
      <select type="Background Feature" name="Sleuth Option" supports="Sleuth Option" />
    </rules>
  </element>
  <element name="Feature: Keen Eye" type="Background Feature" source="Test Book" id="ID_T_EYE">
    <description><p>You see it.</p></description>
  </element>
  <element name="Custom" type="Background" source="Test Book" id="ID_T_CUSTOM">
    <rules><select type="Background Feature" name="Feature" supports="Background Feature" /></rules>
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

  it("shows the feature it grants in place of the background's own", () => {
    expect(result.strings[`${variant}.featureName`]).toBe("Keen Eye");
    expect(result.strings["imp1:background/watch.featureName"]).toBe("Privilege");
  });

  it("makes a feature the background offers in place of its own an option of it", () => {
    const bad = index.get("imp1:option/variant-feature-bad-name");
    expect(bad?.data).toMatchObject({
      backgroundFeature: true,
      background: "imp1:background/watch",
    });
    expect(result.strings["imp1:option/variant-feature-bad-name.name"]).toBe("Bad Name");
    expect(index.has("imp1:option/feature-privilege")).toBe(false);
    // Offered too, but the background's own does not give way to it: it stands in for nothing.
    expect(index.has("imp1:option/homeland")).toBe(false);
    expect(JSON.stringify(index.get(variant)?.effects)).not.toContain("keen-eye");
  });

  it("does not ask a custom background to pick a feature that stands in for another's", () => {
    const custom = index.get("imp1:background/custom");
    expect(JSON.stringify(custom?.effects)).not.toContain("imp1:option/");
  });

  it("offers what the variant asks to pick", () => {
    const pick = JSON.stringify(index.get(variant)?.effects);
    expect(pick).toContain("imp1:trait/navigator-option");
    expect(index.get("imp1:trait/navigator-option")?.effects).toContainEqual(
      expect.objectContaining({ type: "proficiency" }),
    );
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
