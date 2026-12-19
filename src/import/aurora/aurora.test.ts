// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { itemData } from "../../data/items";
import { classData, subclassData } from "../../data/progression";
import { type Entry, parsePack } from "../../data/schema";
import { createCharacter } from "../../engine/character";
import { collectEffects } from "../../engine/choices";
import { deriveSheet, indexPacks } from "../../engine/derive";
import { plainEffects } from "../../engine/requirements";
import { offeredIn } from "../../engine/rulesets";
import { SRD51_FILES, loadSrd51Strings, srd51Index, srd51Packs } from "../../test/srd51";
import { srd52Packs } from "../../test/srd52";
import { FEATURE_WEAPONS } from "./featureWeapons";
import { AuroraParseError, type AuroraResult, parseAurora, slugify } from "./index";
import { healingDice } from "./items";
import { requirementsMet } from "./rules";

// Invented content in the shape of an Aurora file; nothing here comes from a real book.
const wrap = (body: string, title = "Test Set") =>
  `<?xml version="1.0" encoding="utf-8" ?><elements><info><name>${title}</name></info>${body}</elements>`;

const SPELLS = wrap(`
  <element name="Glimmer" type="Spell" source="Test Book" id="ID_TEST_SPELL_GLIMMER">
    <supports>Wizard, Artificer</supports>
    <description>
      <p>A small light appears at a point you choose.</p>
      <p class="indent"><b><i>At Higher Levels.</i></b> The light grows brighter.</p>
    </description>
    <setters>
      <set name="level">1</set>
      <set name="school">Evocation</set>
      <set name="time">1 action</set>
      <set name="duration">1 minute</set>
      <set name="range">30 feet</set>
      <set name="hasVerbalComponent">true</set>
      <set name="hasSomaticComponent">false</set>
      <set name="hasMaterialComponent">true</set>
      <set name="materialComponent">a firefly</set>
      <set name="isConcentration">true</set>
      <set name="isRitual">false</set>
    </setters>
  </element>
  <element name="Glimmer" type="Spell" source="Test Book" id="ID_TEST_SPELL_GLIMMER_2">
    <supports>Cleric</supports>
    <description><p>Another one with the same name.</p></description>
    <setters><set name="level">0</set><set name="school">Divination</set></setters>
  </element>
  <element name="Mystery" type="Vehicle" source="Test Book" id="ID_TEST_VEHICLE">
    <description><p>Not supported.</p></description>
  </element>
  <element name="Test Book" type="Source" source="Internal" id="ID_TEST_SOURCE" />
  <element name="Test Flag" type="Grants" source="Internal" id="ID_TEST_FLAG" />`);

const ITEMS = wrap(`
  <element name="Test Spear" type="Weapon" source="Test Book" id="ID_TEST_WEAPON_SPEAR">
    <supports>ID_INTERNAL_WEAPON_CATEGORY_SIMPLE_MELEE, ID_INTERNAL_DAMAGE_TYPE_PIERCING, ID_INTERNAL_WEAPON_PROPERTY_THROWN, ID_INTERNAL_WEAPON_PROPERTY_VERSATILE</supports>
    <description><p></p></description>
    <setters>
      <set name="cost" currency="gp">1</set>
      <set name="weight" lb="3">3 lb.</set>
      <set name="damage" type="piercing">1d6</set>
      <set name="versatile">1d8</set>
      <set name="range">20/60</set>
    </setters>
  </element>
  <element name="Test Bow" type="Weapon" source="Test Book" id="ID_TEST_WEAPON_BOW">
    <supports>ID_INTERNAL_WEAPON_CATEGORY_MARTIAL_RANGED, ID_INTERNAL_WEAPON_PROPERTY_AMMUNITION, ID_INTERNAL_WEAPON_PROPERTY_TWOHANDED</supports>
    <description><p>A bow.</p></description>
    <setters>
      <set name="cost" currency="pp">2</set>
      <set name="weight" lb="2">2 lb.</set>
      <set name="damage" type="piercing">1d8</set>
      <set name="range">150/600</set>
    </setters>
  </element>
  <element name="Test Mail" type="Armor" source="Test Book" id="ID_TEST_ARMOR_MAIL">
    <supports>ID_INTERNAL_ARMOR_GROUP_MEDIUM</supports>
    <description><p>Rings on leather.</p></description>
    <setters>
      <set name="cost" currency="gp">40</set>
      <set name="weight" lb="20">20 lb.</set>
      <set name="armor">Medium</set>
      <set name="armorClass">13 + Dex modifier (max 2)</set>
      <set name="stealth">Disadvantage</set>
      <set name="strength">13</set>
    </setters>
  </element>
  <element name="Test Plate" type="Armor" source="Test Book" id="ID_TEST_ARMOR_PLATE">
    <supports>ID_INTERNAL_ARMOR_GROUP_HEAVY</supports>
    <description><p></p></description>
    <setters>
      <set name="cost" currency="gp">1,500</set>
      <set name="armor">Heavy</set>
      <set name="armorClass">18</set>
    </setters>
  </element>
  <element name="Rope Thing" type="Item" source="Test Book" id="ID_TEST_ITEM_ROPE">
    <description><p>Fifty feet of it.</p></description>
    <setters>
      <set name="category">Adventuring Gear</set>
      <set name="cost" currency="ep">1</set>
      <set name="weight" lb="10">10 lb.</set>
    </setters>
  </element>
  <element name="Old Tongue" type="Language" source="Test Book" id="ID_TEST_LANGUAGE_OLD">
    <supports>Exotic</supports>
    <description><p>Spoken by the long gone.</p></description>
    <setters><set name="speakers">Scholars</set><set name="script">Runic</set></setters>
  </element>`);

const PEOPLE = wrap(`
  <element name="Lighthouse Keeper" type="Background" source="Test Book" id="ID_T_BG">
    <description><p>You tended a light.</p></description>
    <rules>
      <grant type="Proficiency" id="ID_PROFICIENCY_SKILL_PERCEPTION" />
      <grant type="Proficiency" id="ID_PROFICIENCY_SKILL_SURVIVAL" />
      <select type="Language" name="Language" number="1" supports="Standard||Exotic" />
      <grant type="Background Feature" id="ID_T_BG_FEATURE" requirements="!ID_X" />
      <select type="List" name="Personality Trait" number="2">
        <item id="1">I count everything.</item>
        <item id="2">I whistle.</item>
      </select>
      <select type="List" name="Ideal"><item id="1">Duty. Keep the light.</item></select>
    </rules>
  </element>
  <element name="Feature: Beacon Network" type="Background Feature" source="Test Book" id="ID_T_BG_FEATURE">
    <description><p>Keepers help you.</p></description>
  </element>

  <element name="Dwarf" type="Race" source="Test Book" id="ID_T_DWARF">
    <description><p>Already in the app.</p></description>
    <rules><stat name="constitution" value="2" /></rules>
  </element>
  <element name="Mountain Test Dwarf" type="Sub Race" source="Test Book" id="ID_T_MD">
    <supports>Dwarf</supports>
    <description><p>Tough.</p></description>
    <rules><stat name="strength" value="2" /></rules>
  </element>
  <element name="Sandfolk" type="Race" source="Test Book" id="ID_T_SANDFOLK">
    <description><p>Desert people.</p></description>
    <rules>
      <stat name="constitution" value="2" />
      <stat name="innate speed" value="35" bonus="base" />
      <grant type="Size" id="ID_SIZE_SMALL" />
      <grant type="Vision" id="ID_VISION_DARKVISION" />
      <grant type="Language" id="ID_LANGUAGE_COMMON" />
      <grant type="Racial Trait" id="ID_T_TRAIT_HEAT" />
      <select type="Sub Race" name="Clan" supports="Sandfolk" />
      <select type="Racial Trait" name="Gift" supports="Sandfolk Gift" number="1" />
    </rules>
  </element>
  <element name="Heat Resistance" type="Racial Trait" source="Test Book" id="ID_T_TRAIT_HEAT">
    <description><p>You shrug off heat.</p></description>
    <rules><grant type="Proficiency" id="ID_PROFICIENCY_SKILL_SURVIVAL" /></rules>
  </element>
  <element name="Dune Clan" type="Sub Race" source="Test Book" id="ID_T_SUB">
    <supports>Sandfolk</supports>
    <description><p>Of the dunes.</p></description>
    <rules>
      <stat name="wisdom" value="1" />
      <grant type="Racial Trait" id="ID_T_TRAIT_SAND" />
    </rules>
  </element>
  <element name="Sand Step" type="Racial Trait" source="Test Book" id="ID_T_TRAIT_SAND">
    <description><p>You walk on sand.</p></description>
  </element>
  <element name="Gift of Salt" type="Racial Trait" source="Test Book" id="ID_T_GIFT_SALT">
    <supports>Sandfolk Gift</supports>
    <description><p>Salt.</p></description>
  </element>
  <element name="Gift of Wind" type="Racial Trait" source="Test Book" id="ID_T_GIFT_WIND">
    <supports>Sandfolk Gift</supports>
    <description><p>Wind.</p></description>
  </element>

  <element name="Lucky Star" type="Feat" source="Test Book" id="ID_T_FEAT">
    <requirements>[dex:13]</requirements>
    <description><p>Fortune favors you.</p></description>
    <rules>
      <stat name="strength" value="1" />
      <select type="Ability Score Improvement" name="Lucky" supports="ID_T_ASI_DEXTERITY|ID_T_ASI_WISDOM" />
    </rules>
  </element>`);

const CLASSES = wrap(`
  <element name="Tinkerer" type="Class" source="Test Book" id="ID_T_CLASS">
    <description><p>A maker of clever things.</p></description>
    <setters><set name="hd">d8</set></setters>
    <rules>
      <grant type="Proficiency" id="ID_PROFICIENCY_ARMOR_PROFICIENCY_LIGHT" requirements="!ID_T_MULTICLASS" />
      <grant type="Proficiency" id="ID_PROFICIENCY_SAVINGTHROW_INTELLIGENCE" requirements="!ID_T_MULTICLASS" />
      <select type="Proficiency" name="Skill" supports="Skill,Tinkerer" number="2" requirements="!ID_T_MULTICLASS" />
      <grant type="Class Feature" id="ID_T_SPELLCASTING" level="1" />
      <grant type="Class Feature" id="ID_T_GADGETS" level="2" />
      <grant type="Class Feature" id="ID_T_PATH" level="3" />
      <grant type="Class Feature" id="ID_T_ASI" level="4" />
    </rules>
    <multiclass id="ID_T_MULTICLASS">
      <prerequisite>Intelligence 13</prerequisite>
      <requirements>[int:13]</requirements>
      <rules>
        <grant type="Grants" id="ID_INTERNAL_GRANT_MULTICLASS" />
        <grant type="Proficiency" id="ID_PROFICIENCY_ARMOR_PROFICIENCY_LIGHT" />
      </rules>
    </multiclass>
  </element>
  <element name="Spellcasting" type="Class Feature" source="Test Book" id="ID_T_SPELLCASTING">
    <description><p>You cast spells.</p></description>
    <spellcasting name="Tinkerer" ability="Intelligence" prepare="true"><list known="true">Tinkerer</list></spellcasting>
    <rules>
      <stat name="tinkerer:spellcasting:slots:1" value="2" level="1" />
      <stat name="tinkerer:spellcasting:slots:1" value="1" level="2" />
      <stat name="tinkerer:spellcasting:slots:2" value="2" level="3" />
      <stat name="tinkerer:spellcasting:prepare" value="intelligence:modifier" />
      <stat name="tinkerer:spellcasting:prepare" value="level:tinkerer:half" />
      <select type="Spell" name="Cantrip (Tinkerer)" supports="$(spellcasting:list), 0" level="1" number="2" spellcasting="Tinkerer" />
      <select type="Spell" name="Cantrip (Tinkerer)" supports="$(spellcasting:list), 0" level="4" number="1" spellcasting="Tinkerer" />
    </rules>
  </element>
  <element name="Gadgets" type="Class Feature" source="Test Book" id="ID_T_GADGETS">
    <description><p>You build gadgets.</p></description>
  </element>
  <element name="Tinker Path" type="Class Feature" source="Test Book" id="ID_T_PATH">
    <description><p>Choose a path.</p></description>
    <rules><select type="Archetype" name="Tinker Path" supports="Tinker Path" level="3" /></rules>
  </element>
  <element name="Ability Score Improvement" type="Class Feature" source="Test Book" id="ID_T_ASI">
    <description><p>Improve.</p></description>
    <rules>
      <select type="Class Feature" name="Improvement Option (4)" supports="Improvement Option,Tinkerer,4" level="4" />
      <select type="Class Feature" name="Improvement Option (8)" supports="Improvement Option,Tinkerer,8" level="8" />
    </rules>
  </element>
  <element name="Clockwork" type="Archetype" source="Test Book" id="ID_T_ARCH">
    <supports>Tinker Path</supports>
    <description><p>Gears and springs.</p></description>
    <rules>
      <grant type="Archetype Feature" id="ID_T_ARCH_F1" level="3" />
      <grant type="Archetype Feature" id="ID_T_ARCH_F2" level="7" />
      <grant type="Spell" id="ID_TEST_SPELL_GLIMMER" level="3" />
    </rules>
  </element>
  <element name="Spring Loaded" type="Archetype Feature" source="Test Book" id="ID_T_ARCH_F1">
    <description><p>Boing.</p></description>
  </element>
  <element name="Wound Tight" type="Archetype Feature" source="Test Book" id="ID_T_ARCH_F2">
    <description><p>Tick.</p></description>
  </element>`);

/** The app's own entries and names, as the reader needs them. */
const names = new Map<string, string>();
for (const file of SRD51_FILES) {
  const strings = loadSrd51Strings(file);
  for (const id of srd51Index.keys()) {
    const slug = id.split("/")[1];
    const name = strings[`${slug}.name`];
    if (name && id.includes(`:${file.replace(/s$/, "").replace("ie", "y")}/`)) names.set(id, name);
  }
}
for (const [id, entry] of srd51Index) {
  if (!names.has(id)) {
    const strings = SRD51_FILES.map(loadSrd51Strings).find((s) => s[`${id.split("/")[1]}.name`]);
    names.set(id, strings?.[`${id.split("/")[1]}.name`] ?? entry.id);
  }
}
const options = {
  packId: "imp1",
  index: srd51Index,
  nameOf: (id: string) => names.get(id) ?? id,
};

const byId = (result: AuroraResult, id: string): Entry => {
  const found = result.entries.find((e) => e.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
};

describe("slugify", () => {
  it("makes ids the pack schema accepts", () => {
    expect(slugify("Tasha’s Cauldron")).toBe("tashas-cauldron");
    expect(slugify("  Épée Longue!! ")).toBe("epee-longue");
  });
});

describe("spells", () => {
  const result = parseAurora([SPELLS], options);

  it("reads a spell's facts and texts", () => {
    expect(byId(result, "imp1:spell/glimmer").data).toEqual({
      level: 1,
      school: "evocation",
      components: ["V", "M"],
      ritual: false,
      concentration: true,
      classes: ["srd51:class/wizard"], // Artificer is not in the app
    });
    expect(result.strings["imp1:spell/glimmer.desc"]).toBe(
      "A small light appears at a point you choose.",
    );
    expect(result.strings["imp1:spell/glimmer.higherLevel"]).toBe("The light grows brighter.");
    expect(result.strings["imp1:spell/glimmer.castingTime"]).toBe("1 action");
    expect(result.strings["imp1:spell/glimmer.material"]).toBe("a firefly");
  });

  it("gives equal names their own ids, and reports what it cannot import", () => {
    expect(result.entries.map((e) => e.id)).toEqual(["imp1:spell/glimmer", "imp1:spell/glimmer-2"]);
    // A type the reader does not know is reported; books and flags are definitions, nothing to report.
    expect(result.skipped).toEqual({ Vehicle: 1 });
    expect(result.sources).toEqual(["Test Book"]);
    expect(result.title).toBe("Test Set");
  });
});

describe("items", () => {
  const result = parseAurora([ITEMS], options);
  const item = (slug: string) => itemData(byId(result, `imp1:item/${slug}`));

  it("reads weapons, armor, gear and languages", () => {
    expect(item("test-spear")).toMatchObject({
      category: "weapon",
      cost: { amount: 1, unit: "gp" },
      weight: 3,
      weapon: {
        category: "simple",
        kind: "melee",
        damage: { dice: "1d6", type: "piercing" },
        twoHandedDamage: { dice: "1d8", type: "piercing" },
        properties: ["srd51:property/thrown", "srd51:property/versatile"],
        range: { normal: 5 },
        throwRange: { normal: 20, long: 60 },
      },
    });
    expect(item("test-bow")).toMatchObject({
      cost: { amount: 20, unit: "gp" },
      weapon: { category: "martial", kind: "ranged", range: { normal: 150, long: 600 } },
    });
    expect(item("test-mail").armor).toMatchObject({
      base: 13,
      dexBonus: true,
      maxDexBonus: 2,
      strengthMinimum: 13,
    });
    expect(item("test-plate")).toMatchObject({ cost: { amount: 1500, unit: "gp" } });
    expect(item("rope-thing")).toMatchObject({ cost: { amount: 5, unit: "sp" } });
    expect(result.strings["imp1:language/old-tongue.speakers"]).toBe("Scholars");
    // Its kind, which an open choice of language reads (no secret or monster language is offered).
    expect(byId(result, "imp1:language/old-tongue").data).toEqual({ type: "exotic" });
  });

  it("grants a language by its name, whatever its id is", () => {
    const granted = parseAurora(
      [
        wrap(`
  <element name="Thieves’ Cant" type="Language" source="Test Book" id="ID_TEST_PHB_LANGUAGE_CANT">
    <supports>Secret, Rare</supports>
  </element>
  <element name="Test Rogue Trait" type="Racial Trait" source="Test Book" id="ID_TEST_TRAIT_CANT">
    <rules><grant type="Language" id="ID_TEST_PHB_LANGUAGE_CANT" /></rules>
  </element>
  <element name="Cant Folk" type="Race" source="Test Book" id="ID_TEST_RACE_CANT">
    <rules><grant type="Racial Trait" id="ID_TEST_TRAIT_CANT" /></rules>
  </element>`),
      ],
      options,
    );
    expect(byId(granted, "imp1:language/thieves-cant").data).toEqual({ type: "secret" });
    expect(byId(granted, "imp1:trait/test-rogue-trait").effects).toContainEqual({
      type: "proficiency",
      category: "language",
      target: "thieves-cant",
    });
  });
});

describe("backgrounds, races and feats", () => {
  const result = parseAurora([PEOPLE], options);

  it("reads a background with its proficiencies, language choice, feature and tables", () => {
    const bg = byId(result, "imp1:background/lighthouse-keeper");
    expect(bg.effects).toEqual([
      { type: "proficiency", category: "skill", target: "perception" },
      { type: "proficiency", category: "skill", target: "survival" },
      expect.objectContaining({ type: "choice", grants: "language", choose: 1 }),
    ]);
    expect(bg.data).toEqual({ choose: { personalityTraits: 2, ideals: 1 } });
    expect(result.strings["imp1:background/lighthouse-keeper.featureName"]).toBe("Beacon Network");
    expect(result.strings["imp1:background/lighthouse-keeper.featureDesc"]).toBe(
      "Keepers help you.",
    );
    expect(result.strings["imp1:background/lighthouse-keeper.personalityTraits.2"]).toBe(
      "I whistle.",
    );
    expect(result.strings["imp1:background/lighthouse-keeper.ideals.1"]).toBe(
      "Duty. Keep the light.",
    );
  });

  it("reads a race with its traits, and leaves out a race the app already has", () => {
    expect(result.entries.some((e) => e.id.endsWith("species/dwarf"))).toBe(false);
    const race = byId(result, "imp1:species/sandfolk");
    expect(race.data).toEqual({ speed: 35, size: "small" });
    expect(race.effects).toEqual(
      expect.arrayContaining([
        { type: "abilityBonus", ability: "con", value: 2 },
        { type: "trait", id: "srd51:trait/darkvision" },
        { type: "proficiency", category: "language", target: "common" },
        { type: "trait", id: "imp1:trait/heat-resistance" },
      ]),
    );
    // "Choose one gift": the options are created as traits and offered as a choice.
    const choice = race.effects.find((e) => e.type === "choice" && e.grants === "trait");
    expect(choice).toMatchObject({
      choose: 1,
      from: ["imp1:trait/gift-of-salt", "imp1:trait/gift-of-wind"],
    });
    expect(byId(result, "imp1:trait/heat-resistance").effects).toEqual([
      { type: "proficiency", category: "skill", target: "survival" },
    ]);
  });

  it("attaches sub-races to their race, in the pack or in the app", () => {
    expect(byId(result, "imp1:subspecies/dune-clan").parent).toBe("imp1:species/sandfolk");
    expect(byId(result, "imp1:subspecies/mountain-test-dwarf").parent).toBe("srd51:species/dwarf");
    expect(byId(result, "imp1:trait/sand-step")).toBeTruthy();
  });

  it("reads a feat with its prerequisite and ability choice", () => {
    const feat = byId(result, "imp1:feat/lucky-star");
    expect(feat.data).toMatchObject({ prerequisites: [{ ability: "dex", minimum: 13 }] });
    expect(feat.effects).toEqual([
      { type: "abilityBonus", ability: "str", value: 1 },
      expect.objectContaining({
        type: "choice",
        grants: "abilityBonus",
        from: ["dex", "wis"],
        value: 1,
      }),
    ]);
  });

  it("makes a pack that passes the schema and works in a character", () => {
    const pack = parsePack({
      manifest: {
        id: "imp1",
        ruleset: "custom",
        version: "1",
        license: "Personal",
        attribution: "x",
      },
      entries: result.entries,
    });
    const index = indexPacks(...srd51Packs, pack);
    const c = createCharacter("srd51");
    c.choices.species = "imp1:species/sandfolk";
    c.choices.subspecies = "imp1:subspecies/dune-clan";
    c.choices.background = "imp1:background/lighthouse-keeper";
    const sheet = deriveSheet(c, index);
    expect(sheet.speed).toBe(35);
    expect(sheet.abilities.con.bonus).toBe(2);
    expect(sheet.abilities.wis.bonus).toBe(1);
    expect(sheet.traits).toEqual(
      expect.arrayContaining([
        "srd51:trait/darkvision",
        "imp1:trait/heat-resistance",
        "imp1:trait/sand-step",
      ]),
    );
    expect(sheet.proficiencies.skill).toEqual(expect.arrayContaining(["perception", "survival"]));
  });
});

describe("classes and archetypes", () => {
  const result = parseAurora([SPELLS, CLASSES], options);
  const cls = byId(result, "imp1:class/tinkerer");

  it("reads the hit die, spellcasting, levels and multiclassing", () => {
    const data = classData(cls);
    expect(data.hitDie).toBe(8);
    expect(data.spellcasting).toEqual({
      ability: "int",
      startsAtLevel: 1,
      preparation: { type: "prepared", levelDivisor: 2 },
    });
    expect(data.levels).toHaveLength(20);
    expect(data.levels[0]?.features).toEqual(["imp1:feature/spellcasting"]);
    expect(data.levels[1]?.features).toEqual(["imp1:feature/gadgets"]);
    expect(data.levels[1]?.spellSlots).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(data.levels[2]?.spellSlots).toEqual([3, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(data.levels[0]?.cantripsKnown).toBe(2);
    expect(data.levels[3]?.cantripsKnown).toBe(3);
    expect(data.levels[3]?.abilityScoreImprovements).toBe(1);
    expect(data.levels[7]?.abilityScoreImprovements).toBe(2);
    expect(data.multiclassing).toMatchObject({
      prerequisites: [{ ability: "int", minimum: 13 }],
      proficiencies: ["armor:light-armor"],
    });
  });

  it("reads Pact Magic as slots of one growing level", () => {
    const pact = wrap(`
      <element name="Binder" type="Class" source="Test Book" id="ID_B_CLASS">
        <description><p>Bound by pacts.</p></description>
        <setters><set name="hd">d8</set></setters>
        <rules><grant type="Class Feature" id="ID_B_PACT" level="1" /></rules>
      </element>
      <element name="Pact Magic" type="Class Feature" source="Test Book" id="ID_B_PACT">
        <description><p>Pacts.</p></description>
        <spellcasting name="Binder" ability="Charisma"><list known="true">Binder</list></spellcasting>
        <rules>
          <stat name="binder:spellcasting:slots:count" value="1" level="1" />
          <stat name="binder:spellcasting:slots:count" value="1" level="2" />
          <stat name="binder:spellcasting:slot" value="1" level="1" />
          <stat name="binder:spellcasting:slot" value="1" level="3" />
        </rules>
      </element>`);
    const data = classData(byId(parseAurora([pact], options), "imp1:class/binder"));
    expect(data.spellcasting?.pact).toBe(true);
    expect(data.levels[0]?.spellSlots).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(data.levels[1]?.spellSlots).toEqual([2, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(data.levels[2]?.spellSlots).toEqual([0, 2, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("gives the starting class its proficiencies and skill choice", () => {
    expect(plainEffects(cls.effects)).toEqual(
      expect.arrayContaining([
        { type: "proficiency", category: "armor", target: "light-armor" },
        { type: "proficiency", category: "save", target: "int" },
        expect.objectContaining({ type: "choice", grants: "proficiency", choose: 2 }),
      ]),
    );
  });

  it("owns its features and links the archetype to the class", () => {
    expect(byId(result, "imp1:feature/gadgets").data).toEqual({
      class: "imp1:class/tinkerer",
      level: 2,
    });
    const sub = byId(result, "imp1:subclass/clockwork");
    expect(sub.parent).toBe("imp1:class/tinkerer");
    expect(subclassData(sub)).toEqual({
      levels: [
        { level: 3, features: ["imp1:feature/spring-loaded"] },
        { level: 7, features: ["imp1:feature/wound-tight"] },
      ],
      spells: [{ spell: "imp1:spell/glimmer", classLevel: 3 }],
      expanded: [],
    });
    expect(result.strings["imp1:subclass/clockwork.flavor"]).toBe("Tinker Path");
    expect(byId(result, "imp1:feature/spring-loaded").data).toMatchObject({
      class: "imp1:class/tinkerer",
      subclass: "imp1:subclass/clockwork",
      level: 3,
    });
  });

  it("attaches an archetype to a class the app already has", () => {
    const patron = wrap(`
      <element name="The Hexblade" type="Archetype" source="Test Book" id="ID_H">
        <supports>Otherworldly Patron</supports>
        <description><p>A pact with a sentient weapon.</p></description>
        <rules><grant type="Archetype Feature" id="ID_H_F1" level="1" /></rules>
      </element>
      <element name="Hex Warrior" type="Archetype Feature" source="Test Book" id="ID_H_F1">
        <supports>Warlock</supports>
        <description><p>You wear armor.</p></description>
      </element>`);
    const made = parseAurora([patron], options);
    const sub = byId(made, "imp1:subclass/the-hexblade");
    expect(sub.parent).toBe("srd51:class/warlock");
    expect(made.skipped.Archetype).toBeUndefined();
    expect(byId(made, "imp1:feature/hex-warrior").data).toMatchObject({
      class: "srd51:class/warlock",
      level: 1,
    });
  });

  it("reads a Savant's spells of a school for the spellbook, at each level that brings new slots", () => {
    const made = parseAurora(
      [
        wrap(`
      <element name="Diviner" type="Archetype" source="Test Book" id="ID_DV">
        <supports>Arcane Tradition</supports>
        <description><p>Seers.</p></description>
        <rules><grant type="Archetype Feature" id="ID_DV_SAVANT" level="3" /></rules>
      </element>
      <element name="Level 3: Divination Savant" type="Archetype Feature" source="Test Book" id="ID_DV_SAVANT">
        <description><p>Two Divination spells, then one at each new level of slots.</p></description>
        <sheet display="false" />
        <rules>
          <select type="Spell" name="Divination Spell" supports="$(spellcasting:slots),Divination,Wizard" number="2" level="3" spellcasting="Wizard" />
          <select type="Spell" name="Divination Spell" supports="$(spellcasting:slots),Divination,Wizard" level="5" spellcasting="Wizard" />
          <select type="Spell" name="Divination Spell" supports="$(spellcasting:slots), Cleric" level="5" spellcasting="Wizard" />
        </rules>
      </element>`),
      ],
      options,
    );
    expect(byId(made, "imp1:feature/level-3-divination-savant").effects).toEqual([
      { type: "spellbookSchool", school: "divination", count: 2, level: 3 },
      { type: "spellbookSchool", school: "divination", count: 1, level: 5 },
    ]);
  });

  it("gives the spells a subclass gets at a level, wherever the file holds them", () => {
    const made = parseAurora(
      [
        wrap(`
      <element name="Oath of the Anvil" type="Archetype" source="Test Book" id="ID_OA">
        <supports>Sacred Oath</supports>
        <description><p>Standing firm.</p></description>
        <rules>
          <grant type="Archetype Feature" id="ID_OA_SPELLS" level="3" />
          <grant type="Archetype Feature" id="ID_OA_LATE" level="10" />
        </rules>
      </element>
      <element name="Anvil Spells" type="Archetype Feature" source="Test Book" id="ID_OA_SPELLS">
        <description><p>The spells of the oath table.</p></description>
        <rules>
          <grant type="Spell" id="ID_PHB_SPELL_FIREBALL" level="5" prepared="true" />
          <grant type="Spell" id="ID_PHB_SPELL_SHIELD" level="3" prepared="true" />
          <grant type="Spell" id="ID_PHB_SPELL_DARKNESS" level="5" />
          <grant type="Spell" id="ID_PHB_SPELL_LIGHT" />
          <select type="Archetype Feature" name="Forge" supports="Anvil Forge" />
        </rules>
      </element>
      <element name="Late Blessing" type="Archetype Feature" source="Test Book" id="ID_OA_LATE">
        <description><p>The file says the 5th level, the feature comes at the 10th.</p></description>
        <rules><grant type="Spell" id="ID_PHB_SPELL_COUNTERSPELL" level="5" prepared="true" /></rules>
      </element>
      <element name="Cold Forge" type="Archetype Feature" source="Test Book" id="ID_OA_COLD">
        <supports>Anvil Forge</supports>
        <description><p>A forge of ice.</p></description>
        <rules><grant type="Spell" id="ID_PHB_SPELL_SLOW" level="9" prepared="true" /></rules>
      </element>`),
      ],
      options,
    );
    const oath = byId(made, "imp1:subclass/oath-of-the-anvil");
    expect(subclassData(oath).spells).toEqual([
      { spell: "srd51:spell/shield", classLevel: 3 },
      { spell: "srd51:spell/fireball", classLevel: 5 },
      { spell: "srd51:spell/darkness", classLevel: 5 },
      { spell: "srd51:spell/counterspell", classLevel: 10 },
    ]);
    // Not given twice: the feature keeps only the grant without a level.
    const spellsOf = (id: string) => byId(made, id).effects.filter((e) => e.type === "grantSpell");
    expect(spellsOf("imp1:feature/anvil-spells")).toEqual([
      { type: "grantSpell", spell: "srd51:spell/light" },
    ]);
    // An option gives its spells only to who picks it.
    expect(spellsOf("imp1:feature/cold-forge")).toEqual([
      { type: "grantSpell", spell: "srd51:spell/slow", minLevel: 9 },
    ]);

    const pack = parsePack({
      manifest: { id: "imp1", ruleset: "custom", version: "1", license: "x", attribution: "x" },
      entries: made.entries,
    });
    const c = createCharacter("srd51");
    const cl = { classId: "srd51:class/paladin", level: 4, subclassId: oath.id };
    c.classes = [cl];
    const always = () =>
      deriveSheet(c, indexPacks(...srd51Packs, pack)).spellcasters[0]?.lists.alwaysPrepared;
    expect(always()).toEqual(["srd51:spell/shield"]);
    cl.level = 5;
    expect(always()).toHaveLength(3);
  });

  describe("a spell list that grows (spellcasting extend)", () => {
    const listOf = (made: AuroraResult, id: string) =>
      byId(made, id).effects.filter((e) => e.type === "spellList");

    it("reads a class by name, the spells by id and the lists of other classes", () => {
      const made = parseAurora(
        [
          wrap(`
      <element name="The Hexblade" type="Archetype" source="Test Book" id="ID_H">
        <supports>Otherworldly Patron</supports>
        <description><p>A pact.</p></description>
        <rules><grant type="Archetype Feature" id="ID_H_LIST" level="1" /></rules>
      </element>
      <element name="Expanded Spells" type="Archetype Feature" source="Test Book" id="ID_H_LIST">
        <description><p>More spells.</p></description>
        <spellcasting name="Warlock" extend="true">
          <extend>ID_PHB_SPELL_SHIELD</extend>
          <extend>ID_PHB_SPELL_BLUR</extend>
          <extend>ID_WOTC_PHB24_SPELL_BLUR</extend>
          <extend>ID_PHB_SPELL_SHIELD</extend>
          <extend>Cleric</extend>
          <extend>ID_NOT_A_SPELL_AT_ALL</extend>
        </spellcasting>
      </element>`),
        ],
        options,
      );
      expect(listOf(made, "imp1:feature/expanded-spells")).toEqual([
        {
          type: "spellList",
          spells: ["srd51:spell/blur", "srd51:spell/shield"],
          classes: ["srd51:class/warlock"],
          fromClasses: ["srd51:class/cleric"],
        },
      ]);
    });

    it("leaves out the class of an element that casts with every class", () => {
      const made = parseAurora(
        [
          wrap(`
      <element name="Marked" type="Archetype" source="Test Book" id="ID_MARKED">
        <supports>Arcane Tradition</supports>
        <description><p>Marked.</p></description>
        <rules>
          <grant type="Archetype Feature" id="ID_MARK" level="2" />
          <grant type="Archetype Feature" id="ID_NOBODY" level="2" />
        </rules>
      </element>
      <element name="Mark Spells" type="Archetype Feature" source="Test Book" id="ID_MARK">
        <supports>Wizard</supports>
        <description><p>Spells of the mark.</p></description>
        <spellcasting all="true" extend="true">
          <extend>ID_PHB_SPELL_SHIELD</extend>
        </spellcasting>
      </element>
      <element name="Nobody Spells" type="Archetype Feature" source="Test Book" id="ID_NOBODY">
        <description><p>A class nobody has.</p></description>
        <spellcasting name="Nobody" extend="true"><extend>ID_PHB_SPELL_SHIELD</extend></spellcasting>
      </element>`),
        ],
        options,
      );
      expect(listOf(made, "imp1:feature/mark-spells")).toEqual([
        { type: "spellList", spells: ["srd51:spell/shield"] },
      ]);
      expect(listOf(made, "imp1:feature/nobody-spells")).toEqual([]);
    });

    it("brings the list of a Grants element under the option that holds it", () => {
      const made = parseAurora(
        [
          wrap(`
      <element name="The Genie" type="Archetype" source="Test Book" id="ID_G">
        <supports>Otherworldly Patron</supports>
        <description><p>A genie.</p></description>
        <rules>
          <select type="Archetype Feature" name="Kind" supports="Genie Kind" />
          <grant type="Archetype Feature" id="ID_G_LIST" level="1" />
        </rules>
      </element>
      <element name="Dao" type="Archetype Feature" source="Test Book" id="ID_G_DAO">
        <supports>Genie Kind</supports>
        <description><p>Earth.</p></description>
      </element>
      <element name="Genie List" type="Archetype Feature" source="Test Book" id="ID_G_LIST">
        <description><p>Spells.</p></description>
        <spellcasting name="Warlock" extend="true"><extend>ID_PHB_SPELL_SHIELD</extend></spellcasting>
        <rules><grant type="Grants" id="ID_G_LIST_DAO" requirements="ID_G_DAO" /></rules>
      </element>
      <element name="Dao Spells" type="Grants" source="Test Book" id="ID_G_LIST_DAO">
        <spellcasting name="Warlock" extend="true"><extend>ID_PHB_SPELL_BLUR</extend></spellcasting>
      </element>`),
        ],
        options,
      );
      const feature = byId(made, "imp1:feature/genie-list");
      const dao = byId(made, "imp1:feature/dao");
      expect(listOf(made, feature.id).map((e) => (e.type === "spellList" ? e.spells : []))).toEqual(
        [["srd51:spell/shield"]],
      );
      const gated = feature.effects.find((e) => e.type === "when");
      expect(gated).toMatchObject({
        requires: dao.id,
        effects: expect.arrayContaining([
          { type: "spellList", spells: ["srd51:spell/blur"], classes: ["srd51:class/warlock"] },
        ]),
      });
    });
  });

  it("gives the spells a subclass has by default at a level (a select with a level and a default)", () => {
    const made = parseAurora(
      [
        wrap(`
      <element name="Aberrant" type="Archetype" source="Test Book" id="ID_AB">
        <supports>Sorcerous Origin</supports>
        <description><p>Strange.</p></description>
        <rules><grant type="Archetype Feature" id="ID_AB_SPELLS" level="1" /></rules>
      </element>
      <element name="Psionic Spells" type="Archetype Feature" source="Test Book" id="ID_AB_SPELLS">
        <description><p>The table.</p></description>
        <rules>
          <select type="Spell" name="Cantrip" supports="0,(Sorcerer)" level="1" default="ID_PHB_SPELL_LIGHT" />
          <select type="Spell" name="A" supports="1,(Sorcerer)" level="1" default="ID_PHB_SPELL_SHIELD" requirements="ID_ORIGIN_2014" />
          <select type="Spell" name="A" supports="1,(Sorcerer)" level="1" default="ID_WOTC_PHB24_SPELL_SHIELD" requirements="ID_WOTC_PHB24_ORIGIN" />
          <select type="Spell" name="B" supports="2,(Sorcerer)" level="3" default="ID_PHB_SPELL_BLUR" requirements="ID_ORIGIN_2014" />
          <select type="Spell" name="Plain pick" supports="2,(Sorcerer)" level="3" />
        </rules>
      </element>`),
      ],
      options,
    );
    expect(subclassData(byId(made, "imp1:subclass/aberrant")).spells).toEqual([
      { spell: "srd51:spell/light", classLevel: 1 },
      { spell: "srd51:spell/shield", classLevel: 1 },
      { spell: "srd51:spell/blur", classLevel: 3 },
    ]);
  });

  it("lets Hex Warrior and Battle Ready make a weapon use another ability", () => {
    const features = wrap(`
      <element name="The Hexblade" type="Archetype" source="Test Book" id="ID_H">
        <supports>Otherworldly Patron</supports>
        <description><p>A pact with a sentient weapon.</p></description>
        <rules><grant type="Archetype Feature" id="ID_WOTC_XGTE_ARCHETYPE_FEATURE_HEXBLADE_HEX_WARRIOR" level="1" /></rules>
      </element>
      <element name="Hex Warrior" type="Archetype Feature" source="Test Book" id="ID_WOTC_XGTE_ARCHETYPE_FEATURE_HEXBLADE_HEX_WARRIOR">
        <supports>Warlock</supports>
        <description><p>Use Charisma.</p></description>
        <rules><stat name="hex warrior:attack" value="charisma:modifier" bonus="ability" /></rules>
      </element>
      <element name="Battle Smith" type="Archetype" source="Test Book" id="ID_B">
        <supports>Martial Archetype</supports>
        <description><p>A smith.</p></description>
        <rules><grant type="Archetype Feature" id="ID_WOTC_ERLW_ARCHETYPE_FEATURE_BATTLE_SMITH_BATTLE_READY" level="3" /></rules>
      </element>
      <element name="Battle Ready" type="Archetype Feature" source="Test Book" id="ID_WOTC_ERLW_ARCHETYPE_FEATURE_BATTLE_SMITH_BATTLE_READY">
        <supports>Fighter</supports>
        <description><p>Use Intelligence.</p></description>
      </element>`);
    const made = parseAurora([features], options);
    expect(byId(made, "imp1:feature/hex-warrior").effects).toContainEqual({
      type: "weaponAbility",
      ability: "cha",
      when: "oneHanded",
      proficient: true,
    });
    expect(byId(made, "imp1:feature/battle-ready").effects).toContainEqual({
      type: "weaponAbility",
      ability: "int",
      when: "magic",
    });
  });

  it("lets a sub-race that sets a flag replace what the race gives unless it is there", () => {
    const set = wrap(`
      <element name="Fiendish" type="Race" source="Test Book" id="ID_T_FIENDISH">
        <description><p>A people.</p></description>
        <rules>
          <stat name="intelligence" value="1" requirements="!ID_T_FLAG" />
          <stat name="charisma" value="2" requirements="!ID_T_FLAG" />
          <select type="Sub Race" name="Line" supports="Fiendish" optional="true" />
        </rules>
      </element>
      <element name="Line Flag" type="Grants" source="Test Book" id="ID_T_FLAG" />
      <element name="Fiendish (Infernal)" type="Sub Race" source="Test Book" id="ID_T_INFERNAL">
        <supports>Fiendish</supports>
        <description><p>Its own increases.</p></description>
        <rules>
          <grant type="Grants" id="ID_T_FLAG" />
          <stat name="charisma" value="2" />
          <stat name="constitution" value="1" />
        </rules>
      </element>
      <element name="Fiendish (Plain)" type="Sub Race" source="Test Book" id="ID_T_PLAIN">
        <supports>Fiendish</supports>
        <description><p>Adds to the race.</p></description>
        <rules><stat name="wisdom" value="1" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    // The race keeps its increases behind the requirement, and the sub-race sets the flag.
    const fiendish = byId(made, "imp1:species/fiendish");
    expect(fiendish.effects).toEqual([
      {
        type: "when",
        requires: "!ID_T_FLAG",
        effects: [
          { type: "abilityBonus", ability: "int", value: 1 },
          { type: "abilityBonus", ability: "cha", value: 2 },
        ],
      },
    ]);
    const infernal = byId(made, "imp1:subspecies/fiendish-infernal");
    expect(infernal.data.replacesSpecies).toBeUndefined();
    expect(infernal.effects).toContainEqual({ type: "flag", id: "ID_T_FLAG" });

    // Chosen together, the sheet gets the ones that hold: the sub-race's, and not the race's.
    const index = new Map(made.entries.map((e) => [e.id, e]));
    const bonuses = (...ids: string[]) =>
      collectEffects(
        ids.flatMap((id) => index.get(id) ?? []),
        { index, selections: {}, warnings: [] },
      )
        .effects.flatMap((e) => (e.type === "abilityBonus" ? [e.ability + e.value] : []))
        .sort();
    expect(bonuses("imp1:species/fiendish")).toEqual(["cha2", "int1"]);
    expect(bonuses("imp1:species/fiendish", infernal.id)).toEqual(["cha2", "con1"]);
    expect(bonuses("imp1:species/fiendish", "imp1:subspecies/fiendish-plain")).toEqual([
      "cha2",
      "int1",
      "wis1",
    ]);
  });

  it("reads other speeds and senses, and a bonus to the speed that moves all of them", () => {
    const set = wrap(`
      <element name="Skyfolk" type="Race" source="Test Book" id="ID_T_SKY">
        <description><p>Winged.</p></description>
        <rules>
          <stat name="innate speed" value="30" bonus="base" />
          <stat name="innate speed:fly" value="innate speed" bonus="base" equipped="![armor:heavy]" />
          <stat name="innate speed:swim" value="40" bonus="base" />
          <stat name="innate speed:burrow" value="monk:level" bonus="base" />
          <stat name="darkvision:range" value="60" bonus="base" />
          <stat name="innate speed:misc" value="10" equipped="![armor:heavy]" />
          <stat name="innate speed:swim:misc" value="10" equipped="![armor:heavy]" requirements="[innate speed:swim:1]" />
          <stat name="innate speed:climb:misc" value="5" requirements="[innate speed:climb:1]" />
        </rules>
      </element>`);
    const made = parseAurora([set], options);
    expect(byId(made, "imp1:species/skyfolk").effects).toEqual([
      { type: "movement", mode: "fly", feet: "walk", when: "noHeavyArmor" },
      { type: "movement", mode: "swim", feet: 40 },
      { type: "sense", sense: "darkvision", range: 60 },
      { type: "modifier", target: "speed", value: 10, when: "noHeavyArmor" },
    ]);
    // The speed that depends on a number the app cannot work out, and a bonus nothing else gives, are left out.
    expect(made.unsupportedBy.ID_T_SKY).toBe(2);
  });

  it("keeps the numbers a feature shows: a save DC, dice that grow with the level, a damage type", () => {
    const set = wrap(`
      <element name="Breath" type="Racial Trait" source="Test Book" id="ID_T_BREATH">
        <description><p>Exhale.</p></description>
        <rules>
          <stat name="breath weapon:dc" value="8" />
          <stat name="breath weapon:dc" value="constitution:modifier" />
          <stat name="breath weapon:dc" value="proficiency" />
          <stat name="breath weapon:dice count" value="1" level="1" bonus="base" />
          <stat name="breath weapon:dice count" value="2" level="5" bonus="base" />
          <stat name="mind link:range" value="level:warlock" />
          <stat name="dragon ancestor damage type" value="Fire" />
          <stat name="harness divine power:usage" value="strange:thing" />
        </rules>
      </element>
      <element name="Drakefolk" type="Race" source="Test Book" id="ID_T_DRAKEFOLK">
        <description><p>Drakes.</p></description>
        <rules><grant type="Racial Trait" id="ID_T_BREATH" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    expect(byId(made, "imp1:trait/breath").effects).toEqual([
      { type: "featureValue", name: "breath weapon:dc", term: 8 },
      { type: "featureValue", name: "breath weapon:dc", term: { mod: "con" } },
      { type: "featureValue", name: "breath weapon:dc", term: { of: "proficiency" } },
      // The kind of bonus is kept: of the same kind only the highest counts, with none they add.
      {
        type: "featureValue",
        name: "breath weapon:dice count",
        term: 1,
        minLevel: 1,
        bonus: "base",
      },
      {
        type: "featureValue",
        name: "breath weapon:dice count",
        term: 2,
        minLevel: 5,
        bonus: "base",
      },
      { type: "featureValue", name: "mind link:range", term: { classLevel: "warlock" } },
      { type: "featureValue", name: "dragon ancestor damage type", term: { text: "Fire" } },
    ]);
    // A value the sheet cannot work out stays left out.
    expect(made.unsupportedBy.ID_T_BREATH).toBe(1);
  });

  it("counts what an entry needs but the files lack, and not what it only stands in for", () => {
    const set = wrap(`
      <element name="Needy" type="Feat" source="Test Book" id="ID_T_FEAT_NEEDY">
        <description><p>Needs.</p></description>
        <rules><grant type="Feat Feature" id="ID_T_FEATURE_ELSEWHERE" /></rules>
      </element>
      <element name="Stand In" type="Feat" source="Test Book" id="ID_T_FEAT_STANDIN">
        <requirements>!(ID_T_FEAT_OLD||ID_T_FEAT_OLDER)</requirements>
        <description><p>Replaces the old ones when they exist.</p></description>
      </element>
      <element name="Both" type="Feat" source="Test Book" id="ID_T_FEAT_BOTH">
        <requirements>ID_T_OPTION_ELSEWHERE,!ID_T_FEAT_OLD</requirements>
        <description><p>Needs an option.</p></description>
      </element>`);
    const made = parseAurora([set], options);
    const left = Object.fromEntries(
      Object.entries(made.unresolved).map(([id, aids]) => [made.strings[`${id}.name`], aids]),
    );
    expect(left).toEqual({
      Needy: ["ID_T_FEATURE_ELSEWHERE"],
      Both: ["ID_T_OPTION_ELSEWHERE"],
    });
  });

  it("remembers the book of each listed entry, so same names imported apart can be told apart", () => {
    const set = wrap(`
      <element name="Moonfolk" type="Race" source="Test Book" id="ID_T_MOONFOLK2">
        <description><p>Moon.</p></description>
      </element>
      <element name="Moon Glow" type="Racial Trait" source="Test Book" id="ID_T_MOONGLOW">
        <description><p>Shine.</p></description>
      </element>`);
    const made = parseAurora([set], options);
    expect(made.books).toEqual({ "imp1:species/moonfolk": "Test Book" });
  });

  it("keeps the traits that a species gives at a level, and the ones that depend on a choice", () => {
    const set = wrap(`
      <element name="Glow" type="Racial Trait" source="Test Book" id="ID_T_GLOW">
        <description><p>Shine.</p></description>
      </element>
      <element name="Dusk" type="Racial Trait" source="Test Book" id="ID_T_DUSK">
        <supports>Season</supports>
        <description><p>Flavor.</p></description>
      </element>
      <element name="Glow (Dusk)" type="Racial Trait" source="Test Book" id="ID_T_GLOW_DUSK">
        <description><p>Shine at dusk.</p></description>
      </element>
      <element name="Moonfolk" type="Race" source="Test Book" id="ID_T_MOONFOLK">
        <description><p>Moon.</p></description>
        <rules>
          <grant type="Racial Trait" id="ID_T_GLOW" level="5" />
          <select type="Racial Trait" name="Season" supports="Season" />
          <grant type="Racial Trait" id="ID_T_GLOW_DUSK" level="3" requirements="ID_T_DUSK" />
        </rules>
      </element>`);
    const made = parseAurora([set], options);
    const effects = byId(made, "imp1:species/moonfolk").effects;
    expect(effects).toContainEqual({ type: "trait", id: "imp1:trait/glow", minLevel: 5 });
    expect(effects).toContainEqual({
      type: "when",
      requires: "imp1:trait/dusk",
      effects: [{ type: "trait", id: "imp1:trait/glow-dusk", minLevel: 3 }],
    });
  });

  it("marks the spells that a feat or a trait gives as cast once without a slot", () => {
    const spell = (name: string, level: number) => `
      <element name="${name}" type="Spell" source="Test Book" id="ID_T_SPELL_${name.toUpperCase()}">
        <description><p>Text.</p></description>
        <setters><set name="level">${level}</set><set name="school">Conjuration</set></setters>
      </element>`;
    const set = wrap(`
      ${spell("Hop", 2)}${spell("Spark", 0)}
      <element name="Gift" type="Feat" source="Test Book" id="ID_T_FEAT_GIFT">
        <description><p>Text.</p></description>
        <rules>
          <grant type="Spell" id="ID_T_SPELL_HOP" />
          <grant type="Spell" id="ID_T_SPELL_SPARK" />
          <select type="Spell" name="Pick" supports="1,(Divination||Enchantment)" />
        </rules>
      </element>
      <element name="Kept" type="Feat" source="Test Book" id="ID_T_FEAT_KEPT">
        <description><p>Text.</p></description>
        <rules><grant type="Spell" id="ID_T_SPELL_HOP" prepared="true" /></rules>
      </element>
      <element name="Order" type="Class Feature" source="Test Book" id="ID_T_CF_ORDER">
        <description><p>Text.</p></description>
        <rules><grant type="Spell" id="ID_T_SPELL_HOP" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    const effects = (id: string) => byId(made, id).effects;
    expect(effects("imp1:feat/gift")).toEqual(
      expect.arrayContaining([
        { type: "grantSpell", spell: "imp1:spell/hop", free: true },
        { type: "grantSpell", spell: "imp1:spell/spark" },
      ]),
    );
    // A spell that is only prepared, or that a class gives, uses slots like any other.
    expect(effects("imp1:feat/kept")).toEqual([{ type: "grantSpell", spell: "imp1:spell/hop" }]);
  });

  it("reads how many times a feature can be used between rests from its sheet", () => {
    const trait = (id: string, usage: string, rules = "") => `
      <element name="${id}" type="Racial Trait" source="Test Book" id="ID_T_${id.toUpperCase()}">
        <description><p>Text.</p></description>
        <sheet usage="${usage}" />
        <rules>${rules}</rules>
      </element>`;
    const set = wrap(`
      ${trait("Sense", "{{sense:count}}/Long Rest", `<stat name="sense:count" value="1" /><stat name="sense:count" value="charisma:modifier" />`)}
      ${trait("Flare", "1/Short Rest")}
      ${trait("Gift", "{{proficiency}}/Long Rest")}
      ${trait("Either", "1/Long or Short Rest")}
      ${trait("Daily", "2/Day")}
      ${trait("Pooled", "Ki")}
      ${trait("Turny", "1/Turn")}
      ${trait("Stepped", "{{luck:usage}}/Long Rest", `<stat name="luck:usage" value="1" level="9" /><stat name="luck:usage" value="1" level="13" />`)}
      ${trait("Unknown", "{{elsewhere:count}}/Long Rest")}
      <element name="Folk" type="Race" source="Test Book" id="ID_T_FOLK">
        <description><p>Folk.</p></description>
        <rules>
          <grant type="Racial Trait" id="ID_T_SENSE" /><grant type="Racial Trait" id="ID_T_FLARE" />
          <grant type="Racial Trait" id="ID_T_GIFT" /><grant type="Racial Trait" id="ID_T_EITHER" /><grant type="Racial Trait" id="ID_T_DAILY" />
          <grant type="Racial Trait" id="ID_T_POOLED" /><grant type="Racial Trait" id="ID_T_TURNY" />
          <grant type="Racial Trait" id="ID_T_STEPPED" /><grant type="Racial Trait" id="ID_T_UNKNOWN" />
        </rules>
      </element>`);
    const made = parseAurora([set], options);
    const uses = (slug: string) =>
      byId(made, `imp1:trait/${slug}`).effects.filter((e) => e.type === "uses");
    expect(uses("sense")).toEqual([
      { type: "uses", term: 1, recharge: "long" },
      { type: "uses", term: { mod: "cha" }, recharge: "long" },
    ]);
    expect(uses("flare")).toEqual([{ type: "uses", term: 1, recharge: "short" }]);
    expect(uses("gift")).toEqual([{ type: "uses", term: { of: "proficiency" }, recharge: "long" }]);
    expect(uses("either")).toEqual([{ type: "uses", term: 1, recharge: "short" }]);
    // "Per day" is a long rest.
    expect(uses("daily")).toEqual([{ type: "uses", term: 2, recharge: "long" }]);
    // Stats without a kind of bonus add up: one more use at the 9th level, another at the 13th.
    expect(uses("stepped")).toEqual([
      { type: "uses", term: 1, recharge: "long", minLevel: 9 },
      { type: "uses", term: 2, recharge: "long", minLevel: 13 },
    ]);
    // A shared pool, a use per turn or a count the element does not give: left to the person.
    for (const slug of ["pooled", "turny", "unknown"]) expect(uses(slug)).toEqual([]);
  });

  it("counts the dice of a pool, with the steps of the level as Aurora adds them up", () => {
    const feature = (id: string, usage: string, rules: string, text = "") => `
      <element name="${id}" type="Class Feature" source="Test Book" id="ID_T_${id.toUpperCase()}">
        <description><p>Text.</p></description>
        <sheet usage="${usage}"><description>${text}</description></sheet>
        <rules>${rules}</rules>
      </element>`;
    const set = wrap(`
      ${feature(
        "Psionic",
        "{{rogue:psionic power:dice amount}}d{{rogue:psionic power:dice size}}/Long Rest",
        `<stat name="rogue:psionic power:dice size" value="6" bonus="base" />
         <stat name="rogue:psionic power:dice size" value="8" level="5" bonus="base" />
         <stat name="rogue:psionic power:dice amount" value="4" bonus="base" />
         <stat name="rogue:psionic power:dice amount" value="6" level="5" bonus="base" />
         <stat name="rogue:psionic power:dice amount" value="8" level="9" bonus="base" />`,
        "You regain 1 expended die when you finish a Short Rest.",
      )}
      ${feature(
        "Superiority",
        "{{superiority dice:amount}}d{{superiority dice:size}}/Short Rest",
        `<stat name="superiority dice:amount" value="4" />
         <stat name="superiority dice:amount" value="1" level="7" />
         <stat name="superiority dice:amount" value="1" level="15" />
         <stat name="superiority dice:size" value="8" bonus="size" />`,
      )}
      ${feature(
        "Tasha",
        "{{psionic power:dice:amount}}d{{psionic power:dice:size}}/Long Rest",
        `<stat name="soul knife:proficiency" value="proficiency" />
         <stat name="soul knife:proficiency" value="proficiency" />
         <stat name="psionic power:dice:amount" value="soul knife:proficiency" bonus="base" />`,
        "As a bonus action, you can regain one expended die, but you can’t do so again until you finish a short or long rest.",
      )}
      ${feature(
        "Warding",
        "{{warding flare:count}}/Long Rest",
        `<stat name="warding flare:count" value="1" bonus="base" />
         <stat name="warding flare:count" value="wisdom:modifier" bonus="base" />`,
      )}
      ${feature(
        "Harness",
        "{{harness divine power:usage}}/Long Rest",
        `<stat name="harness divine power:usage" value="1" bonus="base" />
         <stat name="harness divine power:usage" value="2" bonus="base" requirements="[level:cleric:6]" />
         <stat name="harness divine power:usage" value="3" bonus="base" requirements="[level:cleric:18]" />`,
      )}
      <element name="Improved" type="Class Feature" source="Test Book" id="ID_T_IMPROVED">
        <description><p>Text.</p></description>
        <rules><stat name="superiority dice:size" value="10" bonus="size" level="10" /></rules>
      </element>
      ${feature("Healing", "{{level:druid}}d6/Long Rest", "")}
      ${feature("Technique", "1d{{superior technique:size}}/Short Rest", "")}
      ${feature("Rests", "1/1d4 Long Rests", "")}
      <element name="Brawler" type="Class" source="Test Book" id="ID_T_CLASS_BRAWLER">
        <description><p>A fighter.</p></description>
        <setters><set name="hd">d8</set></setters>
        <rules>
          <grant type="Class Feature" id="ID_T_PSIONIC" level="3" /><grant type="Class Feature" id="ID_T_SUPERIORITY" level="3" />
          <grant type="Class Feature" id="ID_T_TASHA" level="3" /><grant type="Class Feature" id="ID_T_HEALING" level="2" />
          <grant type="Class Feature" id="ID_T_TECHNIQUE" level="1" /><grant type="Class Feature" id="ID_T_RESTS" level="1" />
          <grant type="Class Feature" id="ID_T_WARDING" level="1" /><grant type="Class Feature" id="ID_T_HARNESS" level="2" />
        </rules>
      </element>`);
    const made = parseAurora([set], { ...options, index: new Map(), nameOf: (id) => id });
    const effects = (slug: string) =>
      made.entries.find((e) => e.id.endsWith(`feature/${slug}`))?.effects ?? [];
    const uses = (slug: string) => effects(slug).filter((e) => e.type === "uses");
    // The 2024 dice: the base highest of what the level reached, and one die back on a short rest.
    expect(uses("psionic")).toEqual(
      [4, 6, 8].map((term, i) => ({
        type: "uses",
        term,
        recharge: "long",
        minLevel: [1, 5, 9][i],
        shortRegain: 1,
      })),
    );
    // The size of the die is a number the feature shows.
    expect(effects("psionic")).toContainEqual({
      type: "featureValue",
      name: "rogue:psionic power:dice size",
      term: 8,
      minLevel: 5,
      bonus: "base",
    });
    // A die that another feature makes bigger is not shown: each feature would show its own size.
    expect(
      effects("superiority").filter((e) => e.type === "featureValue" && /size$/.test(e.name)),
    ).toEqual([]);
    // The 2014 Battle Master: 4 dice, one more at the 7th and one more at the 15th level.
    expect(uses("superiority")).toEqual([
      { type: "uses", term: 4, recharge: "short" },
      { type: "uses", term: 1, recharge: "short", minLevel: 7 },
      { type: "uses", term: 2, recharge: "short", minLevel: 15 },
    ]);
    // Tasha's Soulknife: a stat named after two of the proficiency bonus; the bonus action is not a short rest.
    expect(uses("tasha")).toEqual([
      { type: "uses", term: { of: "proficiency" }, recharge: "long" },
      { type: "uses", term: { of: "proficiency" }, recharge: "long" },
    ]);
    expect(uses("healing")).toEqual([
      { type: "uses", term: { classLevel: "druid" }, recharge: "long" },
    ]);
    expect(uses("technique")).toEqual([{ type: "uses", term: 1, recharge: "short" }]);
    expect(uses("rests")).toEqual([]);
    // Levels written as requirements of a class level are steps too: 1, 2 at the 6th, 3 at the 18th.
    // They count the levels in the class the requirement names.
    expect(uses("harness")).toEqual([
      { type: "uses", term: 1, recharge: "long", minLevel: 1, levelIn: "cleric" },
      { type: "uses", term: 2, recharge: "long", minLevel: 6, levelIn: "cleric" },
      { type: "uses", term: 3, recharge: "long", minLevel: 18, levelIn: "cleric" },
    ]);
    // The highest of 1 and the Wisdom modifier: the modifier, at least once.
    expect(uses("warding")).toEqual([
      { type: "uses", term: { mod: "wis" }, recharge: "long", min: 1 },
    ]);
  });

  it("counts a spell cast once between rests one time, not twice, when the usage says it too", () => {
    const spell = (name: string, level: number) => `
      <element name="${name}" type="Spell" source="Test Book" id="ID_T_SPELL_${name.toUpperCase()}">
        <description><p>Text.</p></description>
        <setters><set name="level">${level}</set><set name="school">Conjuration</set></setters>
      </element>`;
    const trait = (id: string, usage: string, rules: string) => `
      <element name="${id}" type="Racial Trait" source="Test Book" id="ID_T_${id.toUpperCase()}">
        <description><p>Text.</p></description>
        <sheet usage="${usage}" />
        <rules>${rules}</rules>
      </element>`;
    const grant = (spell: string) => `<grant type="Spell" id="ID_T_SPELL_${spell}" />`;
    const set = wrap(`
      ${spell("Hop", 2)}${spell("Skip", 2)}
      ${trait("Stone", "1/Long Rest", grant("HOP"))}
      ${trait("Step", "1/Short Rest", grant("HOP"))}
      ${trait("Twice", "1/Long Rest", grant("HOP") + grant("SKIP"))}
      ${trait("Often", "{{proficiency}}/Long Rest", grant("HOP"))}
      ${trait("Plain", "1/Long Rest", "")}
      <element name="Folk" type="Race" source="Test Book" id="ID_T_FOLK">
        <description><p>Folk.</p></description>
        <rules>
          <grant type="Racial Trait" id="ID_T_STONE" /><grant type="Racial Trait" id="ID_T_STEP" />
          <grant type="Racial Trait" id="ID_T_TWICE" /><grant type="Racial Trait" id="ID_T_OFTEN" />
          <grant type="Racial Trait" id="ID_T_PLAIN" />
        </rules>
      </element>`);
    const made = parseAurora([set], options);
    const effects = (slug: string) => byId(made, `imp1:trait/${slug}`).effects;
    // The counter of the spell is the one that stays, with the rest the usage names.
    expect(effects("stone")).toEqual([{ type: "grantSpell", spell: "imp1:spell/hop", free: true }]);
    expect(effects("step")).toEqual([
      { type: "grantSpell", spell: "imp1:spell/hop", free: true, rest: "short" },
    ]);
    expect(effects("twice")).toEqual([
      { type: "grantSpell", spell: "imp1:spell/hop", free: true },
      { type: "grantSpell", spell: "imp1:spell/skip", free: true },
    ]);
    // A count that is not one use is about more than the spell: both stay. With no spell the usage is the counter.
    expect(effects("often").map((e) => e.type)).toEqual(["grantSpell", "uses"]);
    expect(effects("plain")).toEqual([{ type: "uses", term: 1, recharge: "long" }]);
  });

  it("takes the die of a power from the counter of the feature that holds the dice", () => {
    const feature = (id: string, usage: string, rules = "") => `
      <element name="${id}" type="Class Feature" source="Test Book" id="ID_T_${id.toUpperCase()}">
        <description><p>Text.</p></description>
        <sheet usage="${usage}" />
        <rules>${rules}</rules>
      </element>`;
    const brawler = (grants: string[]) => `
      <element name="Brawler" type="Class" source="Test Book" id="ID_T_CLASS_BRAWLER">
        <description><p>A fighter.</p></description>
        <setters><set name="hd">d8</set></setters>
        <rules>${grants.map((g) => `<grant type="Class Feature" id="ID_T_${g}" level="3" />`).join("")}</rules>
      </element>`;
    const read = (body: string) =>
      parseAurora([wrap(body)], { ...options, index: new Map(), nameOf: (id) => id });
    const spends = (made: ReturnType<typeof read>, slug: string) =>
      made.entries
        .find((e) => e.id.endsWith(`feature/${slug}`))
        ?.effects.filter((e) => e.type === "spends");
    const one = read(`
      ${feature("Psionic", "{{psi:amount}}d6/Long Rest", `<stat name="psi:amount" value="4" />`)}
      ${feature("Whispers", "Psionic Energy Die")}
      ${feature("Teleport", "1/Turn — 2 Psionic Energy Dice")}
      ${brawler(["PSIONIC", "WHISPERS", "TELEPORT"])}`);
    const pool = one.entries.find((e) => e.id.endsWith("feature/psionic"))?.id;
    expect(spends(one, "whispers")).toEqual([{ type: "spends", entry: pool }]);
    expect(spends(one, "teleport")).toEqual([{ type: "spends", entry: pool, cost: 2 }]);
    // Two pools in one file: which one a die comes from is not known.
    const two = read(`
      ${feature("Psionic", "4d6/Long Rest")}
      ${feature("Superiority", "4d8/Short Rest")}
      ${feature("Whispers", "Psionic Energy Die")}
      ${brawler(["PSIONIC", "SUPERIORITY", "WHISPERS"])}`);
    expect(spends(two, "whispers")).toEqual([]);
    // Known features whose own uses count too, which Aurora does not write.
    const known = (name: string, aid: string, usage: string) => `
      <element name="${name}" type="Class Feature" source="Test Book" id="${aid}">
        <description><p>Text.</p></description>
        <sheet usage="${usage}" />
      </element>`;
    const whispersAid =
      "ID_WOTC_PHB24_ARCHETYPE_FEATURE_ROGUE_SOULKNIFE_PSIONIC_POWER_PSYCHIC_WHISPERS";
    const harnessAid = "ID_WOTC_TCOE_CLASS_FEATURE_CLERIC_HARNESS_DIVINE_POWER";
    const own = read(`
      ${feature("Psionic", "4d6/Long Rest")}
      ${known("Psychic Whispers", whispersAid, "Psionic Energy Die")}
      ${known("Harness Divine Power", harnessAid, "1/Long Rest")}
      <element name="Brawler" type="Class" source="Test Book" id="ID_T_CLASS_BRAWLER">
        <description><p>A fighter.</p></description>
        <setters><set name="hd">d8</set></setters>
        <rules><grant type="Class Feature" id="ID_T_PSIONIC" level="3" />
          <grant type="Class Feature" id="${whispersAid}" level="3" />
          <grant type="Class Feature" id="${harnessAid}" level="3" /></rules>
      </element>`);
    const ownPool = own.entries.find((e) => e.id.endsWith("feature/psionic"))?.id;
    const whispers = own.entries.find((e) => e.id.endsWith("feature/psychic-whispers"));
    expect(whispers?.effects.filter((e) => e.type === "uses" || e.type === "spends")).toEqual([
      { type: "uses", term: 1, recharge: "long" },
      { type: "spends", entry: ownPool, own: "first" },
    ]);
    const harness = own.entries.find((e) => e.id.endsWith("feature/harness-divine-power"));
    expect(harness?.effects.filter((e) => e.type === "spends")).toEqual([
      { type: "spends", pool: "channelDivinity", own: "too" },
    ]);
    expect(harness?.effects.some((e) => e.type === "uses")).toBe(true);
    // Psi-Bolstered Knack adds a die of the pool to a failed check, sized by the pool's value.
    const knackAid =
      "ID_WOTC_PHB24_ARCHETYPE_FEATURE_ROGUE_SOULKNIFE_PSIONIC_POWER_PSI_BOLSTERED_KNACK";
    const knacked = read(`
      ${feature("Psionic", "4d6/Long Rest")}
      ${known("Psi-Bolstered Knack", knackAid, "Psionic Energy Die")}
      <element name="Brawler" type="Class" source="Test Book" id="ID_T_CLASS_BRAWLER">
        <description><p>A fighter.</p></description>
        <setters><set name="hd">d8</set></setters>
        <rules><grant type="Class Feature" id="ID_T_PSIONIC" level="3" />
          <grant type="Class Feature" id="${knackAid}" level="3" /></rules>
      </element>`);
    const knackPool = knacked.entries.find((e) => e.id.endsWith("feature/psionic"))?.id;
    const knack = knacked.entries.find((e) => e.id.endsWith("feature/psi-bolstered-knack"));
    expect(knack?.effects.filter((e) => e.type === "checkBoost" || e.type === "spends")).toEqual([
      {
        type: "checkBoost",
        dice: "1d6",
        spends: knackPool,
        size: "rogue:psionic power:dice size",
      },
    ]);
  });

  it("reads the pool a feature spends from its usage", () => {
    const trait = (id: string, usage: string) => `
      <element name="${id}" type="Racial Trait" source="Test Book" id="ID_T_${id.toUpperCase()}">
        <description><p>Text.</p></description>
        <sheet usage="${usage}" />
      </element>`;
    const set = wrap(`
      ${trait("Burst", "Ki")}
      ${trait("Prayer", "Channel Divinity")}
      ${trait("Surge", "Sorcery Point")}
      ${trait("Maneuver", "Superiority Die")}
      ${trait("Turny", "1/Turn")}
      ${trait("Focus", "Focus Point")}
      ${trait("Cloak", "3 Focus Points")}
      ${trait("Mercy", "5 Focus Points — 1/Long Rest")}
      ${trait("Twin", "2 Sorcery Points")}
      ${trait("Bastion", "1-5 Sorcery Points")}
      <element name="Folk" type="Race" source="Test Book" id="ID_T_FOLK">
        <description><p>Folk.</p></description>
        <rules>
          <grant type="Racial Trait" id="ID_T_BURST" /><grant type="Racial Trait" id="ID_T_PRAYER" />
          <grant type="Racial Trait" id="ID_T_SURGE" /><grant type="Racial Trait" id="ID_T_MANEUVER" />
          <grant type="Racial Trait" id="ID_T_TURNY" /><grant type="Racial Trait" id="ID_T_FOCUS" />
          <grant type="Racial Trait" id="ID_T_CLOAK" /><grant type="Racial Trait" id="ID_T_MERCY" />
          <grant type="Racial Trait" id="ID_T_TWIN" /><grant type="Racial Trait" id="ID_T_BASTION" />
        </rules>
      </element>`);
    const made = parseAurora([set], options);
    const spends = (slug: string) =>
      byId(made, `imp1:trait/${slug}`).effects.filter((e) => e.type === "spends");
    expect(spends("burst")).toEqual([{ type: "spends", pool: "ki" }]);
    expect(spends("prayer")).toEqual([{ type: "spends", pool: "channelDivinity" }]);
    expect(spends("surge")).toEqual([{ type: "spends", pool: "sorceryPoints" }]);
    // A pool the app does not have, and a use per turn, spend nothing.
    expect(spends("maneuver")).toEqual([]);
    expect(spends("turny")).toEqual([]);
    // The 2024 monk's Focus Points, and the number of points the usage writes before the name.
    expect(spends("focus")).toEqual([{ type: "spends", pool: "focus" }]);
    expect(spends("cloak")).toEqual([{ type: "spends", pool: "focus", cost: 3 }]);
    expect(spends("mercy")).toEqual([{ type: "spends", pool: "focus", cost: 5 }]);
    expect(spends("twin")).toEqual([{ type: "spends", pool: "sorceryPoints", cost: 2 }]);
    // A range is chosen at the table: one point, the person spends the rest.
    expect(spends("bastion")).toEqual([{ type: "spends", pool: "sorceryPoints" }]);
    // The part after the dash is a count of its own.
    expect(byId(made, "imp1:trait/mercy").effects).toContainEqual({
      type: "uses",
      term: 1,
      recharge: "long",
    });
  });

  it("marks the fighting style Two-Weapon Fighting of a book", () => {
    const set = wrap(`
      <element name="Brawler" type="Class" source="Test Book" id="ID_T_CLASS_BRAWLER">
        <description><p>A fighter.</p></description>
        <setters><set name="hd">d8</set></setters>
        <rules><grant type="Class Feature" id="ID_T_TWF" level="1" /></rules>
      </element>
      <element name="Two-Weapon Fighting" type="Class Feature" source="Test Book" id="ID_T_TWF">
        <description><p>You can add your modifier to the damage of the off-hand weapon.</p></description>
      </element>`);
    const made = parseAurora([set], { ...options, index: new Map(), nameOf: (id) => id });
    const style = made.entries.find((e) => e.id.endsWith("feature/two-weapon-fighting"));
    expect(style?.effects).toContainEqual({ type: "flag", id: "two-weapon-fighting" });
  });

  it("keeps where a magic item is worn", () => {
    const item = (name: string, slot: string, extra = "") => `
      <element name="${name}" type="Magic Item" source="Test Book" id="ID_T_${name.toUpperCase().replace(/ /g, "_")}">
        <description><p>x</p></description>
        <setters><set name="rarity">rare</set>${slot ? `<set name="slot">${slot}</set>` : ""}${extra}</setters>
      </element>`;
    const set = wrap(`
      ${item("Hat", "head")}
      ${item("Boots", "feet")}
      ${item("Belt", "belt")}
      ${item("Sword", "onehand,secondary")}
      ${item("Staff", "twohand")}
      ${item("Trinket", "misc")}
      ${item("Lamp", "")}
      ${item("Bonus", "onehand", '<set name="weapon">Longsword</set>')}`);
    const made = parseAurora([set], { ...options, index: new Map(), nameOf: (id) => id });
    const slotOf = (name: string) =>
      (made.entries.find((e) => made.strings[`${e.id}.name`] === name)?.data as { slot?: string })
        .slot;
    expect(slotOf("Hat")).toBe("head");
    expect(slotOf("Boots")).toBe("feet");
    // A belt is at the waist; a list is read by its first word; what Aurora keeps for gifts and the
    // like (misc) has no place on the board.
    expect(slotOf("Belt")).toBe("waist");
    expect(slotOf("Sword")).toBe("oneHand");
    expect(slotOf("Staff")).toBe("twoHands");
    expect(slotOf("Trinket")).toBeUndefined();
    expect(slotOf("Lamp")).toBeUndefined();
    // An enchantment goes on a weapon the character has: no place of its own.
    expect(slotOf("Bonus")).toBeUndefined();
  });

  it("keeps the kind of action a feature takes from its sheet", () => {
    const trait = (id: string, sheet: string) => `
      <element name="${id}" type="Racial Trait" source="Test Book" id="ID_T_${id.toUpperCase()}">
        <description><p>Text.</p></description>
        ${sheet}
      </element>`;
    const set = wrap(`
      ${trait("Quick", '<sheet action="Bonus Action" />')}
      ${trait("Reply", '<sheet action="Reaction" />')}
      ${trait("Plain", '<sheet action="Action" />')}
      ${trait("Odd", '<sheet action="Attack" />')}
      ${trait("Quiet", "<sheet />")}
      <element name="Folk" type="Race" source="Test Book" id="ID_T_FOLK">
        <description><p>Folk.</p></description>
        <rules>
          <grant type="Racial Trait" id="ID_T_QUICK" /><grant type="Racial Trait" id="ID_T_REPLY" />
          <grant type="Racial Trait" id="ID_T_PLAIN" /><grant type="Racial Trait" id="ID_T_ODD" />
          <grant type="Racial Trait" id="ID_T_QUIET" />
        </rules>
      </element>`);
    const made = parseAurora([set], options);
    const activation = (slug: string) => byId(made, `imp1:trait/${slug}`).data.activation;
    expect(activation("quick")).toBe("bonus");
    expect(activation("reply")).toBe("reaction");
    expect(activation("plain")).toBe("action");
    // Only the three kinds of action are kept; "Attack" and no mention at all say nothing.
    expect(activation("odd")).toBeUndefined();
    expect(activation("quiet")).toBeUndefined();
  });

  it("reads bonuses to initiative, armor class, hit points and the spell attack and save DC", () => {
    const set = wrap(`
      <element name="Lucky Trait" type="Racial Trait" source="Test Book" id="ID_T_LUCKY">
        <description><p>Alert.</p></description>
        <rules>
          <stat name="initiative" value="5" />
          <stat name="initiative" value="proficiency" />
          <stat name="ac:misc" value="charisma:modifier" equipped="[armor:none]" />
          <stat name="ac:misc" value="1" equipped="[shield:none]" />
          <stat name="hp" value="level:sorcerer" />
          <stat name="hp" value="40" />
          <stat name="spellcasting:attack" value="2" />
          <stat name="spellcasting:dc" value="2" alt="Other Form" />
        </rules>
      </element>
      <element name="Luckfolk" type="Race" source="Test Book" id="ID_T_LUCKFOLK">
        <description><p>Lucky.</p></description>
        <rules><grant type="Racial Trait" id="ID_T_LUCKY" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    expect(byId(made, "imp1:trait/lucky-trait").effects).toEqual([
      { type: "modifier", target: "initiative", value: 5 },
      { type: "modifier", target: "initiative", value: 0, plus: "proficiency" },
      { type: "modifier", target: "ac", value: 0, plus: "cha", when: "unarmored" },
      { type: "modifier", target: "ac", value: 1, when: "noShield" },
      { type: "modifier", target: "hpPerLevel", value: 1 },
      { type: "modifier", target: "hp", value: 40 },
      { type: "modifier", target: "spellAttack", value: 2 },
    ]);
    // A variant of an item is left out.
    expect(made.unsupportedBy.ID_T_LUCKY).toBe(1);
  });

  it("offers the proficiencies a select asks for by their tags, and reads expertise and the senses of a vision", () => {
    const set = wrap(`
      <element name="Tool Proficiency (Thieves' tools)" type="Proficiency" source="Test Book" id="ID_PROFICIENCY_TOOL_PROFICIENCY_THIEVES_TOOLS">
        <supports>Tool, Thieves tools</supports>
        <description><p>Locks.</p></description>
      </element>
      <element name="Weapon Proficiency (Dagger)" type="Proficiency" source="Test Book" id="ID_PROFICIENCY_WEAPON_PROFICIENCY_DAGGER">
        <supports>Weapon, Simple</supports>
        <description><p>Stabs.</p></description>
      </element>
      <element name="Weapon Proficiency (Longsword)" type="Proficiency" source="Test Book" id="ID_PROFICIENCY_WEAPON_PROFICIENCY_LONGSWORD">
        <supports>Weapon, Martial</supports>
        <description><p>Slashes.</p></description>
      </element>
      <element name="Sharp Trait" type="Racial Trait" source="Test Book" id="ID_T_SHARP">
        <description><p>Sharp.</p></description>
        <rules>
          <select type="Proficiency" name="Training" supports="Simple||Tool" number="1" />
          <grant type="Proficiency" id="ID_INTERNAL_PROFICIENCY_SKILL_EXPERTISE_STEALTH" />
          <grant type="Vision" id="ID_VISION_SUPERIORDARKVISION" />
          <stat name="darkvision:range" value="120" bonus="base" />
          <grant type="Vision" id="ID_VISION_BLINDSIGHT" />
        </rules>
      </element>
      <element name="Sharpfolk" type="Race" source="Test Book" id="ID_T_SHARPFOLK">
        <description><p>Sharp.</p></description>
        <rules><grant type="Racial Trait" id="ID_T_SHARP" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    const effects = byId(made, "imp1:trait/sharp-trait").effects;
    expect(effects).toContainEqual({ type: "expertise", skill: "stealth" });
    expect(effects).toContainEqual({ type: "sense", sense: "darkvision", range: 120 });
    const training = effects.find((e) => e.type === "choice" && e.grants === "proficiency");
    expect(training?.type === "choice" && [...training.from].sort()).toEqual([
      "tool:thieves-tools",
      "weapon:daggers",
    ]);
    // A vision without a range stat of its own (the blindsight here) cannot be applied.
    expect(made.unsupportedBy.ID_T_SHARP).toBe(1);
  });

  it("imports a magic item the app already lists by name, since only the book gives what it does", () => {
    const set = wrap(`
      <element name="Ring of Protection" type="Magic Item" source="Test Book" id="ID_T_RING">
        <description><p>A ring.</p></description>
        <setters><set name="category">Wondrous Items</set><set name="rarity">Rare</set></setters>
        <rules><stat name="ac:misc" value="1" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    expect(options.index.has("srd51:item/ring-of-protection")).toBe(true);
    expect(byId(made, "imp1:item/ring-of-protection").effects).not.toEqual([]);
    expect(made.duplicates).toBe(0);
  });

  it("reads an armor class formula that is the sum of parts with a name of their own", () => {
    const made = parseAurora(
      [
        wrap(`
      <element name="Scalefolk" type="Race" source="Test Book" id="ID_T_SCALEFOLK">
        <description><p>Scales.</p></description>
        <rules><grant type="Racial Trait" id="ID_T_SCALES" /></rules>
      </element>
      <element name="Scales" type="Racial Trait" source="Test Book" id="ID_T_SCALES">
        <description><p>Armor.</p></description>
        <rules>
          <stat name="ac:natural armor scales:base" value="13" />
          <stat name="ac:natural armor scales:dexterity" value="dexterity:modifier" />
          <stat name="ac:natural armor scales" value="ac:natural armor scales:base" />
          <stat name="ac:natural armor scales" value="ac:natural armor scales:dexterity" />
          <stat name="ac:calculation" value="ac:natural armor scales" bonus="calculation" equipped="[armor:none]" />
        </rules>
      </element>`),
      ],
      options,
    );
    expect(byId(made, "imp1:trait/scales").effects).toEqual([
      { type: "unarmoredDefense", base: 13, add: [], shield: true },
    ]);
    expect(made.unsupportedBy.ID_T_SCALES).toBeUndefined();
  });

  it("reads armor class formulas written without base and ability, attunement and bonuses to skills", () => {
    const set = wrap(`
      <element name="Plated Robe" type="Magic Item" source="Test Book" id="ID_T_ROBE">
        <description><p>Armor.</p></description>
        <setters><set name="category">Wondrous Items</set><set name="rarity">Rare</set></setters>
        <rules>
          <stat name="ac:plated robe" value="15" />
          <stat name="ac:plated robe" value="dexterity:modifier" />
          <stat name="ac:calculation" value="ac:plated robe" bonus="calculation" equipped="[armor:none]" />
          <stat name="sleight of hand:misc" value="5" />
          <stat name="stealth:misc" value="2" equipped="[shield:none]" />
        </rules>
      </element>
      <element name="Lucky Gem" type="Magic Item" source="Test Book" id="ID_T_GEM">
        <description><p>Luck.</p></description>
        <setters><set name="category">Wondrous Items</set><set name="rarity">Rare</set></setters>
        <rules>
          <stat name="acrobatics:misc" value="1" />
          <stat name="animal handling:misc" value="1" />
          <stat name="arcana:misc" value="1" />
          <stat name="athletics:misc" value="1" />
          <stat name="deception:misc" value="1" />
          <stat name="history:misc" value="1" />
          <stat name="insight:misc" value="1" />
          <stat name="intimidation:misc" value="1" />
          <stat name="investigation:misc" value="1" />
          <stat name="medicine:misc" value="1" />
          <stat name="nature:misc" value="1" />
          <stat name="perception:misc" value="1" />
          <stat name="performance:misc" value="1" />
          <stat name="persuasion:misc" value="1" />
          <stat name="religion:misc" value="1" />
          <stat name="sleight of hand:misc" value="1" />
          <stat name="stealth:misc" value="1" />
          <stat name="survival:misc" value="1" />
        </rules>
      </element>
      <element name="Mind Gift" type="Racial Trait" source="Test Book" id="ID_T_GIFT">
        <description><p>Attune.</p></description>
        <rules>
          <stat name="attunement:max" value="4" bonus="base" />
          <select type="Ability Score Improvement" name="Improvement" supports="Ability Score Improvement,Class" />
        </rules>
      </element>
      <element name="Mindfolk" type="Race" source="Test Book" id="ID_T_MINDFOLK">
        <description><p>Minds.</p></description>
        <rules><grant type="Racial Trait" id="ID_T_GIFT" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    expect(byId(made, "imp1:item/plated-robe").effects).toEqual([
      { type: "unarmoredDefense", base: 15, add: [], shield: true },
      { type: "modifier", target: "skill", value: 5, skill: "sleight-of-hand" },
    ]);
    // The skill bonus that needs a shield not to be carried is left out.
    expect(made.unsupportedBy.ID_T_ROBE).toBe(1);
    expect(byId(made, "imp1:item/lucky-gem").effects).toEqual([
      { type: "modifier", target: "skill", value: 1 },
    ]);
    expect(byId(made, "imp1:trait/mind-gift").effects).toEqual([
      { type: "attunementMax", value: 4 },
    ]);
    expect(made.unsupportedBy.ID_T_GIFT).toBeUndefined();
  });

  it("takes the race that offers a sub-race as its parent when two races are the same one of the app", () => {
    const set = wrap(`
      <element name="Dwarf" type="Race" source="New Rules" id="ID_T_DWARF_NEW">
        <description><p>Without increases.</p></description>
        <rules><stat name="innate speed" value="25" bonus="base"/></rules>
      </element>
      <element name="Dwarf" type="Race" source="Old Rules" id="ID_T_DWARF_OLD">
        <description><p>With increases.</p></description>
        <rules>
          <stat name="constitution" value="2" requirements="!ID_T_LINE" />
          <select type="Sub Race" name="Line" supports="Dwarf" optional="true" />
        </rules>
      </element>
      <element name="Line Flag" type="Grants" source="Test Book" id="ID_T_LINE" />
      <element name="Dwarf (Deep)" type="Sub Race" source="Old Rules" id="ID_T_DEEP">
        <supports>Dwarf</supports>
        <description><p>Its own.</p></description>
        <rules>
          <grant type="Grants" id="ID_T_LINE" />
          <stat name="strength" value="1" />
        </rules>
      </element>`);
    const made = parseAurora([set], options);
    const deep = byId(made, "imp1:subspecies/dwarf-deep");
    expect(deep.parent).toBe("srd51:species/dwarf");
    // It only adds, and sets the flag that the right race, the second one, tests for.
    expect(deep.data.replacesSpecies).toBeUndefined();
    expect(deep.effects).toEqual([
      { type: "flag", id: "ID_T_DEEP" },
      { type: "flag", id: "ID_T_LINE" },
      { type: "abilityBonus", ability: "str", value: 1 },
    ]);
  });

  it("lets an option of one pack switch rules of another, which ask for it by its Aurora id", () => {
    const folk = wrap(`
      <element name="Plain Folk" type="Race" source="Core" id="ID_T_PLAIN_FOLK">
        <description><p>Fixed.</p></description>
        <rules>
          <stat name="strength" value="2" requirements="!ID_T_OPT_FREE" />
          <select type="Ability Score Improvement" name="Free" supports="Custom Ability Score Increase 2" requirements="ID_T_OPT_FREE" />
        </rules>
      </element>`);
    const extras = wrap(`
      <element name="Free Origin" type="Option" source="Extras" id="ID_T_OPT_FREE">
        <description><p>Choose your own.</p></description>
      </element>
      <element name="Extra Folk" type="Race" source="Extras" id="ID_T_EXTRA_FOLK">
        <description><p>Also fixed.</p></description>
        <rules><stat name="dexterity" value="2" requirements="!ID_T_OPT_FREE" /></rules>
      </element>`);
    const core = parseAurora([folk], { ...options, packId: "impa" });
    const more = parseAurora([extras], { ...options, packId: "impb" });
    const option = byId(more, "impb:option/free-origin");
    expect(option.effects).toContainEqual({ type: "flag", id: "ID_T_OPT_FREE" });
    const index = new Map([
      ...srd51Index,
      ...[...core.entries, ...more.entries].map((e): [string, Entry] => [e.id, e]),
    ]);
    const strength = (on: boolean) => {
      const c = createCharacter("srd51");
      c.choices.species = "impa:species/plain-folk";
      c.classes = [{ classId: "srd51:class/fighter", level: 1 }];
      if (on) c.options = [option.id];
      return deriveSheet(c, index);
    };
    expect(strength(false).abilities.str.bonus).toBe(2);
    const on = strength(true);
    expect(on.abilities.str.bonus).toBe(0);
    expect(on.choices.filter((p) => p.grants === "abilityBonus")).toHaveLength(1);
  });

  it("merges a spell reprinted with other punctuation and with more classes, keeping all the classes", () => {
    const spell = (book: string, aid: string, ending: string, classes: string) => `
      <element name="Mold Dust" type="Spell" source="${book}" id="${aid}">
        <supports>${classes}</supports>
        <description><p>You shape the dust in one of the following ways${ending}</p></description>
        <setters><set name="level">0</set><set name="school">Transmutation</set></setters>
      </element>`;
    const made = parseAurora(
      [
        wrap(
          spell("First Book", "ID_T_DUST_1", ":", "Wizard") +
            spell("Second Book", "ID_T_DUST_2", ".", "Wizard, Sorcerer"),
        ),
      ],
      options,
    );
    const dust = made.entries.filter((e) => e.kind === "spell" && /mold-dust/.test(e.id));
    expect(dust).toHaveLength(1);
    expect(dust[0]?.data.classes).toEqual(
      expect.arrayContaining(["srd51:class/wizard", "srd51:class/sorcerer"]),
    );
  });

  it("grants the spells of a trait from their level, also when the spells are in other files", () => {
    const set = wrap(`
      <element name="Legacy of Dis" type="Racial Trait" source="Test Book" id="ID_T_LEGACY">
        <description><p>You know a cantrip, and more later.</p></description>
        <rules>
          <grant type="Spell" id="ID_PHB_SPELL_THAUMATURGY" />
          <grant type="Spell" id="ID_PHB_SPELL_DISGUISE_SELF" level="3" />
          <grant type="Spell" id="ID_PHB_SPELL_NO_SUCH_THING" level="5" />
        </rules>
      </element>
      <element name="Dis Folk" type="Race" source="Test Book" id="ID_T_DIS_FOLK">
        <description><p>Of Dis.</p></description>
        <rules><grant type="Racial Trait" id="ID_T_LEGACY" /></rules>
      </element>`);
    const made = parseAurora([set], options);
    expect(byId(made, "imp1:trait/legacy-of-dis").effects).toEqual([
      { type: "grantSpell", spell: "srd51:spell/thaumaturgy" },
      // The cantrip is cast at will; the spell of the 1st level that comes later, once between rests.
      { type: "grantSpell", spell: "srd51:spell/disguise-self", minLevel: 3, free: true },
    ]);
  });

  it("gives entries that share a name the same ids whatever the order or the rest of the files", () => {
    const named = (aid: string, text: string) => `
      <element name="Charisma" type="Racial Trait" source="Book" id="${aid}">
        <description><p>${text}</p></description>
      </element>`;
    const race = (traits: string[]) => `
      <element name="Folk" type="Race" source="Book" id="ID_T_FOLK">
        <description><p>Folk.</p></description>
        <rules>${traits.map((t) => `<grant type="Racial Trait" id="${t}" />`).join("")}</rules>
      </element>`;
    const a = named("ID_T_A_CHA", "First.");
    const b = named("ID_T_B_CHA", "Second.");
    const idsOf = (xml: string[]) => {
      const made = parseAurora([wrap(xml.join(""))], options);
      return Object.fromEntries(Object.entries(made.aids).filter(([aid]) => aid.endsWith("_CHA")));
    };
    const together = idsOf([race(["ID_T_B_CHA", "ID_T_A_CHA"]), b, a]);
    expect(together).toEqual({
      ID_T_A_CHA: "imp1:trait/charisma",
      ID_T_B_CHA: "imp1:trait/charisma-2",
    });
    // Another order of the files, and one more element of the same name that nothing grants.
    expect(idsOf([race(["ID_T_A_CHA", "ID_T_B_CHA"]), a, b])).toEqual(together);
    const more = named("ID_T_0_CHA", "Zeroth.");
    const withMore = idsOf([race(["ID_T_B_CHA", "ID_T_A_CHA"]), b, a, more]);
    // The one that comes first by its Aurora id takes the plain name; the others keep their order.
    expect(withMore.ID_T_B_CHA).toBe("imp1:trait/charisma-3");
  });

  it("puts a space after a label written as a span, which the files leave out", () => {
    const set = wrap(`
      <element name="Labelled" type="Background" source="Test Book" id="ID_T_LABELLED">
        <description>
          <p>
            <span class="feature">Speed.</span>You move fast.
            <span class="feature">Eyes.</span>You see well.
          </p>
        </description>
      </element>`);
    const made = parseAurora([set], options);
    expect(made.strings["imp1:background/labelled.desc"]).toBe(
      "Speed. You move fast. Eyes. You see well.",
    );
  });

  it("keeps the schools a subclass caster is limited to", () => {
    const knight = wrap(`
      <element name="School Knight" type="Archetype" source="Test Book" id="ID_SCK">
        <supports>Martial Archetype</supports>
        <description><p>A fighter who casts.</p></description>
        <rules><grant type="Archetype Feature" id="ID_SCK_CAST" level="3" /></rules>
      </element>
      <element name="Spellcasting" type="Archetype Feature" source="Test Book" id="ID_SCK_CAST">
        <supports>Fighter</supports>
        <description><p>You cast.</p></description>
        <spellcasting name="School Knight" ability="Intelligence"><list>Wizard,(Abjuration||Evocation)</list></spellcasting>
        <rules>
          <stat name="school knight:spellcasting:slots:1" value="2" level="3" />
          <select type="Spell" name="Spell (School Knight)" supports="Wizard" level="3" number="3" spellcasting="School Knight" />
        </rules>
      </element>`);
    const made = parseAurora([knight], options);
    expect(subclassData(byId(made, "imp1:subclass/school-knight")).spellcasting).toMatchObject({
      list: "srd51:class/wizard",
      schools: ["abjuration", "evocation"],
    });
  });

  it("gives a subclass of a class that does not cast its own spellcasting", () => {
    const knight = wrap(`
      <element name="Spell Knight" type="Archetype" source="Test Book" id="ID_SK">
        <supports>Martial Archetype</supports>
        <description><p>A fighter who casts.</p></description>
        <rules><grant type="Archetype Feature" id="ID_SK_CAST" level="3" /></rules>
      </element>
      <element name="Spellcasting" type="Archetype Feature" source="Test Book" id="ID_SK_CAST">
        <supports>Fighter</supports>
        <description><p>You cast.</p></description>
        <spellcasting name="Spell Knight" ability="Intelligence"><list known="true">Wizard</list></spellcasting>
        <rules>
          <stat name="spell knight:spellcasting:slots:1" value="2" level="3" />
          <stat name="spell knight:spellcasting:slots:1" value="1" level="4" />
          <stat name="spell knight:spellcasting:slots:1" value="1" level="7" />
          <stat name="spell knight:spellcasting:slots:2" value="2" level="7" />
          <select type="Spell" name="Cantrip (Spell Knight)" supports="Wizard, 0" level="3" number="2" spellcasting="Spell Knight" />
          <select type="Spell" name="Spell (Spell Knight)" supports="Wizard" level="3" number="3" spellcasting="Spell Knight" />
          <select type="Spell" name="Spell (Spell Knight)" supports="Wizard" level="4" spellcasting="Spell Knight" />
        </rules>
      </element>`);
    const made = parseAurora([knight], options);
    const sub = byId(made, "imp1:subclass/spell-knight");
    expect(sub.parent).toBe("srd51:class/fighter");
    const data = subclassData(sub);
    expect(data.spellcasting).toEqual({
      ability: "int",
      list: "srd51:class/wizard",
      startsAtLevel: 3,
      kind: "third",
    });
    const row = (level: number) => data.levels.find((l) => l.level === level);
    expect(row(3)).toMatchObject({
      cantripsKnown: 2,
      spellsKnown: 3,
      spellSlots: [2, 0, 0, 0, 0, 0, 0, 0, 0],
    });
    expect(row(4)?.spellSlots).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(row(7)?.spellSlots).toEqual([4, 2, 0, 0, 0, 0, 0, 0, 0]);

    // It works in a character: a fighter of level 3 with this subclass casts.
    const index = new Map([...srd51Index, ...made.entries.map((e) => [e.id, e] as const)]);
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/fighter", level: 3, subclassId: sub.id }];
    const sheet = deriveSheet(c, index);
    expect(sheet.spellcasters).toHaveLength(1);
    expect(sheet.spellcasters[0]?.cantripsKnown).toBe(2);
    expect(sheet.spellSlots).toEqual([2, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("tells apart entries that share a name by their book", () => {
    const twice = wrap(`
      <element name="Pebblekin" type="Race" source="First Book" id="ID_A_PEBBLE">
        <description><p>From the first book.</p></description>
        <rules><stat name="strength" value="1" /></rules>
      </element>
      <element name="Pebblekin" type="Race" source="Second Book" id="ID_B_PEBBLE">
        <description><p>From the second book.</p></description>
        <rules><stat name="dexterity" value="1" /></rules>
      </element>
      <element name="Loneliest" type="Race" source="First Book" id="ID_A_LONE">
        <description><p>Only one.</p></description>
      </element>`);
    const made = parseAurora([twice], options);
    expect(made.strings["imp1:species/pebblekin.name"]).toBe("Pebblekin (First Book)");
    expect(made.strings["imp1:species/pebblekin-2.name"]).toBe("Pebblekin (Second Book)");
    expect(made.strings["imp1:species/loneliest.name"]).toBe("Loneliest");
  });

  it("works in a character sheet", () => {
    const pack = parsePack({
      manifest: {
        id: "imp1",
        ruleset: "custom",
        version: "1",
        license: "Personal",
        attribution: "x",
      },
      entries: result.entries,
    });
    const index = indexPacks(...srd51Packs, pack);
    const c = createCharacter("srd51");
    c.classes = [
      { classId: "imp1:class/tinkerer", level: 3, subclassId: "imp1:subclass/clockwork" },
    ];
    c.abilityBase = { str: 10, dex: 12, con: 14, int: 16, wis: 10, cha: 8 };
    const sheet = deriveSheet(c, index);
    expect(sheet.warnings).toEqual([]);
    expect(sheet.hitPoints.hitDice).toEqual({ d8: 3 });
    expect(sheet.features).toEqual(
      expect.arrayContaining([
        "imp1:feature/spellcasting",
        "imp1:feature/gadgets",
        "imp1:feature/spring-loaded",
      ]),
    );
    expect(sheet.spellcasting).toMatchObject({ classId: "imp1:class/tinkerer", ability: "int" });
    expect(sheet.spellSlots).toEqual([3, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(sheet.spellcasting?.lists.alwaysPrepared).toEqual(["imp1:spell/glimmer"]);
  });
});

describe("options and errors", () => {
  it("leaves out what the app already has", () => {
    const only = wrap(`
      <element name="Fireball" type="Spell" source="Test Book" id="ID_X_FIREBALL">
        <supports>Wizard</supports><description><p>x</p></description>
        <setters><set name="level">3</set><set name="school">Evocation</set></setters>
      </element>`);
    const result = parseAurora([only], options);
    expect(result.entries).toHaveLength(0);
    expect(result.duplicates).toBe(1);
  });

  it("recognises an SRD spell by the name the books give it", () => {
    // Curly quotes, and the names of the wizards that the SRD leaves out.
    const names = [
      "Hunter’s Mark",
      "Heroes’ Feast",
      "Melf’s Acid Arrow",
      "Tasha’s Hideous Laughter",
      "Bigby’s Hand",
      "Nystul’s Magic Aura",
    ];
    for (const [i, name] of names.entries()) {
      const only = wrap(`
      <element name="${name}" type="Spell" source="Test Book" id="ID_X_SPELL_${i}">
        <supports>Wizard</supports><description><p>x</p></description>
        <setters><set name="level">3</set><set name="school">Evocation</set></setters>
      </element>`);
      const result = parseAurora([only], options);
      expect(result.entries, name).toHaveLength(0);
      expect(result.duplicates, name).toBe(1);
    }
  });

  it("keeps what Aurora adds to the entries of the SRD it is paired with", () => {
    const only = wrap(`
      <element name="Intimidating Presence" type="Archetype Feature" source="Test Book" id="ID_WOTC_PHB_ARCHETYPE_FEATURE_PATH_OF_THE_BERSERKER_INTIMIDATING_PRESENCE">
        <description><p>x</p></description>
        <sheet action="Action" />
        <rules>
          <stat name="intimidating presence:dc" value="8" />
          <stat name="intimidating presence:dc" value="proficiency" />
          <stat name="intimidating presence:dc" value="charisma:modifier" />
        </rules>
      </element>
      <element name="Font of Magic" type="Class Feature" source="Test Book" id="ID_WOTC_PHB_CLASS_FEATURE_SORCERER_FONT_OF_MAGIC">
        <description><p>x</p></description>
        <sheet action="Bonus Action" />
      </element>
      <element name="Draconic Ancestry (Black)" type="Racial Trait" source="Test Book" id="ID_RACIAL_TRAIT_DRACONIC_ANCESTRY_BLACK">
        <description><p>x</p></description>
        <rules><stat inline="true" name="draconic-ancestry:damage type" value="Acid" /></rules>
      </element>
      <element name="Rage" type="Class Feature" source="Test Book" id="ID_WOTC_PHB_CLASS_FEATURE_BARBARIAN_RAGE">
        <description><p>x</p></description>
        <rules>
          <stat name="barbarian rage:count" value="2" level="1" />
          <stat name="barbarian rage:count" value="1" level="3" />
        </rules>
      </element>`);
    const result = parseAurora([only], options);
    // Nothing is made for them: the entries are the SRD's.
    expect(result.entries).toHaveLength(0);
    const presence = result.overlays["srd51:feature/intimidating-presence"];
    expect(presence?.effects).toEqual([
      { type: "featureValue", name: "intimidating presence:dc", term: 8 },
      { type: "featureValue", name: "intimidating presence:dc", term: { of: "proficiency" } },
      { type: "featureValue", name: "intimidating presence:dc", term: { mod: "cha" } },
    ]);
    // The SRD already says Intimidating Presence is an action; it does not say it for Font of Magic.
    expect(presence?.activation).toBeUndefined();
    expect(result.overlays["srd51:feature/font-of-magic"]).toEqual({ activation: "bonus" });
    // A count that grows at the levels is written as steps to add, and keeps them.
    expect(result.overlays["srd51:feature/rage"]?.effects).toEqual([
      { type: "featureValue", name: "barbarian rage:count", term: 2, minLevel: 1 },
      { type: "featureValue", name: "barbarian rage:count", term: 1, minLevel: 3 },
    ]);
    // A word, like the damage type of an ancestry, is in the SRD already.
    expect(result.overlays["srd51:trait/draconic-ancestry-black"]).toBeUndefined();
  });

  it("recognises a subclass of the SRD that the book names otherwise", () => {
    // `College of Lore` is the SRD's `Lore`: the table of pairs says so, the name does not.
    const only = wrap(`
      <element name="College of Lore" type="Archetype" source="Test Book" id="ID_WOTC_PHB_ARCHETYPE_COLLEGE_OF_LORE">
        <supports>Bard</supports><description><p>x</p></description>
      </element>`);
    const result = parseAurora([only], options);
    expect(result.entries.some((e) => e.kind === "subclass")).toBe(false);
    expect(result.duplicates).toBe(1);
    expect(result.existing.ID_WOTC_PHB_ARCHETYPE_COLLEGE_OF_LORE).toBe("srd51:subclass/lore");
  });

  it("takes a creature of a 2024 or 2025 book for the 2024 SRD's, not the 2014 one with the same name", () => {
    const companion = (id: string, source: string, name = "Badger") => `
      <element name="${name}" type="Companion" source="${source}" id="${id}">
        <description/><setters><set name="strength">10</set><set name="hp">5 (1d4 + 3)</set></setters>
      </element>`;
    const both = wrap(
      companion("ID_WOTC_MM25_COMPANION_BADGER", "Monster Manual (2025)") +
        companion("ID_WOTC_MM25_COMPANION_NEWT", "Monster Manual (2025)", "Newt") +
        companion("ID_WOTC_MM25_COMPANION_PIRANHA", "Monster Manual (2025)", "Piranha") +
        companion("ID_WOTC_PHB_COMPANION_BADGER", "Player’s Handbook"),
    );
    const entry = (id: string, kind: string) =>
      ({ id, kind, effects: [], data: {} }) as unknown as Entry;
    const index = new Map([
      ...options.index,
      ["srd51:monster/badger", entry("srd51:monster/badger", "monster")],
      ["srd51:monster/newt", entry("srd51:monster/newt", "monster")],
    ]);
    const names: Record<string, string> = {
      "srd51:monster/badger": "Badger",
      "srd52:monster/badger": "Badger",
      "srd51:monster/newt": "Newt",
      "srd52:monster/piranha": "Piranha",
    };
    const twinOptions = {
      ...options,
      index,
      nameOf: (id: string) => names[id] ?? options.nameOf(id),
      monsters2024: ["srd52:monster/badger", "srd52:monster/piranha"],
    };
    const result = parseAurora([both], twinOptions);
    // 2025: the 2024 SRD's Badger. The 2014 SRD's Newt is not a twin, so the Newt stays an entry of the pack; so does
    // the Piranha, which only the 2024 SRD has (it was always an entry, with the uses its book gives).
    expect(result.existing.ID_WOTC_MM25_COMPANION_BADGER).toBe("srd52:monster/badger");
    expect(result.existing.ID_WOTC_MM25_COMPANION_NEWT).toBeUndefined();
    expect(result.existing.ID_WOTC_MM25_COMPANION_PIRANHA).toBeUndefined();
    expect(result.entries.filter((e) => e.kind === "monster")).toHaveLength(2);
    // 2014: the 2014 SRD's, as before.
    expect(result.existing.ID_WOTC_PHB_COMPANION_BADGER).toBe("srd51:monster/badger");
    // Without the list of 2024 monsters every element is matched by name, as it always was.
    const old = parseAurora([both], { ...twinOptions, monsters2024: undefined });
    expect(old.existing.ID_WOTC_MM25_COMPANION_BADGER).toBe("srd51:monster/badger");
  });

  it("still makes a spell the SRD does not have", () => {
    const only = wrap(`
      <element name="Booming Blade" type="Spell" source="Test Book" id="ID_X_BOOMING">
        <supports>Wizard</supports><description><p>x</p></description>
        <setters><set name="level">0</set><set name="school">Evocation</set></setters>
      </element>`);
    const result = parseAurora([only], options);
    expect(result.entries.some((e) => e.kind === "spell")).toBe(true);
    expect(result.duplicates).toBe(0);
  });

  it("rejects text that is not an Aurora file", () => {
    expect(() => parseAurora(["not xml at all <<"], options)).toThrow(AuroraParseError);
    expect(() => parseAurora(["<other><x/></other>"], options)).toThrow(AuroraParseError);
  });
});

const LEGACY = wrap(`
  <element name="Test Smith" type="Class" source="Test Book" id="ID_L_CLASS_SMITH">
    <description><p>Makes things.</p></description>
    <setters><set name="hd">d8</set></setters>
    <rules>
      <grant type="Class Feature" id="ID_L_FEATURE_SPECIALIST" level="3" />
    </rules>
  </element>
  <element name="Test Smith" type="Class" source="Other Book" id="ID_L_CLASS_SMITH_2">
    <description><p>Makes things, another way.</p></description>
    <setters><set name="hd">d8</set></setters>
    <rules>
      <grant type="Class Feature" id="ID_L_FEATURE_SPECIALIST_2" level="3" />
    </rules>
  </element>
  <element name="Specialist" type="Class Feature" source="Test Book" id="ID_L_FEATURE_SPECIALIST">
    <description><p>Pick a specialty.</p></description>
    <rules><select type="Archetype" name="Specialty" supports="Specialty, !Other Version" /></rules>
  </element>
  <element name="Specialist" type="Class Feature" source="Other Book" id="ID_L_FEATURE_SPECIALIST_2">
    <description><p>Pick a specialty.</p></description>
    <rules><select type="Archetype" name="Specialty" supports="Specialty, !Base Version" /></rules>
  </element>
  <element name="Gilder" type="Archetype" source="Test Book" id="ID_L_ARCH_GILDER">
    <supports>Specialty, Base Version</supports>
    <description><p>Gold work.</p></description>
  </element>
  <element name="Gilder" type="Archetype" source="Other Book" id="ID_L_ARCH_GILDER_2">
    <supports>Specialty, Other Version</supports>
    <description><p>Gold work, the other way.</p></description>
  </element>
  <element name="Merfolk" type="Race" source="Test Book" id="ID_L_RACE_MERFOLK">
    <description><p>Of the water.</p></description>
    <rules>
      <grant type="Racial Trait" id="ID_L_TRAIT_CREED" />
      <grant type="Proficiency" id="ID_PROFICIENCY_WEAPON_PROFICIENCY_CROSSBOW_HAND" />
    </rules>
  </element>
  <element name="Creed" type="Racial Trait" source="Test Book" id="ID_L_TRAIT_CREED">
    <description><p>Choose a creed.</p></description>
    <rules><select type="Sub Race" name="Creed" supports="Tide Creed" /></rules>
  </element>
  <element name="Blue Tide" type="Sub Race" source="Test Book" id="ID_L_SUB_BLUE">
    <supports>Tide Creed</supports>
    <description><p>Deep water.</p></description>
  </element>
  <element name="Thunder Cannon" type="Weapon" source="Test Book" id="ID_L_WEAPON_CANNON">
    <supports>ID_INTERNAL_WEAPON_CATEGORY_FIREARM, ID_INTERNAL_DAMAGE_TYPE_PIERCING</supports>
    <description><p>Boom.</p></description>
    <setters>
      <set name="cost" currency="gp">100</set>
      <set name="damage" type="piercing">2d6</set>
      <set name="range">150/500</set>
    </setters>
  </element>
  <element name="Weapon, +2" type="Magic Item" source="Test Book" id="ID_L_MAGIC_WEAPON_2">
    <description><p>You have a +2 bonus to attack and damage rolls made with this magic weapon.</p></description>
    <setters>
      <set name="category">Magic Weapons</set>
      <set name="type" addition="any">Weapon</set>
      <set name="rarity">Rare</set>
      <set name="enhancement">2</set>
      <set name="weapon">ID_INTERNAL_WEAPON_CATEGORY_SIMPLE_MELEE||ID_INTERNAL_WEAPON_CATEGORY_MARTIAL_MELEE</set>
    </setters>
  </element>
  <element name="Ring of Testing" type="Magic Item" source="Test Book" id="ID_L_MAGIC_RING">
    <description><p>It glows when you pass a test.</p></description>
    <setters>
      <set name="category">Rings</set>
      <set name="type">Ring</set>
      <set name="rarity">Very Rare</set>
      <set name="attunement">true</set>
      <set name="cost" currency="gp">0</set>
    </setters>
  </element>
  <element name="Potion of Testing" type="Magic Item" source="Test Book" id="ID_L_MAGIC_POTION">
    <description><p>You regain 4d4 + 4 hit points when you drink this potion.</p></description>
    <setters>
      <set name="category">Potions</set>
      <set name="type">Potion</set>
      <set name="rarity">Uncommon</set>
    </setters>
  </element>
  <element name="Auril" type="Deity" source="Test Book" id="ID_L_DEITY_AURIL">
    <description><p class="flavor">goddess of winter</p></description>
    <setters>
      <set name="setting">Test Realms</set>
      <set name="alignment">NE</set>
      <set name="domains">Nature, Tempest</set>
      <set name="symbol">A snowflake</set>
    </setters>
  </element>
  <element name="Custom Folk" type="Race" source="Test Book" id="ID_L_RACE_CUSTOM">
    <description><p>Build your own.</p></description>
    <rules>
      <select type="Ability Score Improvement" name="Increase +2" supports="Custom Ability Score Increase 2" requirements="!ID_INTERNAL_GRANTS_BACKGROUND_ASI" />
      <select type="Ability Score Improvement" name="Increase +1" supports="Custom Ability Score Increase 1" requirements="ID_OPTION_NEVER_HELD" />
    </rules>
  </element>
  <element name="Gifted Folk" type="Race" source="Test Book" id="ID_L_RACE_GIFTED">
    <description><p>With a feat.</p></description>
    <rules>
      <select type="Feat" name="Feat (Gifted)" />
      <select type="Feat" name="Origin Feat" supports="Origin" />
      <grant type="Feat" id="ID_L_FEAT_TOUGH" />
    </rules>
  </element>
  <element name="Tough" type="Feat" source="Test Book" id="ID_L_FEAT_TOUGH">
    <description><p>You are tough.</p></description>
  </element>
  <element name="Lucky" type="Feat" source="Test Book" id="ID_L_FEAT_LUCKY">
    <supports>Origin</supports>
    <description><p>You are lucky.</p></description>
  </element>
  <element name="Stonefolk" type="Race" source="Test Book" id="ID_L_RACE_STONE">
    <description><p>Hard to hurt.</p></description>
    <rules>
      <grant type="Condition" id="ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_NECROTIC" />
      <grant type="Condition" id="ID_INTERNAL_CONDITION_DAMAGE_IMMUNITY_POISON" />
      <grant type="Condition" id="ID_INTERNAL_CONDITION_DAMAGE_VULNERAILITY_FIRE" />
      <grant type="Condition" id="ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_SLASHING" equipped="[armor:heavy]" />
      <grant type="Condition" id="ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_COLD" equipped="[shield:any]" />
    </rules>
  </element>
  <element name="Grim Touch" type="Spell" source="Test Book" id="ID_L_SPELL_GRIM">
    <supports>Wizard</supports>
    <description><p>A cold hand.</p></description>
    <setters><set name="level">0</set><set name="school">Necromancy</set></setters>
  </element>
  <element name="Light Dab" type="Spell" source="Test Book" id="ID_L_SPELL_DAB">
    <supports>Wizard</supports>
    <description><p>A spark.</p></description>
    <setters><set name="level">0</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Gravefolk" type="Race" source="Test Book" id="ID_L_RACE_GRAVE">
    <description><p>Of the tombs.</p></description>
    <rules>
      <select type="Spell" name="Cantrip" supports="0,Necromancy" />
      <select type="Spell" name="Another" supports="(0||1),(Evocation||Illusion),Wizard" />
      <select type="Spell" name="Per slot" supports="$(spellcasting:slots),Wizard" />
    </rules>
  </element>
  <element name="Toolfolk" type="Race" source="Test Book" id="ID_L_RACE_TOOLS">
    <description><p>Handy.</p></description>
    <rules>
      <select type="Proficiency" name="Tool" supports="Gaming Set||Musical Instrument" number="2" />
      <select type="Proficiency" name="Odd" supports="Simple||Tool" />
      <grant type="Proficiency" id="ID_PROFICIENCY_ARMOR_PROFICIENCY_SHIELD" />
    </rules>
  </element>
  <element name="Dune Race" type="Race" source="Test Book" id="ID_V_RACE">
    <description><p>Of the dunes.</p></description>
    <rules>
      <stat name="strength" value="2" requirements="!(ID_V_FLAG||ID_V_OTHER)" />
      <stat name="constitution" value="1" />
      <grant type="Racial Trait" id="ID_V_TRAIT_OLD" requirements="!ID_V_FLAG" />
      <select type="Race Variant" name="Variant" supports="Dune Variant" optional="true" />
    </rules>
  </element>
  <element name="Old Trick" type="Racial Trait" source="Test Book" id="ID_V_TRAIT_OLD">
    <description><p>An old trick.</p></description>
  </element>
  <element name="New Trick" type="Racial Trait" source="Test Book" id="ID_V_TRAIT_NEW">
    <description><p>A new trick.</p></description>
  </element>
  <element name="Variant Flag" type="Grants" source="Internal" id="ID_V_FLAG" />
  <element name="Dune Wanderer" type="Race Variant" source="Test Book" id="ID_V_VARIANT">
    <supports>Dune Variant</supports>
    <description><p>Of the far dunes.</p></description>
    <rules>
      <grant type="Grants" id="ID_V_FLAG" />
      <grant type="Racial Trait" id="ID_V_TRAIT_NEW" />
      <stat name="dexterity" value="2" />
    </rules>
  </element>
  <element name="Dwarf" type="Race" source="Test Book" id="ID_V_DWARF">
    <description><p>Already in the app.</p></description>
    <rules>
      <stat name="constitution" value="2" requirements="!ID_V_FLAG2" />
      <select type="Race Variant" name="Variant" supports="Dwarf Variant" optional="true" />
    </rules>
  </element>
  <element name="Flag Two" type="Grants" source="Internal" id="ID_V_FLAG2" />
  <element name="Scholar Dwarf" type="Race Variant" source="Test Book" id="ID_V_SCHOLAR">
    <supports>Dwarf Variant</supports>
    <description><p>Bookish.</p></description>
    <rules>
      <grant type="Grants" id="ID_V_FLAG2" />
      <stat name="intelligence" value="2" />
    </rules>
  </element>
  <element name="Ring of Warding" type="Magic Item" source="Test Book" id="ID_L_MAGIC_WARD">
    <description><p>Wards you.</p></description>
    <setters><set name="category">Rings</set><set name="type">Ring</set><set name="rarity">Rare</set><set name="attunement">true</set></setters>
    <rules>
      <stat name="ac:misc" value="1" />
      <stat name="strength:save:misc" value="1" />
      <stat name="dexterity:save:misc" value="1" />
      <stat name="constitution:save:misc" value="1" />
      <stat name="intelligence:save:misc" value="1" />
      <stat name="wisdom:save:misc" value="1" />
      <stat name="charisma:save:misc" value="1" />
      <grant type="Condition" id="ID_INTERNAL_CONDITION_DAMAGE_RESISTANCE_FIRE" />
      <stat name="spellcasting:attack" value="2" />
    </rules>
  </element>
  <element name="Belt of Might" type="Magic Item" source="Test Book" id="ID_L_MAGIC_BELT">
    <description><p>Strong.</p></description>
    <setters><set name="category">Wondrous Items</set><set name="type">Wondrous Item</set><set name="rarity">Rare</set></setters>
    <rules>
      <stat name="strength:score:set" value="21" bonus="base" />
      <stat name="ac:armored:enhancement" value="1" bonus="enhancement" />
      <stat name="ac:shield" value="2" bonus="enhancement" />
      <stat name="intelligence" value="1" />
    </rules>
  </element>
  <element name="Echo Bolt" type="Spell" source="Test Book" id="ID_R_SPELL_ECHO_1">
    <supports>Wizard</supports>
    <description><p>A bolt of sound.</p></description>
    <setters><set name="level">0</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Echo Bolt" type="Spell" source="Another Book" id="ID_R_SPELL_ECHO_2">
    <supports>Wizard</supports>
    <description><p>A  bolt of  sound.</p></description>
    <setters><set name="level">0</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Edge Bolt" type="Spell" source="Test Book" id="ID_R_SPELL_EDGE_1">
    <supports>Wizard</supports>
    <description><p>A bolt of edges.</p></description>
    <setters><set name="level">0</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Edge Bolt" type="Spell" source="Another Book" id="ID_R_SPELL_EDGE_2">
    <supports>Wizard</supports>
    <description><p>A bolt of sharper edges.</p></description>
    <setters><set name="level">0</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Reborn Bolt" type="Spell" source="Test Book" id="ID_R_SPELL_REBORN_OLD">
    <supports>Wizard</supports>
    <description><p>The old words.</p></description>
    <setters><set name="level">1</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Reborn Bolt" type="Spell" source="Test Book (2024)" id="ID_R_SPELL_REBORN_NEW">
    <supports>Wizard</supports>
    <description><p>The new words.</p></description>
    <setters><set name="level">1</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Brand New Bolt" type="Spell" source="Test Book (2024)" id="ID_R_SPELL_BRANDNEW">
    <supports>Wizard</supports>
    <description><p>Only in the new book.</p></description>
    <setters><set name="level">1</set><set name="school">Evocation</set></setters>
  </element>
  <element name="Many Times" type="Feat" source="Test Book" id="ID_R_FEAT_MANY">
    <requirements>[character:4]</requirements>
    <description><p>You can take this again.</p></description>
  </element>
  <element name="Many Times" type="Feat" source="Test Book" id="ID_R_FEAT_MANY_2">
    <requirements>ID_R_FEAT_MANY</requirements>
    <description><p>You can take this again.</p></description>
  </element>
  <element name="Echo Folk" type="Race" source="Test Book" id="ID_R_RACE_ECHO">
    <description><p>They hear things.</p></description>
    <rules><grant type="Spell" id="ID_R_SPELL_ECHO_2" /></rules>
  </element>
  <element name="Feat Unlocker" type="Item" source="Test Book" id="ID_R_ITEM_UNLOCKER">
    <description><p>Bookkeeping.</p></description>
  </element>
  <element name="Test Proficiency" type="Proficiency" source="Internal" id="ID_L_PROF" />
  <element name="Test Rule" type="Rule" source="Internal" id="ID_L_RULE" />`);

describe("collections written for other readers", () => {
  const result = parseAurora([LEGACY], options);

  it("keeps each version of a class with its own archetypes, even when tags exclude each other", () => {
    const parents = result.entries
      .filter((e) => e.kind === "subclass")
      .map((e) => [e.id, e.parent] as const);
    expect(parents).toHaveLength(2);
    expect(new Set(parents.map(([, parent]) => parent)).size).toBe(2);
  });

  it("finds the race that offers a sub-race through one of its traits", () => {
    const sub = byId(result, "imp1:subspecies/blue-tide");
    expect(sub.parent).toBe("imp1:species/merfolk");
    expect(result.skipped["Sub Race"]).toBeUndefined();
  });

  it("maps a proficiency written in another word order, and a firearm with no other category", () => {
    const race = byId(result, "imp1:species/merfolk");
    expect(race.effects).toContainEqual({
      type: "proficiency",
      category: "weapon",
      target: "hand-crossbows",
    });
    expect(itemData(byId(result, "imp1:item/thunder-cannon")).weapon).toMatchObject({
      category: "martial",
      kind: "ranged",
      range: { normal: 150, long: 500 },
    });
  });

  it("imports magic items as items, with their rarity and attunement in the text", () => {
    const ring = byId(result, "imp1:item/ring-of-testing");
    expect(itemData(ring).category).toBe("rings");
    expect(ring.data).toMatchObject({ rarity: "very-rare", attunement: true });
    expect(result.strings["imp1:item/ring-of-testing.desc"]).toBe(
      "Ring, very rare (requires attunement)\n\nIt glows when you pass a test.",
    );
  });

  it("reads the dice a potion heals with, and only for a potion", () => {
    expect(byId(result, "imp1:item/potion-of-testing").data).toMatchObject({
      use: { heal: "4d4+4" },
    });
    expect(byId(result, "imp1:item/ring-of-testing").data.use).toBeUndefined();
    expect(healingDice("You regain 2d4 + 2 hit points.")).toBe("2d4+2");
    expect(healingDice("The target regains 10 hit points.")).toBeUndefined();
  });

  it("imports a magic weapon as an enchantment that gives a bonus", () => {
    const weapon = byId(result, "imp1:item/weapon-2");
    expect(weapon.data).toMatchObject({ rarity: "rare", enchants: true, enhancement: 2 });
    const ring = byId(result, "imp1:item/ring-of-testing");
    expect(ring.data.enchants).toBeUndefined();
    expect(ring.data.enhancement).toBeUndefined();
  });

  it("imports deities, with the alignment the app knows and a line of facts", () => {
    const deity = byId(result, "imp1:deity/auril");
    expect(deity.data).toMatchObject({
      alignment: "srd51:alignment/neutral-evil",
      domains: "Nature, Tempest",
    });
    expect(result.strings["imp1:deity/auril.desc"]).toContain(
      "Test Realms \u00b7 Neutral Evil \u00b7 Domains: Nature, Tempest \u00b7 Symbol: A snowflake",
    );
  });

  it("reads Tasha's custom ability increase as a choice of any ability", () => {
    const race = byId(result, "imp1:species/custom-folk");
    const choice = {
      type: "choice",
      choose: 1,
      grants: "abilityBonus",
      from: ["str", "dex", "con", "int", "wis", "cha"],
    };
    // Each is behind its requirement: the +2 unless a background gives the increases, the other
    // only when something says so.
    expect(race.effects).toEqual([
      {
        type: "when",
        requires: "!ID_INTERNAL_GRANTS_BACKGROUND_ASI",
        effects: [{ ...choice, id: "species-1", value: 2 }],
      },
      {
        type: "when",
        requires: "ID_OPTION_NEVER_HELD",
        effects: [{ ...choice, id: "species-2", value: 1 }],
      },
    ]);
  });

  it("reads a feat choice and a granted feat", () => {
    const race = byId(result, "imp1:species/gifted-folk");
    expect(race.effects).toEqual([
      { type: "choice", id: "species-1", choose: 1, grants: "feat", from: [] },
      { type: "choice", id: "species-2", choose: 1, grants: "feat", from: ["imp1:feat/lucky"] },
      { type: "trait", id: "imp1:feat/tough" },
    ]);
  });

  it("reads resistances, immunities and vulnerabilities", () => {
    const race = byId(result, "imp1:species/stonefolk");
    expect(race.effects).toEqual([
      { type: "defense", kind: "resistance", damage: "necrotic" },
      { type: "defense", kind: "immunity", damage: "poison" },
      { type: "defense", kind: "vulnerability", damage: "fire" },
      // Only with heavy armor; what hangs on something else is left out, not given always.
      { type: "defense", kind: "resistance", damage: "slashing", when: "heavyArmor" },
    ]);
    expect(result.unsupportedBy.ID_L_RACE_STONE).toBe(1);
  });

  it("offers the spells a select asks for by level, school, class and alternatives", () => {
    const race = byId(result, "imp1:species/gravefolk");
    const picks = race.effects.flatMap((e) => (e.type === "choice" ? [e.from] : []));
    expect(picks).toHaveLength(2); // the one that depends on spell slots is left out
    expect(picks[0]).toContain("imp1:spell/grim-touch");
    expect(picks[0]).toContain("srd51:spell/chill-touch");
    expect(picks[0]).not.toContain("imp1:spell/light-dab");
    expect(picks[1]).toContain("imp1:spell/light-dab");
    expect(picks[1]).toContain("srd51:spell/magic-missile");
    expect(picks[1]).not.toContain("imp1:spell/grim-touch");
  });

  it("offers groups of tools, and finds the shield proficiency", () => {
    const race = byId(result, "imp1:species/toolfolk");
    const choices = race.effects.flatMap((e) => (e.type === "choice" ? [e] : []));
    expect(choices).toHaveLength(1); // "Simple||Tool" mixes weapons in and is left alone
    expect(choices[0]).toMatchObject({ choose: 2, grants: "proficiency" });
    expect(choices[0]?.from).toContain("tool:dice-set");
    expect(choices[0]?.from).toContain("tool:lute");
    expect(choices[0]?.from).not.toContain("tool:thieves-tools");
    expect(race.effects).toContainEqual({
      type: "proficiency",
      category: "armor",
      target: "shields",
    });
  });

  it("reads a requirement that negates a whole group", () => {
    const held = new Set(["B"]);
    expect(requirementsMet("!(A||B)", held)).toBe(false);
    expect(requirementsMet("!(A||B)", new Set(["C"]))).toBe(true);
    expect(requirementsMet("A,!B", new Set(["A"]))).toBe(true);
    expect(requirementsMet("A,!B", new Set(["A", "B"]))).toBe(false);
    expect(requirementsMet("(A||B),C", new Set(["B", "C"]))).toBe(true);
    expect(requirementsMet("A||B,C", new Set(["B"]))).toBe(false);
    expect(requirementsMet("")).toBe(true);
  });

  it("makes a variant of a race of the pack a sub-species that sets the flag the race tests", () => {
    const sub = byId(result, "imp1:subspecies/dune-wanderer");
    expect(sub.parent).toBe("imp1:species/dune-race");
    expect(sub.data.replacesSpecies).toBeUndefined();
    expect(sub.effects).toEqual([
      { type: "flag", id: "ID_V_VARIANT" },
      { type: "flag", id: "ID_V_FLAG" },
      { type: "abilityBonus", ability: "dex", value: 2 },
      { type: "trait", id: "imp1:trait/new-trick" },
    ]);
    // The race keeps what the variant replaces (the strength and the old trick) behind a `when`.
    expect(byId(result, "imp1:species/dune-race").effects).toEqual([
      {
        type: "when",
        requires: "!(ID_V_FLAG||ID_V_OTHER)",
        effects: [{ type: "abilityBonus", ability: "str", value: 2 }],
      },
      { type: "abilityBonus", ability: "con", value: 1 },
      {
        type: "when",
        requires: "!ID_V_FLAG",
        effects: [{ type: "trait", id: "imp1:trait/old-trick" }],
      },
    ]);
    // Chosen together, the sheet has the race without those and the variant's own.
    const index = new Map(result.entries.map((e) => [e.id, e]));
    const traits = (...ids: string[]) =>
      collectEffects(
        ids.flatMap((id) => index.get(id) ?? []),
        { index, selections: {}, warnings: [] },
      ).effects.flatMap((e) => (e.type === "trait" ? [e.id] : []));
    expect(traits("imp1:species/dune-race")).toEqual(["imp1:trait/old-trick"]);
    expect(traits("imp1:species/dune-race", sub.id)).toEqual(["imp1:trait/new-trick"]);
  });

  it("makes a variant of the app's own race an addition that sets its flag", () => {
    const sub = byId(result, "imp1:subspecies/scholar-dwarf");
    expect(sub.parent).toBe("srd51:species/dwarf");
    expect(sub.data.replacesSpecies).toBeUndefined();
    expect(sub.effects).toEqual([
      { type: "flag", id: "ID_V_SCHOLAR" },
      { type: "flag", id: "ID_V_FLAG2" },
      { type: "abilityBonus", ability: "int", value: 2 },
    ]);
  });

  it("reads what a magic item gives as effects", () => {
    expect(byId(result, "imp1:item/ring-of-warding").effects).toEqual([
      { type: "modifier", target: "ac", value: 1 },
      { type: "defense", kind: "resistance", damage: "fire" },
      { type: "modifier", target: "spellAttack", value: 2 },
      { type: "modifier", target: "save", value: 1 },
    ]);
    expect(byId(result, "imp1:item/belt-of-might").effects).toEqual([
      { type: "abilityFloor", ability: "str", value: 21 },
      { type: "modifier", target: "ac", value: 1, when: "wearingArmor" },
      { type: "modifier", target: "ac", value: 2, when: "wearingShield" },
      { type: "abilityBonus", ability: "int", value: 1 },
    ]);
    expect(byId(result, "imp1:item/ring-of-warding").data.attunement).toBe(true);
  });

  it("merges entries that say exactly the same and points what referred to them at the one kept", () => {
    const echoes = result.entries.filter((e) =>
      result.strings[`${e.id}.name`]?.startsWith("Echo Bolt"),
    );
    expect(echoes.map((e) => e.id)).toEqual(["imp1:spell/echo-bolt"]);
    expect(byId(result, "imp1:species/echo-folk").effects).toEqual([
      { type: "grantSpell", spell: "imp1:spell/echo-bolt" },
    ]);
    // A feat written as copies that ask for the one before is one feat.
    expect(result.entries.filter((e) => e.id.startsWith("imp1:feat/many-times"))).toHaveLength(1);
    expect(result.merged).toBeGreaterThanOrEqual(2);
  });

  it("keeps two versions that differ in a word, with the book to tell them apart", () => {
    const edges = result.entries.filter((e) => e.id.startsWith("imp1:spell/edge-bolt"));
    expect(edges).toHaveLength(2);
    expect(edges.map((e) => result.strings[`${e.id}.name`]).sort()).toEqual([
      "Edge Bolt (Another Book)",
      "Edge Bolt (Test Book)",
    ]);
  });

  it("keeps the 2014 and the 2024 version of one thing, each offered to its own edition", () => {
    const reborn = result.entries.filter((e) =>
      result.strings[`${e.id}.name`]?.startsWith("Reborn"),
    );
    expect(reborn).toHaveLength(2);
    const of = (ruleset: string) => reborn.filter((e) => offeredIn(e, ruleset));
    expect(of("srd51").map((e) => result.strings[`${e.id}.desc`])).toEqual(["The old words."]);
    expect(of("srd52").map((e) => result.strings[`${e.id}.desc`])).toEqual(["The new words."]);
    // Never listed together, so neither needs its book in the name.
    expect(reborn.map((e) => result.strings[`${e.id}.name`])).toEqual([
      "Reborn Bolt",
      "Reborn Bolt",
    ]);
    expect(result.editions).toBe(1);
    // What exists only in 2024 is for everyone, as before.
    const brandNew = result.entries.find(
      (e) => result.strings[`${e.id}.name`] === "Brand New Bolt",
    );
    expect(brandNew && offeredIn(brandNew, "srd51") && offeredIn(brandNew, "srd52")).toBe(true);
  });

  it("leaves out the items Aurora keeps for its own books", () => {
    expect(result.entries.some((e) => result.strings[`${e.id}.name`] === "Feat Unlocker")).toBe(
      false,
    );
  });

  it("does not report definitions as unsupported", () => {
    expect(result.skipped).toEqual({});
  });
});

describe("what a feature asks of whoever picks it", () => {
  const HEXER = wrap(`
    <element name="Hexer" type="Class" source="Test Book" id="ID_H_CLASS">
      <description><p>A caster of curses.</p></description>
      <setters><set name="hd">d8</set></setters>
      <rules>
        <grant type="Class Feature" id="ID_H_OPTIONS" level="2" />
      </rules>
    </element>
    <element name="Hexes" type="Class Feature" source="Test Book" id="ID_H_OPTIONS">
      <description><p>Choose a hex.</p></description>
      <rules><select type="Class Feature" name="Hex" supports="Hex Option" level="2" number="1" /></rules>
    </element>
    <element name="Hex Lash" type="Class Feature" source="Test Book" id="ID_H_LASH">
      <supports>Hex Option</supports>
      <requirements>[level:5],(ID_H_CLASS||ID_H_ELSEWHERE)</requirements>
      <prerequisite>5th level, Hexer</prerequisite>
      <description><p>Lash.</p></description>
    </element>
    <element name="Plain Hex" type="Class Feature" source="Test Book" id="ID_H_PLAIN">
      <supports>Hex Option</supports>
      <description><p>Nothing asked.</p></description>
    </element>`);
  const result = parseAurora([HEXER], options);

  it("keeps the requirement with the ids the app holds, and the words of the book", () => {
    const lash = byId(result, "imp1:feature/hex-lash");
    expect(lash.data.requires).toBe("[level:5],(imp1:class/hexer||ID_H_ELSEWHERE)");
    expect(result.strings["imp1:feature/hex-lash.prerequisite"]).toBe("5th level, Hexer");
  });

  it("leaves a feature that asks for nothing as it was", () => {
    const plain = byId(result, "imp1:feature/plain-hex");
    expect(plain.data.requires).toBeUndefined();
    expect(result.strings["imp1:feature/plain-hex.prerequisite"]).toBeUndefined();
  });
});

describe("what a feat asks for", () => {
  it("keeps the requirement of a feat with the words the app holds", () => {
    const result = parseAurora([PEOPLE], options);
    expect(byId(result, "imp1:feat/lucky-star").data.requires).toBe("[dex:13]");
  });
});

describe("the natural weapons of the species of the books", () => {
  // The names and the text are invented; the ids are those of the books, which the table knows.
  const claws = wrap(`
    <element name="Clawfolk" type="Race" source="Test Book" id="ID_T_CLAWFOLK">
      <description><p>People with claws.</p></description>
      <rules>
        <grant type="Racial Trait" id="ID_WOTC_VGTM_RACIAL_TRAIT_TAXBAXI_CATS_CLAWS" />
        <grant type="Racial Trait" id="ID_T_TRAIT_PLAIN" />
      </rules>
    </element>
    <element name="Sharp Claws" type="Racial Trait" source="Test Book" id="ID_WOTC_VGTM_RACIAL_TRAIT_TAXBAXI_CATS_CLAWS">
      <description><p>Your claws are natural weapons.</p></description>
    </element>
    <element name="Plain Trait" type="Racial Trait" source="Test Book" id="ID_T_TRAIT_PLAIN">
      <description><p>Nothing to hit with.</p></description>
    </element>`);
  const result = parseAurora([claws], options);

  it("gives the trait of the table its unarmed strike, and the others nothing", () => {
    expect(byId(result, "imp1:trait/sharp-claws").effects).toContainEqual({
      type: "unarmedStrike",
      dice: "1d4",
      damageType: "slashing",
    });
    expect(byId(result, "imp1:trait/plain-trait").effects).not.toContainEqual(
      expect.objectContaining({ type: "unarmedStrike" }),
    );
  });

  it("makes the unarmed strike of the species hit with them, even with a weapon in hand", () => {
    const pack = parsePack({
      manifest: {
        id: "imp1",
        ruleset: "custom",
        version: "1",
        license: "Personal",
        attribution: "x",
      },
      entries: result.entries,
    });
    const index = indexPacks(...srd51Packs, pack);
    const c = createCharacter("srd51");
    c.choices.species = "imp1:species/clawfolk";
    c.abilityBase = { str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
    c.inventory = [{ itemId: "srd51:item/longsword", quantity: 1, equipped: true }];
    const sheet = deriveSheet(c, index);
    expect(sheet.unarmed?.damage).toMatchObject({ dice: "1d4", type: "slashing", bonus: 2 });
  });
});

describe("the weapons features make (the Soulknife's Psychic Blades)", () => {
  // The text is invented; the ids are those of the books, which the table knows.
  const blades = (id: string) =>
    wrap(`
    <element name="Mindknife" type="Archetype" source="Test Book" id="ID_T_MINDKNIFE">
      <supports>Roguish Archetype</supports>
      <description><p>Knives of thought.</p></description>
      <rules>
        <grant type="Archetype Feature" id="${id}" level="3" />
        <grant type="Archetype Feature" id="ID_T_VEIL" level="13" />
      </rules>
    </element>
    <element name="Psychic Blades" type="Archetype Feature" source="Test Book" id="${id}">
      <description><p>Blades of the mind.</p></description>
    </element>
    <element name="Psychic Veil" type="Archetype Feature" source="Test Book" id="ID_T_VEIL">
      <description><p>Unseen.</p></description>
    </element>`);
  const effectOf = (id: string) => {
    const result = parseAurora([blades(id)], options);
    const armed = result.entries.filter((e) => e.effects.some((x) => x.type === "featureWeapon"));
    expect(armed.map((e) => e.id)).toEqual(["imp1:feature/psychic-blades"]);
    return byId(result, "imp1:feature/psychic-blades").effects.find(
      (e) => e.type === "featureWeapon",
    );
  };

  it("gives Tasha's blades 1d6 psychic, finesse and thrown to 60 feet, and the 1d4 second blade", () => {
    expect(effectOf("ID_WOTC_TCOE_ARCHETYPE_FEATURE_SOULKNIFE_PSYCHIC_BLADES")).toEqual({
      type: "featureWeapon",
      dice: "1d6",
      damageType: "psychic",
      properties: ["srd51:property/finesse", "srd51:property/thrown"],
      range: 60,
      magical: true,
      bonusDice: "1d4",
    });
  });

  it("gives the 2024 blades a long range of 120 feet and the Vex mastery", () => {
    expect(
      effectOf("ID_WOTC_PHB24_ARCHETYPE_FEATURE_ROGUE_SOULKNIFE_PSYCHIC_BLADES"),
    ).toMatchObject({
      // The pack points at the 2014 SRD only; the sheet of a 2024 character shows the 2024 twins.
      properties: ["srd51:property/finesse", "srd51:property/thrown"],
      range: 60,
      longRange: 120,
      mastery: "vex",
      bonusDice: "1d4",
    });
  });

  it("points at properties of the 2014 SRD and at masteries of the 2024 SRD that exist", () => {
    const known = new Set(
      [...srd51Packs, ...srd52Packs].flatMap((p) => p.entries.map((e) => e.id)),
    );
    for (const weapon of Object.values(FEATURE_WEAPONS)) {
      for (const id of weapon.properties ?? []) {
        expect(id).toMatch(/^srd51:/);
        expect(known.has(id), id).toBe(true);
      }
      if (weapon.mastery)
        expect(known.has(`srd52:property/mastery-${weapon.mastery}`), weapon.mastery).toBe(true);
    }
  });
});

describe("a size that a trait gives (Tasha's Custom Lineage)", () => {
  const set = wrap(`
    <element name="Free Folk" type="Race" source="Test Book" id="ID_T_FREEFOLK">
      <description><p>Pick your size.</p></description>
      <rules>
        <select type="Racial Trait" name="Size" supports="Free Folk Size" />
      </rules>
    </element>
    <element name="Small" type="Racial Trait" source="Test Book" id="ID_T_SIZE_SMALL">
      <supports>Free Folk Size</supports>
      <description><p>Your size is Small.</p></description>
      <rules><grant type="Size" id="ID_SIZE_SMALL" /></rules>
    </element>
    <element name="Medium" type="Racial Trait" source="Test Book" id="ID_T_SIZE_MEDIUM">
      <supports>Free Folk Size</supports>
      <description><p>Your size is Medium.</p></description>
      <rules><grant type="Size" id="ID_SIZE_MEDIUM" /></rules>
    </element>`);
  const made = parseAurora([set], options);

  it("gives each size trait a size effect", () => {
    expect(byId(made, "imp1:trait/small").effects).toEqual([{ type: "size", size: "small" }]);
    expect(byId(made, "imp1:trait/medium").effects).toEqual([{ type: "size", size: "medium" }]);
  });

  it("offers the two as a choice of the race", () => {
    const race = byId(made, "imp1:species/free-folk");
    expect(race.effects.find((e) => e.type === "choice" && e.grants === "trait")).toMatchObject({
      from: ["imp1:trait/small", "imp1:trait/medium"],
    });
  });

  it("lets the sheet follow the size that was picked", () => {
    const pack = parsePack({
      manifest: {
        id: "imp1",
        ruleset: "custom",
        version: "1",
        license: "Personal",
        attribution: "x",
      },
      entries: made.entries,
    });
    const index = indexPacks(...srd51Packs, pack);
    const sheetWith = (pick?: string) => {
      const c = createCharacter("srd51");
      c.choices.species = "imp1:species/free-folk";
      const first = deriveSheet(c, index).choices[0];
      if (pick && first) c.selections[first.key] = [pick];
      return deriveSheet(c, index);
    };
    // Nothing picked: the race's own size (a race that sets none is Medium).
    expect(sheetWith().size).toBe("medium");
    expect(sheetWith("imp1:trait/small").size).toBe("small");
    expect(sheetWith("imp1:trait/medium").size).toBe("medium");
  });
});

describe("an Extra Attack of Aurora", () => {
  const set = wrap(`
    <element name="Test Warrior" type="Archetype" source="Test Book" id="ID_T_WARRIOR">
      <supports>Martial Archetype</supports>
      <description><p>A fighter who strikes more.</p></description>
      <rules><grant type="Archetype Feature" id="ID_T_STRIKES" level="6" /></rules>
    </element>
    <element name="Test Strikes" type="Archetype Feature" source="Test Book" id="ID_T_STRIKES">
      <supports>Fighter</supports>
      <description><p>You attack more.</p></description>
      <rules>
        <stat name="extra attack:count" value="2" level="6" bonus="extra attack" />
        <stat name="extra attack:count" value="3" level="11" bonus="extra attack" />
      </rules>
    </element>`);
  const made = parseAurora([set], options);

  it("becomes the attacks of the Attack action, step by step, besides the number it shows", () => {
    const effects = byId(made, "imp1:feature/test-strikes").effects;
    expect(effects).toContainEqual({ type: "extraAttack", attacks: 2, minLevel: 6 });
    expect(effects).toContainEqual({ type: "extraAttack", attacks: 3, minLevel: 11 });
    expect(effects.filter((e) => e.type === "featureValue")).toHaveLength(2);
  });
});

describe("a background and feats of the 2024 books", () => {
  const set = wrap(`
    <element name="Strength +1" type="Ability Score Improvement" source="Internal" id="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_FEAT_STRENGTH">
      <supports>Feat Ability Score Increase</supports>
      <rules><stat name="strength" value="1" /></rules>
    </element>
    <element name="Constitution +1" type="Ability Score Improvement" source="Internal" id="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_FEAT_CONSTITUTION">
      <supports>Feat Ability Score Increase</supports>
      <rules><stat name="constitution" value="1" /></rules>
    </element>
    <element name="Sturdy" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_STURDY">
      <description><p>Increase your Strength or Constitution by 1.</p></description>
      <rules>
        <select type="Ability Score Improvement" name="Ability Score Increase" supports="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_FEAT_STRENGTH|ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_FEAT_CONSTITUTION" />
      </rules>
    </element>
    <element name="Keen" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_KEEN">
      <description><p>Increase one ability score by 1.</p></description>
      <rules>
        <select type="Ability Score Improvement" name="Ability Score Increase" supports="Feat Ability Score Increase" />
      </rules>
    </element>
    <element name="Constitution, Intelligence, Wisdom" type="Ability Score Improvement" source="Internal" id="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_COMBINATION_CON_INT_WIS">
      <supports>Custom Background Ability Score Combination</supports>
      <rules>
        <select type="Ability Score Improvement" name="Option" supports="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_COMBINATION_CON_INT_WIS_1|ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_COMBINATION_CON_INT_WIS_2" />
      </rules>
    </element>
    <element name="Plus Two and One" type="Ability Score Improvement" source="Internal" id="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_COMBINATION_CON_INT_WIS_1">
      <rules>
        <select type="Ability Score Improvement" name="+2" supports="ID_WOTC_TCOE_OPTION_CUSTOMIZED_ASI_CONSTITUTION_INCREASE_2|ID_WOTC_TCOE_OPTION_CUSTOMIZED_ASI_INTELLIGENCE_INCREASE_2|ID_WOTC_TCOE_OPTION_CUSTOMIZED_ASI_WISDOM_INCREASE_2" />
        <select type="Ability Score Improvement" name="+1" supports="ID_WOTC_TCOE_OPTION_CUSTOMIZED_ASI_CONSTITUTION_INCREASE_1|ID_WOTC_TCOE_OPTION_CUSTOMIZED_ASI_INTELLIGENCE_INCREASE_1|ID_WOTC_TCOE_OPTION_CUSTOMIZED_ASI_WISDOM_INCREASE_1" />
      </rules>
    </element>
    <element name="Plus One Each" type="Ability Score Improvement" source="Internal" id="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_COMBINATION_CON_INT_WIS_2">
      <rules>
        <stat name="constitution" value="1" />
        <stat name="intelligence" value="1" />
        <stat name="wisdom" value="1" />
      </rules>
    </element>
    <element name="Initiate" type="Feat Feature" source="Test Book (2024)" id="ID_T24_FEAT_INITIATE_WIZARD">
      <rules>
        <select type="Feat Feature" name="Spellcasting Ability" supports="ID_T24_FEAT_FEATURE_INITIATE_INTELLIGENCE|ID_T24_FEAT_FEATURE_INITIATE_WISDOM" />
        <select type="Spell" name="Cantrip" supports="0,Wizard" number="2" />
      </rules>
    </element>
    <element name="Intelligence" type="Feat Feature" source="Test Book (2024)" id="ID_T24_FEAT_FEATURE_INITIATE_INTELLIGENCE">
      <description><p>Your spellcasting ability for this feat's spells is Intelligence.</p></description>
    </element>
    <element name="Wisdom" type="Feat Feature" source="Test Book (2024)" id="ID_T24_FEAT_FEATURE_INITIATE_WISDOM">
      <description><p>Your spellcasting ability for this feat's spells is Wisdom.</p></description>
    </element>
    <element name="Scholar" type="Background" source="Test Book" id="ID_T14_BACKGROUND_SCHOLAR">
      <description><p>The old scholar.</p></description>
      <rules><grant type="Proficiency" id="ID_PROFICIENCY_SKILL_HISTORY" /></rules>
    </element>
    <element name="Scholar" type="Background" source="Test Book (2024)" id="ID_T24_BACKGROUND_SCHOLAR">
      <description><p>The new scholar.</p></description>
      <rules>
        <grant type="Ability Score Improvement" id="ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_COMBINATION_CON_INT_WIS" />
        <grant type="Feat" id="ID_T24_FEAT_INITIATE_WIZARD" />
        <grant type="Proficiency" id="ID_PROFICIENCY_SKILL_ARCANA" />
      </rules>
    </element>`);
  const made = parseAurora([set], options);
  const named = (name: string, kind?: string) =>
    made.entries.filter(
      (e) => made.strings[`${e.id}.name`] === name && (kind === undefined || e.kind === kind),
    );
  const one = (name: string) => {
    const [found] = named(name);
    if (!found) throw new Error(`missing ${name}`);
    return found;
  };

  it("reads the +1 of a feat, among the abilities it names or all six", () => {
    expect(one("Sturdy").effects).toEqual([
      {
        type: "choice",
        id: "feat-1",
        choose: 1,
        grants: "abilityBonus",
        from: ["str", "con"],
        value: 1,
      },
    ]);
    expect(one("Keen").effects).toEqual([
      {
        type: "choice",
        id: "feat-1",
        choose: 1,
        grants: "abilityBonus",
        from: ["str", "dex", "con", "int", "wis", "cha"],
        value: 1,
      },
    ]);
  });

  it("offers the increases of the background as +2 and +1, or +1 to each of the three", () => {
    expect(one("Plus Two and One").effects).toEqual([
      {
        type: "choice",
        id: "trait-1",
        choose: 1,
        grants: "abilityBonus",
        from: ["con", "int", "wis"],
        value: 2,
      },
      {
        type: "choice",
        id: "trait-2",
        choose: 1,
        grants: "abilityBonus",
        from: ["con", "int", "wis"],
        value: 1,
      },
    ]);
    expect(one("Plus One Each").effects).toEqual([
      { type: "abilityBonus", ability: "con", value: 1 },
      { type: "abilityBonus", ability: "int", value: 1 },
      { type: "abilityBonus", ability: "wis", value: 1 },
    ]);
    expect(one("Constitution, Intelligence, Wisdom").effects).toEqual([
      {
        type: "choice",
        id: "trait-offer-1",
        choose: 1,
        grants: "trait",
        from: [one("Plus Two and One").id, one("Plus One Each").id],
      },
    ]);
  });

  it("makes the ability a feat's spells are cast with a choice of the feat itself", () => {
    const effects = one("Initiate").effects;
    expect(effects).toContainEqual({
      type: "choice",
      id: "trait-ability-1",
      choose: 1,
      grants: "spellAbility",
      from: ["int", "wis"],
    });
    // Its own id: the spells keep theirs, as they were before the ability was read.
    expect(effects).toContainEqual(
      expect.objectContaining({ id: "trait-1", grants: "spell", choose: 2 }),
    );
  });

  it("marks the same editions whatever the order of the files", () => {
    const elements = set.match(/<element [\s\S]*?<\/element>/g) ?? [];
    const reversed = wrap([...elements].reverse().join(""));
    const again = parseAurora([reversed], options);
    const marks = (r: AuroraResult) =>
      Object.fromEntries(r.entries.map((e) => [e.id, e.data.ruleset ?? null]));
    expect(marks(again)).toEqual(marks(made));
  });

  it("keeps the background of each edition for the characters of that edition", () => {
    const [old, fresh] = named("Scholar", "background").sort((a, b) => a.id.localeCompare(b.id));
    expect(old && made.strings[`${old.id}.desc`]).toBe("The old scholar.");
    expect(fresh && made.strings[`${fresh.id}.desc`]).toBe("The new scholar.");
    expect(old && offeredIn(old, "srd51") && !offeredIn(old, "srd52")).toBe(true);
    expect(fresh && offeredIn(fresh, "srd52") && !offeredIn(fresh, "srd51")).toBe(true);
  });

  it("gives a 2024 character the background's increases and the feat's cantrips, cast with the ability picked", () => {
    const pack = parsePack({
      manifest: {
        id: "imp1",
        ruleset: "custom",
        version: "1",
        license: "Personal",
        attribution: "x",
      },
      entries: made.entries,
    });
    const index = indexPacks(...srd51Packs, ...srd52Packs, pack);
    const fresh = named("Scholar", "background").find((e) => e.data.ruleset === "srd52");
    const c = createCharacter("srd52");
    c.choices.background = fresh?.id ?? "";
    c.abilityBase = { str: 10, dex: 10, con: 10, int: 10, wis: 14, cha: 10 };
    const first = deriveSheet(c, index);
    const keyOf = (grants: string, value?: number) =>
      first.choices.find((p) => p.grants === grants && (value === undefined || p.value === value))
        ?.key ?? "";
    c.selections = {
      [keyOf("trait")]: [one("Plus Two and One").id],
      [keyOf("spellAbility")]: ["wis"],
      [keyOf("spell")]: ["srd52:spell/fire-bolt", "srd52:spell/light"],
    };
    const second = deriveSheet(c, index);
    const pick = (grants: string, value: number) =>
      second.choices.find((p) => p.grants === grants && p.value === value)?.key ?? "";
    c.selections[pick("abilityBonus", 2)] = ["wis"];
    c.selections[pick("abilityBonus", 1)] = ["con"];
    const sheet = deriveSheet(c, index);
    expect(sheet.abilities.wis.score).toBe(16);
    expect(sheet.abilities.con.score).toBe(11);
    expect(sheet.grantedCasting.map((g) => [g.spell, g.ability, g.saveDc])).toEqual([
      ["srd52:spell/fire-bolt", "wis", 13],
      ["srd52:spell/light", "wis", 13],
    ]);
  });
});

describe("the categories of the 2024 feats", () => {
  const set = wrap(`
    <element name="Ability Score Improvement" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_ASI">
      <supports>General</supports>
      <description><p>Increase one ability score by 2, or two by 1.</p></description>
      <rules><select type="Ability Score Improvement" name="Increase" supports="Feat Ability Score Increase" number="2" /></rules>
    </element>
    <element name="Ability Score Improvement" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_ASI_2">
      <requirements>ID_T24_FEAT_ASI</requirements>
      <description><p>Increase one ability score by 2, or two by 1.</p></description>
      <rules><select type="Ability Score Improvement" name="Increase" supports="Feat Ability Score Increase" number="2" /></rules>
    </element>
    <element name="Brawler" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_BRAWLER">
      <supports>Origin</supports>
      <description><p>You hit hard.</p></description>
    </element>
    <element name="Guarding" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_GUARDING">
      <supports>Fighting Style</supports>
      <description><p>You guard.</p></description>
    </element>
    <element name="Blessed Guarding" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_BLESSED_GUARDING">
      <supports>T24 Blessed Warrior Fighting Style</supports>
      <description><p>You guard with a blessing.</p></description>
    </element>
    <element name="Boon of Luck" type="Feat" source="Test Book (2024)" id="ID_T24_FEAT_BOON_LUCK">
      <supports>Epic Boon</supports>
      <description><p>You are lucky.</p></description>
    </element>
    <element name="Old Feat" type="Feat" source="Test Book" id="ID_T14_FEAT_OLD">
      <description><p>A feat of the old book.</p></description>
    </element>`);
  const made = parseAurora([set], options);
  // The copies the other way round: the one Aurora tags is not the first.
  const elements = set.match(/<element [\s\S]*?<\/element>/g) ?? [];
  const swapped = parseAurora(
    [wrap([elements[1], elements[0], ...elements.slice(2)].join(""))],
    options,
  );
  const dataOf = (name: string) =>
    made.entries.filter((e) => made.strings[`${e.id}.name`] === name).map((e) => e.data);

  it("reads the category from Aurora's tag", () => {
    expect(dataOf("Brawler")[0]?.category).toBe("origin");
    expect(dataOf("Guarding")[0]?.category).toBe("fighting-style");
    expect(dataOf("Blessed Guarding")[0]?.category).toBe("fighting-style");
    expect(dataOf("Boon of Luck")[0]?.category).toBe("epic-boon");
    expect(dataOf("Old Feat")[0]?.category).toBeUndefined();
  });

  it("makes the Ability Score Improvement one built-in general feat, as the SRD's", () => {
    const asi = dataOf("Ability Score Improvement");
    expect(asi).toHaveLength(1);
    expect(asi[0]).toMatchObject({ category: "general", builtIn: true });
    const other = swapped.entries.filter(
      (e) => swapped.strings[`${e.id}.name`] === "Ability Score Improvement",
    );
    expect(other.map((e) => e.data)).toEqual([
      expect.objectContaining({ category: "general", builtIn: true }),
    ]);
  });
});

describe("a skill of a class's list", () => {
  const set = wrap(`
  <element name="Drill Sergeant" type="Race" source="Test Book" id="ID_K_RACE_DRILL">
    <description><p>Old school.</p></description>
    <rules><select type="Proficiency" name="Skill" supports="Skill,Fighter" /></rules>
  </element>
  <element name="New Drill Sergeant" type="Race" source="Test Book (2024)" id="ID_K_RACE_DRILL24">
    <description><p>New school.</p></description>
    <rules>
      <select type="Proficiency" name="Skill" supports="Skill,Fighter" />
      <select type="Proficiency" name="Skill" supports="Skill,PHB24 Fighter" />
    </rules>
  </element>
  <element name="Envoy" type="Race" source="Test Book" id="ID_K_RACE_ENVOY">
    <description><p>Not of a class.</p></description>
    <rules>
      <select type="Proficiency" name="Skill" supports="Skill,(Intelligence||Wisdom||Charisma)" />
      <select type="Proficiency" name="Skill" supports="Skill,Tinkerer" />
    </rules>
  </element>`);
  const index = indexPacks(...srd51Packs, ...srd52Packs);
  const result = parseAurora([set], { ...options, index });
  const lists = (id: string) =>
    byId(result, id).effects.flatMap((e) => (e.type === "choice" ? [e.from] : []));

  it("offers the skills of the SRD class of the book's edition, not all of them", () => {
    const [old] = lists("imp1:species/drill-sergeant");
    expect(old).toContain("skill:athletics");
    expect(old).not.toContain("skill:arcana");
    expect(old).not.toContain("skill:persuasion");
    // The 2024 Battle Master writes "Fighter": the 2024 fighter's list, with Persuasion.
    for (const list of lists("imp1:species/new-drill-sergeant")) {
      expect(list).toContain("skill:persuasion");
      expect(list).not.toContain("skill:arcana");
    }
  });

  it("offers every skill, as before, when the other tag names no class of the SRD", () => {
    const picks = lists("imp1:species/envoy");
    expect(picks).toHaveLength(2);
    for (const list of picks) expect(list).toHaveLength(18);
  });
});

describe("a select of expertise", () => {
  const set = wrap(`
  <element name="Sharp" type="Race" source="Test Book (2024)" id="ID_K_RACE_SHARP">
    <description><p>Very good at it.</p></description>
    <rules>
      <select type="Proficiency" name="Expertise" number="2" supports="Skill Expertise" />
      <select type="Proficiency" name="Scholar" supports="ID_INTERNAL_PROFICIENCY_SKILL_EXPERTISE_ARCANA|ID_INTERNAL_PROFICIENCY_SKILL_EXPERTISE_ANIMAL_HANDLING" />
    </rules>
  </element>`);
  const result = parseAurora([set], {
    ...options,
    index: indexPacks(...srd51Packs, ...srd52Packs),
  });
  const choices = byId(result, "imp1:species/sharp").effects.flatMap((e) =>
    e.type === "choice" ? [e] : [],
  );

  it("is a choice of expertise in skills, not of a proficiency", () => {
    expect(choices.map((c) => [c.grants, c.choose])).toEqual([
      ["expertise", 2],
      ["expertise", 1],
    ]);
    expect(choices[0]?.from).toHaveLength(18);
    expect(choices[0]?.from).toContain("deception");
    expect(choices[1]?.from).toEqual(["arcana", "animal-handling"]);
  });
});
