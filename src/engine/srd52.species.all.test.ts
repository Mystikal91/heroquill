import { describe, expect, it } from "vitest";
import { bothIndex } from "../test/srd52";
import { breathWeaponOf } from "./actions";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";

type Character = ReturnType<typeof createCharacter>;

const SPECIES = [
  "dragonborn",
  "dwarf",
  "elf",
  "gnome",
  "goliath",
  "halfling",
  "human",
  "orc",
  "tiefling",
] as const;

function make(species: string, level = 1, pick?: { choice: string; option: string }): Character {
  const c = createCharacter("srd52");
  c.choices.species = `srd52:species/${species}`;
  c.choices.background = "srd52:background/soldier";
  c.classes = [{ classId: "srd52:class/fighter", level }];
  c.abilityBase = { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 };
  if (pick) {
    c.selections[`srd52:species/${species}/${pick.choice}`] = [`srd52:trait/${pick.option}`];
  }
  return c;
}
const sheetOf = (c: Character) => deriveSheet(c, bothIndex);

describe("the nine 2024 species", () => {
  it("all derive a sheet with no unknown entry", () => {
    for (const s of SPECIES) {
      const sheet = sheetOf(make(s));
      expect(
        sheet.warnings.filter((w) => w.code === "unknownEntry"),
        s,
      ).toEqual([]);
    }
  });

  it("have the speed of the book (the Goliath 35, the others 30)", () => {
    for (const s of SPECIES) expect(sheetOf(make(s)).speed, s).toBe(s === "goliath" ? 35 : 30);
  });

  it("have the darkvision of the book", () => {
    const range = (s: string) => sheetOf(make(s)).senses.darkvision;
    expect(range("dwarf")).toBe(120);
    expect(range("orc")).toBe(120);
    for (const s of ["dragonborn", "elf", "gnome", "tiefling"]) expect(range(s), s).toBe(60);
    expect(range("halfling")).toBeUndefined();
    expect(range("goliath")).toBeUndefined();
  });

  it("ask for the option of a lineage, ancestry or legacy the species has", () => {
    const asked: Record<string, [string, number]> = {
      dragonborn: ["draconic-ancestry", 10],
      elf: ["elven-lineage", 3],
      gnome: ["gnomish-lineage", 2],
      goliath: ["giant-ancestry", 6],
      tiefling: ["fiendish-legacy", 3],
    };
    for (const [s, [choice, n]] of Object.entries(asked)) {
      const pick = sheetOf(make(s)).choices.find((p) => p.key === `srd52:species/${s}/${choice}`);
      expect(pick?.options.length, s).toBe(n);
      expect(pick?.remaining, s).toBe(1);
    }
  });
});

describe("what the traits do", () => {
  it("the Dwarf resists poison and has one more hit point for each level", () => {
    const at = (level: number) => sheetOf(make("dwarf", level));
    expect(at(1).defenses.resistance).toContain("poison");
    expect(at(1).hitPoints.max).toBe(sheetOf(make("human", 1)).hitPoints.max + 1);
    expect(at(5).hitPoints.max).toBe(sheetOf(make("human", 5)).hitPoints.max + 5);
  });

  it("the Orc has Adrenaline Rush as many times as its proficiency bonus, and Relentless Endurance once", () => {
    const sheet = sheetOf(make("orc", 5));
    const rush = sheet.resources.find((r) => r.entry === "srd52:trait/adrenaline-rush");
    expect(rush?.max).toBe(3);
    const relentless = sheet.resources.find((r) => r.entry === "srd52:trait/relentless-endurance");
    expect(relentless?.max).toBe(1);
  });

  it("the Dragonborn takes resistance and the breath weapon from its ancestor", () => {
    const red = (level: number) =>
      sheetOf(
        make("dragonborn", level, { choice: "draconic-ancestry", option: "draconic-ancestor-red" }),
      );
    expect(red(1).defenses.resistance).toContain("fire");
    const breath = (level: number) => breathWeaponOf(red(level), bothIndex);
    expect(breath(1)).toMatchObject({
      dice: "1d10",
      damageType: "fire",
      save: "dex",
      dc: 8 + 2 + 2,
    });
    expect(breath(5)?.dice).toBe("2d10");
    expect(breath(11)?.dice).toBe("3d10");
    expect(breath(17)?.dice).toBe("4d10");
    const silver = sheetOf(
      make("dragonborn", 1, { choice: "draconic-ancestry", option: "draconic-ancestor-silver" }),
    );
    expect(silver.defenses.resistance).toContain("cold");
    expect(silver.defenses.resistance).not.toContain("fire");
  });

  it("an Elf lineage gives its senses, speed and spells, the higher ones at the 3rd and 5th level", () => {
    const lineage = (option: string, level = 1) =>
      sheetOf(make("elf", level, { choice: "elven-lineage", option }));
    expect(lineage("elven-lineage-drow").senses.darkvision).toBe(120);
    expect(lineage("elven-lineage-wood-elf").speed).toBe(35);
    expect(lineage("elven-lineage-high-elf").speed).toBe(30);
    const spells = (level: number) => lineage("elven-lineage-high-elf", level).grantedSpells;
    expect(spells(1)).toContain("srd52:spell/prestidigitation");
    expect(spells(1)).not.toContain("srd52:spell/detect-magic");
    expect(spells(3)).toContain("srd52:spell/detect-magic");
    expect(spells(3)).not.toContain("srd52:spell/misty-step");
    expect(spells(5)).toContain("srd52:spell/misty-step");
  });

  it("a Tiefling legacy gives its resistance and spells, Thaumaturgy (Otherworldly Presence) among them", () => {
    const sheet = sheetOf(
      make("tiefling", 5, { choice: "fiendish-legacy", option: "fiendish-legacy-infernal" }),
    );
    expect(sheet.defenses.resistance).toContain("fire");
    for (const spell of ["thaumaturgy", "fire-bolt", "hellish-rebuke", "darkness"]) {
      expect(sheet.grantedSpells, spell).toContain(`srd52:spell/${spell}`);
    }
  });

  it("a Goliath ancestry is used as many times as the proficiency bonus", () => {
    const sheet = sheetOf(
      make("goliath", 5, { choice: "giant-ancestry", option: "giant-ancestry-fires-burn" }),
    );
    const uses = sheet.resources.find((r) => r.entry === "srd52:trait/giant-ancestry-fires-burn");
    expect(uses?.max).toBe(3);
  });
});

describe("the 2024 backgrounds", () => {
  it("a Wood Elf knows Druidcraft", () => {
    const sheet = sheetOf(
      make("elf", 1, { choice: "elven-lineage", option: "elven-lineage-wood-elf" }),
    );
    expect(sheet.grantedSpells).toContain("srd52:spell/druidcraft");
  });

  it("Acolyte, Criminal, Sage and Soldier are there, each with its Origin feat", () => {
    const feat: Record<string, string> = {
      sage: "magic-initiate-wizard",
      acolyte: "magic-initiate-cleric",
      criminal: "alert",
      soldier: "savage-attacker",
    };
    for (const [slug, f] of Object.entries(feat)) {
      const entry = bothIndex.get(`srd52:background/${slug}`);
      expect(entry, slug).toBeDefined();
      // The feat is given by an effect, as every entry gives what it gives.
      expect(entry?.effects).toContainEqual({ type: "trait", id: `srd52:feat/${f}` });
      expect(entry?.data.feat).toBeUndefined();
    }
  });
});

describe("Magic Initiate (2024)", () => {
  /** A Fighter with the given background, or a Human Soldier who takes Magic Initiate with Versatile. */
  function initiate(background: "sage" | "acolyte" | "versatile") {
    const c = make("human");
    if (background === "versatile")
      c.selections["srd52:trait/versatile/versatile-feat"] = ["srd52:feat/magic-initiate"];
    else c.choices.background = `srd52:background/${background}`;
    return c;
  }
  const choice = (c: Character, key: string) => sheetOf(c).choices.find((x) => x.key === key);

  const WIZARD = "srd52:feat/magic-initiate-wizard";

  it("the Sage gives the Wizard list: two Wizard cantrips and one level 1 Wizard spell, asking no list", () => {
    const c = initiate("sage");
    const sheet = sheetOf(c);
    expect(sheet.feats).toEqual([WIZARD]);
    expect(sheet.choices.some((x) => x.key.endsWith("/spell-list"))).toBe(false);
    const cantrips = choice(c, `${WIZARD}/cantrips`);
    const spell = choice(c, `${WIZARD}/level-1-spell`);
    expect(cantrips?.choose).toBe(2);
    expect(cantrips?.options).toContain("srd52:spell/fire-bolt");
    expect(cantrips?.options).not.toContain("srd52:spell/sacred-flame");
    expect(spell?.options).toContain("srd52:spell/magic-missile");
    expect(spell?.options).not.toContain("srd52:spell/cure-wounds");
    expect(spell?.options).not.toContain("srd52:spell/misty-step");
  });

  it("the picked spells are on the sheet, the level 1 spell with a free cast each long rest", () => {
    const c = initiate("sage");
    c.selections[`${WIZARD}/cantrips`] = ["srd52:spell/fire-bolt", "srd52:spell/mage-hand"];
    c.selections[`${WIZARD}/level-1-spell`] = ["srd52:spell/shield"];
    const sheet = sheetOf(c);
    expect(sheet.grantedSpells).toEqual(
      expect.arrayContaining([
        "srd52:spell/fire-bolt",
        "srd52:spell/mage-hand",
        "srd52:spell/shield",
      ]),
    );
    const free = sheet.resources.find((r) => r.entry === WIZARD);
    expect(free?.max).toBe(1);
    expect(free?.recovery).toBe("long");
    expect(free?.spell).toBe("srd52:spell/shield");
  });

  it("the spells are cast with the ability picked for the feat: DC 8 + proficiency + it, attack proficiency + it", () => {
    const c = initiate("sage");
    c.abilityBase = { ...c.abilityBase, int: 10, wis: 16 };
    c.selections[`${WIZARD}/cantrips`] = ["srd52:spell/fire-bolt", "srd52:spell/mage-hand"];
    expect(choice(c, `${WIZARD}/spellcasting-ability`)?.options).toEqual(["int", "wis", "cha"]);
    // No ability picked yet: no numbers for the spells (a Fighter casts nothing of its own).
    expect(sheetOf(c).grantedCasting).toEqual([]);
    c.selections[`${WIZARD}/spellcasting-ability`] = ["wis"];
    const fire = sheetOf(c).grantedCasting.find((g) => g.spell === "srd52:spell/fire-bolt");
    expect(fire).toMatchObject({ ability: "wis", saveDc: 13, attackBonus: 5, source: WIZARD });
  });

  it("the Acolyte gives the Cleric list", () => {
    const sheet = sheetOf(initiate("acolyte"));
    expect(sheet.feats).toEqual(["srd52:feat/magic-initiate-cleric"]);
    const cantrips = sheet.choices.find(
      (x) => x.key === "srd52:feat/magic-initiate-cleric/cantrips",
    );
    expect(cantrips?.options).toContain("srd52:spell/sacred-flame");
  });

  it("taken another way, the feat asks for one of the three lists and is listed as the one picked", () => {
    const c = initiate("versatile");
    expect(choice(c, "srd52:feat/magic-initiate/spell-list")?.options).toEqual([
      "srd52:feat/magic-initiate-cleric",
      "srd52:feat/magic-initiate-druid",
      WIZARD,
    ]);
    c.selections["srd52:feat/magic-initiate/spell-list"] = ["srd52:feat/magic-initiate-druid"];
    const cantrips = choice(c, "srd52:feat/magic-initiate-druid/cantrips");
    expect(cantrips?.options).toContain("srd52:spell/druidcraft");
    expect(sheetOf(c).feats).toContain("srd52:feat/magic-initiate-druid");
    expect(sheetOf(c).feats).not.toContain("srd52:feat/magic-initiate");
  });

  it("a Sage can take it again with Versatile, for another list: both lists, each with its own picks", () => {
    const c = initiate("sage");
    c.selections["srd52:trait/versatile/versatile-feat"] = ["srd52:feat/magic-initiate"];
    c.selections["srd52:feat/magic-initiate/spell-list"] = ["srd52:feat/magic-initiate-cleric"];
    const sheet = sheetOf(c);
    expect([...sheet.feats].sort()).toEqual(["srd52:feat/magic-initiate-cleric", WIZARD]);
    expect(choice(c, `${WIZARD}/cantrips`)).toBeDefined();
    expect(choice(c, "srd52:feat/magic-initiate-cleric/cantrips")).toBeDefined();
  });

  it("while Versatile's list is still to pick, its Magic Initiate stays listed beside the Sage's", () => {
    const c = initiate("sage");
    c.selections["srd52:trait/versatile/versatile-feat"] = ["srd52:feat/magic-initiate"];
    expect([...sheetOf(c).feats].sort()).toEqual(["srd52:feat/magic-initiate", WIZARD]);
  });

  it("an ability a pack wrote wrong in its choice is left out, and the sheet still derives", () => {
    const c = initiate("sage");
    c.selections[`${WIZARD}/cantrips`] = ["srd52:spell/fire-bolt"];
    const index = new Map(bothIndex);
    const wizard = index.get(WIZARD);
    if (!wizard) throw new Error("no Wizard list");
    index.set(WIZARD, {
      ...wizard,
      effects: wizard.effects.map((e) =>
        e.type === "choice" && e.grants === "spellAbility" ? { ...e, from: ["intelligence"] } : e,
      ),
    });
    c.selections[`${WIZARD}/spellcasting-ability`] = ["intelligence"];
    expect(deriveSheet(c, index).grantedCasting).toEqual([]);
  });

  it("a Sage warlock with Lessons of the First Ones picks a second list there", () => {
    const c = initiate("sage");
    c.classes = [{ classId: "srd52:class/warlock", level: 2 }];
    c.selections["srd52:feature/warlock-eldritch-invocations/option"] = [
      "srd52:feature/invocation-lessons-of-the-first-ones-magic-initiate",
    ];
    const lists = "srd52:feature/invocation-lessons-of-the-first-ones-magic-initiate/spell-list";
    expect(choice(c, lists)?.options).toContain("srd52:feat/magic-initiate-druid");
    c.selections[lists] = ["srd52:feat/magic-initiate-druid"];
    expect([...sheetOf(c).feats].sort()).toEqual(["srd52:feat/magic-initiate-druid", WIZARD]);
  });

  it("no list of feats offers a list on its own: only Magic Initiate, which asks for it", () => {
    const versatile = choice(make("human"), "srd52:trait/versatile/versatile-feat");
    expect(versatile?.options).toContain("srd52:feat/magic-initiate");
    expect(versatile?.options.some((o) => o.startsWith("srd52:feat/magic-initiate-"))).toBe(false);
  });

  it("Versatile also offers an origin feat that a pack adds (Musician), not one of another category", () => {
    const index = new Map(bothIndex);
    const feat = (slug: string, category: string) =>
      index.set(`home:feat/${slug}`, {
        id: `home:feat/${slug}`,
        kind: "feat",
        effects: [],
        data: { category },
      });
    feat("musician", "origin");
    feat("tough-general", "general");
    feat("alert", "origin");
    const key = "srd52:trait/versatile/versatile-feat";
    const options = deriveSheet(make("human"), index).choices.find((x) => x.key === key)?.options;
    expect(options).toContain("home:feat/musician");
    expect(options).not.toContain("home:feat/tough-general");
    expect(options).toContain("srd52:feat/alert");
    // A pack's feat of the name an SRD one has is not offered twice.
    expect(options).not.toContain("home:feat/alert");
  });
});

describe("the spellcasting ability of the 2024 lineages and legacies", () => {
  it("is picked with the lineage, and the spells of the lineage are cast with it", () => {
    const c = make("elf", 1, { choice: "elven-lineage", option: "elven-lineage-high-elf" });
    c.abilityBase = { ...c.abilityBase, cha: 14 };
    const key = "srd52:trait/elven-lineage-high-elf/spellcasting-ability";
    expect(sheetOf(c).choices.find((x) => x.key === key)?.options).toEqual(["int", "wis", "cha"]);
    c.selections[key] = ["cha"];
    const casting = sheetOf(c).grantedCasting.find(
      (g) => g.spell === "srd52:spell/prestidigitation",
    );
    expect(casting).toMatchObject({ ability: "cha", saveDc: 12, attackBonus: 4 });
  });

  it("a tiefling casts Thaumaturgy (Otherworldly Presence) with the ability of its legacy", () => {
    const c = make("tiefling", 1, {
      choice: "fiendish-legacy",
      option: "fiendish-legacy-infernal",
    });
    c.abilityBase = { ...c.abilityBase, wis: 16 };
    expect(sheetOf(c).grantedSpells).toContain("srd52:spell/thaumaturgy");
    c.selections["srd52:trait/fiendish-legacy-infernal/spellcasting-ability"] = ["wis"];
    const thaumaturgy = sheetOf(c).grantedCasting.find(
      (g) => g.spell === "srd52:spell/thaumaturgy",
    );
    expect(thaumaturgy).toMatchObject({ ability: "wis", saveDc: 13, attackBonus: 5 });
  });

  it("every lineage or legacy that gives spells asks for it", () => {
    const options: [string, string, string][] = [
      ["elf", "elven-lineage", "elven-lineage-drow"],
      ["elf", "elven-lineage", "elven-lineage-wood-elf"],
      ["gnome", "gnomish-lineage", "gnomish-lineage-forest-gnome"],
      ["gnome", "gnomish-lineage", "gnomish-lineage-rock-gnome"],
      ["tiefling", "fiendish-legacy", "fiendish-legacy-abyssal"],
      ["tiefling", "fiendish-legacy", "fiendish-legacy-chthonic"],
      ["tiefling", "fiendish-legacy", "fiendish-legacy-infernal"],
    ];
    for (const [species, lineage, option] of options) {
      const sheet = sheetOf(make(species, 1, { choice: lineage, option }));
      expect(
        sheet.choices.some((x) => x.key === `srd52:trait/${option}/spellcasting-ability`),
        option,
      ).toBe(true);
    }
  });
});

describe("Powerful Build (2024)", () => {
  it("doubles the carrying capacity of a goliath", () => {
    const c = createCharacter("srd52");
    c.abilityBase.str = 10;
    c.choices.species = "srd52:species/human";
    expect(deriveSheet(c, bothIndex).load.capacity).toBe(150);
    c.choices.species = "srd52:species/goliath";
    expect(deriveSheet(c, bothIndex).load.capacity).toBe(300);
  });
});
