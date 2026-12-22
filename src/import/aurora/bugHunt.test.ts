// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { parsePack } from "../../data/schema";
import { type Character, createCharacter } from "../../engine/character";
import { deriveSheet, indexPacks } from "../../engine/derive";
import { explain } from "../../engine/explain";
import { OVERRIDE } from "../../engine/overrides";
import { srd51Index, srd51Packs } from "../../test/srd51";
import { nameOf } from "./corpusSuite";
import { parseAurora } from "./index";

// Invented content in the shape of Aurora's files: the bugs found by the hunt of December 2026.
const names = nameOf();
const el = (type: string, name: string, id: string, body = "", source = "Test Book") =>
  `<element name="${name}" type="${type}" source="${source}" id="${id}">${body}</element>`;
const rules = (text: string) => `<rules>${text}</rules>`;
const read = (...bodies: string[]) =>
  parseAurora(
    bodies.map((body) => `<?xml version="1.0" encoding="utf-8" ?><elements>${body}</elements>`),
    { packId: "imp1", index: srd51Index, nameOf: names },
  );
type Result = ReturnType<typeof read>;
const entry = (result: Result, id: string) => {
  const found = result.entries.find((e) => e.id === `imp1:${id}`);
  if (!found) throw new Error(`missing ${id}: ${result.entries.map((e) => e.id).join(" ")}`);
  return found;
};
const sheetOf = (result: Result, edit: (c: Character) => void) => {
  const pack = parsePack({
    manifest: { id: "imp1", ruleset: "custom", version: "1", license: "x", attribution: "x" },
    entries: result.entries,
  });
  const c = createCharacter("srd51");
  c.choices.species = "srd51:species/human";
  c.classes = [{ classId: "srd51:class/fighter", level: 5 }];
  edit(c);
  return deriveSheet(c, indexPacks(...srd51Packs, pack));
};
const speciesOf = (traitRules: string) =>
  read(
    el("Race", "Runner", "ID_T_RACE", rules('<grant type="Racial Trait" id="ID_T_TRAIT" />')),
    el("Racial Trait", "Quick", "ID_T_TRAIT", rules(traitRules)),
  );

describe("proficiencies", () => {
  it("knows the skills and tools Aurora writes its own way", () => {
    const ids = [
      "SKILL_ANIMALHANDLING",
      "SKILL_SLEIGHTOFHAND",
      "SKILL_SLEIGHT_OF_HAND",
      "TOOL_PROFICIENCY_VEHICLES_LAND",
      "GAMING_SET_PROFICIENCY_DICE_SET",
      "TOOL_PROFICIENCY_THIEVES_TOOLS",
    ];
    const made = speciesOf(
      ids.map((id) => `<grant type="Proficiency" id="ID_PROFICIENCY_${id}" />`).join(""),
    );
    expect(
      entry(made, "trait/quick").effects.map((e) => e.type === "proficiency" && e.target),
    ).toEqual([
      "animal-handling",
      "sleight-of-hand",
      "sleight-of-hand",
      "land-vehicles",
      "dice-set",
      "thieves-tools",
    ]);
  });

  it("counts a skill the app does not know among what it cannot apply", () => {
    const made = speciesOf('<grant type="Proficiency" id="ID_PROFICIENCY_SKILL_JUGGLING" />');
    expect(entry(made, "trait/quick").effects).toEqual([]);
    expect(made.unsupportedBy.ID_T_TRAIT).toBe(1);
  });

  it("keeps a skill picked when the import wrote it without hyphens", () => {
    const made = speciesOf(
      '<select type="Proficiency" name="Skill" supports="ID_PROFICIENCY_SKILL_ANIMALHANDLING|ID_PROFICIENCY_SKILL_ARCANA" />',
    );
    const sheet = sheetOf(made, (c) => {
      c.choices.species = "imp1:species/runner";
      c.selections["imp1:trait/quick/trait-1"] = ["skill:animalhandling"];
    });
    const choice = sheet.choices.find((p) => p.source === "imp1:trait/quick");
    expect(choice?.selected).toEqual(["skill:animal-handling"]);
  });

  it("keeps a tool picked when the import wrote it Aurora's way", () => {
    const made = speciesOf(
      '<select type="Proficiency" name="Tool" number="2" supports="ID_PROFICIENCY_GAMING_SET_PROFICIENCY_DICE_SET|ID_PROFICIENCY_TOOL_PROFICIENCY_VEHICLES_LAND|ID_PROFICIENCY_TOOL_PROFICIENCY_THIEVES_TOOLS" />',
    );
    const sheet = sheetOf(made, (c) => {
      c.choices.species = "imp1:species/runner";
      c.selections["imp1:trait/quick/trait-1"] = [
        "tool:set-proficiency-dice-set",
        "tool:vehicles-land",
      ];
    });
    const choice = sheet.choices.find((p) => p.source === "imp1:trait/quick");
    expect(choice?.selected).toEqual(["tool:dice-set", "tool:land-vehicles"]);
  });
});

describe("a subclass", () => {
  it("offers what the archetype itself asks to pick", () => {
    const kind = (name: string) =>
      el(
        "Archetype Feature",
        name,
        `ID_T_${name.toUpperCase()}`,
        "<supports>Spark Kind</supports>",
      );
    const made = read(
      el(
        "Archetype",
        "The Spark",
        "ID_T_ARCH",
        `<supports>Otherworldly Patron</supports>${rules(
          '<select type="Archetype Feature" name="Kind" supports="Spark Kind" /><grant type="Archetype Feature" id="ID_T_F" level="1" />',
        )}`,
      ),
      el("Archetype Feature", "Glow", "ID_T_F"),
      kind("Red"),
      kind("Blue"),
    );
    const at = (subclassId?: string) =>
      sheetOf(made, (c) => {
        c.classes = [
          { classId: "srd51:class/warlock", level: 1, ...(subclassId && { subclassId }) },
        ];
      }).choices.find((p) => p.options.includes("imp1:feature/red"));
    expect(at("imp1:subclass/the-spark")).toMatchObject({
      choose: 1,
      options: ["imp1:feature/red", "imp1:feature/blue"],
    });
    expect(at()).toBeUndefined();
  });

  const smith = (n: string, book: string, not: string) =>
    el(
      "Class",
      "Smith",
      `ID_${n}_CLASS`,
      rules(`<grant type="Class Feature" id="ID_${n}_SPECIALIST" level="3" />`),
      book,
    ) +
    el(
      "Class Feature",
      "Specialist",
      `ID_${n}_SPECIALIST`,
      rules(`<select type="Archetype" name="Specialist" supports="Specialist, !${not}" />`),
      book,
    );
  const first = smith("A", "First Book", "Second Only");
  const second = smith("B", "Second Book", "First Only");
  const armorer =
    el(
      "Archetype",
      "Armorer",
      "ID_ARMORER",
      `<supports>Specialist</supports>${rules('<grant type="Archetype Feature" id="ID_PLATES" level="3" /><grant type="Archetype Feature" id="ID_LATER" level="9" />')}`,
      "Second Book",
    ) +
    el(
      "Archetype Feature",
      "Plates",
      "ID_PLATES",
      rules('<grant type="Spell" id="ID_PHB_SPELL_SHIELD" level="5" />'),
      "Second Book",
    ) +
    el("Archetype Feature", "Later", "ID_LATER", "", "Second Book");

  it("is of the class of its own book and of the others that offer it, in any order of the files", () => {
    for (const files of [
      [first, second, armorer],
      [armorer, second, first],
    ]) {
      const made = read(...files);
      const sub = entry(made, "subclass/armorer");
      expect(sub.parent).toBe("imp1:class/smith-2");
      expect(sub.data.alsoFor).toEqual(["imp1:class/smith"]);
      for (const classId of ["imp1:class/smith", "imp1:class/smith-2"]) {
        const sheet = sheetOf(made, (c) => {
          c.classes = [{ classId, level: 5, subclassId: "imp1:subclass/armorer" }];
        });
        expect(sheet.warnings).toEqual([]);
        const held = JSON.stringify(sheet.features);
        expect(held).toContain("imp1:feature/plates");
        expect(held).not.toContain("imp1:feature/later");
      }
    }
  });
});

describe("spell choices", () => {
  const casting = (body: string) =>
    el(
      "Class",
      "Tinker",
      "ID_T_CLASS",
      rules('<grant type="Class Feature" id="ID_T_CAST" level="1" />'),
    ) + el("Class Feature", "Casting", "ID_T_CAST", body);

  it("are not asked twice for the cantrips the class table counts", () => {
    const made = read(
      casting(
        `<spellcasting name="Tinker" ability="Intelligence"><list>Wizard</list></spellcasting>${rules(
          '<select type="Spell" name="Cantrip, Tinker" supports="$(spellcasting:list), 0" number="2" spellcasting="Tinker" /><select type="Spell" name="Gift" supports="Wizard,1" />',
        )}`,
      ),
    );
    const effects = entry(made, "feature/casting").effects;
    // The other choice keeps the id it had when the cantrips were one.
    expect(effects.map((e) => e.type === "choice" && e.id)).toEqual(["feature-2"]);
  });

  it("come from the list the select names, and from none when there is none", () => {
    const pick = (attr: string) =>
      entry(
        read(
          casting(
            rules(
              `<select type="Spell" name="Cantrip" supports="$(spellcasting:list), 0" ${attr} />`,
            ),
          ),
        ),
        "feature/casting",
      ).effects;
    const [cleric] = pick('spellcasting="Cleric"');
    const from = cleric?.type === "choice" ? cleric.from : [];
    expect(from).toContain("srd51:spell/sacred-flame");
    expect(from).not.toContain("srd51:spell/eldritch-blast");
    expect(pick("")).toEqual([]);
  });

  it("find the spells of the app when the files that hold them are not read", () => {
    const made = speciesOf(
      '<select type="Spell" name="Spark" supports="ID_PHB_SPELL_LIGHT|ID_PHB_SPELL_MENDING|ID_PHB_SPELL_NOT_THERE" />',
    );
    expect(entry(made, "trait/quick").effects).toMatchObject([
      { from: ["srd51:spell/light", "srd51:spell/mending"] },
    ]);
  });

  it("leave the numbers of the others alone when only the app has their spells, and are not made with too few", () => {
    const made = speciesOf(
      '<select type="Spell" name="Spark" supports="ID_PHB_SPELL_LIGHT|ID_PHB_SPELL_MENDING" /><select type="Spell" name="Two" number="2" supports="ID_PHB_SPELL_LIGHT|ID_PHB_SPELL_NOT_THERE" /><select type="Spell" name="Other" supports="Wizard,1" />',
    );
    expect(entry(made, "trait/quick").effects.map((e) => e.type === "choice" && e.id)).toEqual([
      "trait-extra-1",
      "trait-1",
    ]);
    expect(made.unsupportedBy.ID_T_TRAIT).toBe(1);
  });
});

describe("what one file adds to an element of another (append)", () => {
  const trait = el("Racial Trait", "Keen Eye", "ID_T_EYE");
  const offer = el(
    "Race",
    "Seer",
    "ID_T_SEER",
    rules('<select type="Racial Trait" name="Gift" supports="Gift" />'),
  );
  const append = `<append id="ID_T_EYE"><supports>Gift</supports>${rules(
    '<grant type="Proficiency" id="ID_PROFICIENCY_SKILL_PERCEPTION" />',
  )}</append><append id="ID_T_MISSING"><supports>Gift</supports></append>`;

  it("is read, before or after the element", () => {
    for (const files of [
      [offer, trait, append],
      [append, offer, trait],
    ]) {
      const made = read(...files);
      expect(entry(made, "species/seer").effects).toMatchObject([
        { from: ["imp1:trait/keen-eye"] },
      ]);
      expect(entry(made, "trait/keen-eye").effects).toEqual([
        { type: "proficiency", category: "skill", target: "perception" },
      ]);
      // The one for an element that is not there is counted.
      expect(made.unsupportedRules).toBe(1);
    }
  });
});

describe("the stats of an item", () => {
  it("hold only as it is worn", () => {
    const made = read(
      el(
        "Magic Item",
        "Guards",
        "ID_T_GUARDS",
        rules('<stat name="ac:misc" value="2" equipped="[armor:none],[shield:none]" />'),
      ),
      el(
        "Magic Item",
        "Badge",
        "ID_T_BADGE",
        rules('<stat name="ac:misc" value="2" equipped="[shield:none]" />'),
      ),
      el(
        "Magic Item",
        "Odd",
        "ID_T_ODD",
        rules('<stat name="ac:misc" value="2" equipped="[primary:whip]" />'),
      ),
    );
    expect(entry(made, "item/odd").effects).toEqual([]);
    const ac = (...worn: string[]) =>
      sheetOf(made, (c) => {
        c.abilityBase = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
        c.choices.species = "srd51:species/elf";
        c.inventory = worn.map((itemId) => ({ itemId, quantity: 1, equipped: true }));
      }).armorClass.value;
    const [mail, shield] = ["srd51:item/chain-mail", "srd51:item/shield"];
    const bare = ac();
    expect(ac("imp1:item/guards")).toBe(bare + 2);
    expect(ac("imp1:item/guards", mail)).toBe(ac(mail));
    expect(ac("imp1:item/guards", shield)).toBe(ac(shield));
    expect(ac("imp1:item/badge", mail)).toBe(ac(mail) + 2);
    expect(ac("imp1:item/badge", shield)).toBe(ac(shield));
  });
});

describe("the walking speed", () => {
  const speed = (stat: string) => {
    const made = speciesOf(stat);
    return sheetOf(made, (c) => {
      c.choices.species = "imp1:species/runner";
    }).speed;
  };

  it("is a base or a bonus when it is not a race that gives it", () => {
    expect(speed("")).toBe(30);
    expect(speed('<stat name="innate speed" value="35" bonus="base" />')).toBe(35);
    expect(speed('<stat name="innate speed" value="25" bonus="base" />')).toBe(30);
    expect(speed('<stat name="innate speed" value="10" />')).toBe(40);
    expect(speed('<stat name="speed" value="5" />')).toBe(35);
    expect(
      speed('<stat name="speed" value="5" /><stat name="innate speed" value="35" bonus="base" />'),
    ).toBe(40);
  });

  it("adds up in the dialog, and gives way to a number forced by hand", () => {
    const made = speciesOf('<stat name="innate speed" value="35" bonus="base" />');
    const build = (forced?: number) => {
      let character = createCharacter("srd51");
      const sheet = sheetOf(made, (c) => {
        c.choices.species = "imp1:species/runner";
        if (forced) c.overrides[OVERRIDE.speed] = forced;
        character = c;
      });
      return explain({ kind: "speed" }, sheet, character, srd51Index);
    };
    expect(build()).toMatchObject({ total: 35, lines: [{ part: "base", value: 35 }] });
    expect(build(50)?.total).toBe(50);
  });

  it("is not what an armor takes away, which the sheet works out", () => {
    const made = speciesOf('<stat name="innate speed" value="-10" bonus="armor" />');
    expect(entry(made, "trait/quick").effects).toEqual([]);
    expect(made.unsupportedBy.ID_T_TRAIT).toBe(1);
  });
});

describe("a file with mistakes", () => {
  it("loses the rule that is wrong, not the whole import", () => {
    const made = speciesOf(
      '<grant type="Racial Trait" id="ID_T_TRAIT" level="" /><select type="Language" number="-1" /><stat name="initiative" value="1" />',
    );
    expect(entry(made, "trait/quick").effects).toEqual([
      { type: "modifier", target: "initiative", value: 1 },
    ]);
    expect(made.unsupportedBy.ID_T_TRAIT).toBe(2);
    expect(() => sheetOf(made, () => {})).not.toThrow();
  });

  it("keeps a spell whose name is in another alphabet", () => {
    const made = read(el("Spell", "Огненный шар", "ID_T_SPELL_FIRE"));
    expect(made.strings["imp1:spell/id-t-spell-fire.name"]).toBe("Огненный шар");
  });

  it("keeps two things that share an Aurora id, and one of two copies", () => {
    const made = read(
      el("Magic Item", "Hard Arrows", "ID_T_ARROWS") +
        el("Magic Item", "Heavy Arrows", "ID_T_ARROWS") +
        el("Magic Item", "Hard Arrows", "ID_T_ARROWS") +
        el("Magic Item", "Heavy Arrows", "ID_X_ARROWS", rules('<stat name="ac:misc" value="1" />')),
    );
    // The one with an id of its own keeps its place.
    expect(made.aids.ID_X_ARROWS).toBe("imp1:item/heavy-arrows");
    expect(made.entries.map((e) => e.id).sort()).toEqual([
      "imp1:item/hard-arrows",
      "imp1:item/heavy-arrows",
      "imp1:item/heavy-arrows-2",
    ]);
  });
});

describe("what Aurora's own program defines, which the books only name", () => {
  it("sees 120 feet with superior darkvision, unless the element says how far", () => {
    const range = (more: string) =>
      sheetOf(
        speciesOf(`<grant type="Vision" id="ID_VISION_SUPERIORDARKVISION" />${more}`),
        (c) => {
          c.choices.species = "imp1:species/runner";
        },
      ).senses.darkvision;
    expect(range("")).toBe(120);
    expect(range('<stat name="darkvision:range" value="90" bonus="base" />')).toBe(90);
  });

  it("goes past the darkvision of the species (a drow, an elf)", () => {
    const made = read(
      el(
        "Sub Race",
        "Night Elf",
        "ID_T_SUB",
        `<supports>Elf</supports>${rules('<grant type="Vision" id="ID_VISION_SUPERIORDARKVISION" />')}`,
      ),
    );
    expect(entry(made, "subspecies/night-elf").effects).toContainEqual({
      type: "sense",
      sense: "darkvision",
      range: 120,
    });
    expect(made.unsupportedBy.ID_T_SUB).toBeUndefined();
  });

  it("carries twice as much when it counts as one size larger", () => {
    for (const flag of ["COUNTS_AS_LARGER", "DOUBLED"]) {
      const made = speciesOf(
        `<grant type="Grants" id="ID_INTERNAL_GRANTS_WEIGHT_CAPACITY_${flag}" />`,
      );
      expect(entry(made, "trait/quick").effects).toEqual([{ type: "carryingCapacity", value: 2 }]);
    }
  });

  it("gives a skill, or expertise in it to who has it already", () => {
    const made = speciesOf(
      '<grant type="Grants" id="ID_INTERNAL_GRANTS_PROFICIENCY_SKILL_OR_DOUBLE_SLEIGHTOFHAND" />',
    );
    expect(entry(made, "trait/quick").effects).toEqual([
      { type: "proficiency", category: "skill", target: "sleight-of-hand", orExpertise: true },
    ]);
  });

  it("offers a one-handed melee weapon, without the list of Aurora's core files", () => {
    const made = speciesOf(
      '<select type="Proficiency" name="Weapon" supports="(ID_INTERNAL_WEAPON_CATEGORY_SIMPLE_MELEE||ID_INTERNAL_WEAPON_CATEGORY_MARTIAL_MELEE),!ID_INTERNAL_WEAPON_PROPERTY_TWOHANDED" />',
    );
    const sheet = sheetOf(made, (c) => {
      c.choices.species = "imp1:species/runner";
      c.classes = [{ classId: "srd51:class/wizard", level: 2 }];
      c.selections = { "imp1:trait/quick/trait-extra-1": ["weapon:rapiers"] };
    });
    const choice = sheet.choices.find((p) => p.source === "imp1:trait/quick");
    expect(choice?.options).toEqual(
      expect.arrayContaining(["weapon:longswords", "weapon:rapiers", "weapon:clubs"]),
    );
    for (const no of ["greatswords", "longbows", "hand-crossbows", "martial-weapons"])
      expect(choice?.options).not.toContain(`weapon:${no}`);
    expect(sheet.proficiencies.weapon).toContain("rapiers");
    expect(made.unsupportedBy.ID_T_TRAIT).toBeUndefined();
  });

  it("rolls initiative with advantage, and wears mithral without its drawbacks", () => {
    const flag = (id: string) => `<grant type="Grants" id="ID_INTERNAL_${id}" />`;
    const made = speciesOf(
      flag("GRANTS_INITIATIVE_ADVANTAGE") +
        flag("GRANTS_IGNORE_STEALTH_DISADVANTAGE") +
        flag("GRANT_ARMOR_IGNORE_STRENGTH_REQUIREMENT"),
    );
    expect(entry(made, "trait/quick").effects).toEqual([
      { type: "rollAdvantage", on: "initiative" },
      { type: "flag", id: "quiet-armor" },
      { type: "flag", id: "heavy-armor-speed" },
    ]);
  });

  it("reads the advantage on a skill from the sentence that gives the one on initiative", () => {
    const made = (text: string, flag = "GRANTS_INITIATIVE_ADVANTAGE") =>
      entry(
        read(
          el(
            "Magic Item",
            "Watcher",
            "ID_T_ITEM",
            `<description><p>${text}</p></description>${rules(`<grant type="Grants" id="ID_INTERNAL_${flag}" />`)}`,
          ),
        ),
        "item/watcher",
      ).effects;
    const both = [
      { type: "rollAdvantage", on: "initiative" },
      { type: "rollAdvantage", on: "skill", skill: "perception" },
    ];
    expect(
      made("You have advantage on initiative rolls and Wisdom (Perception) checks. An eye."),
    ).toEqual(both);
    expect(
      made("You have Advantage on Wisdom (Perception) checks and on Initiative rolls."),
    ).toEqual(both);
    expect(
      made(
        "You have advantage on initiative rolls and Wisdom (Perception) checks that rely on sight.",
      ),
    ).toEqual([both[0]]);
    expect(
      made(
        "You have advantage on Dexterity (Stealth) checks. If the armor normally imposes disadvantage on such checks, they cancel.",
        "GRANTS_IGNORE_STEALTH_DISADVANTAGE",
      ),
    ).toEqual([{ type: "rollAdvantage", on: "skill", skill: "stealth" }]);
  });
});
