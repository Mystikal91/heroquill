import { describe, expect, it } from "vitest";
import type { Effect, Entry } from "../data/schema";
import { bothIndex } from "../test/srd52";
import { type Character, createCharacter } from "./character";
import { passiveShift } from "./checks";
import { deriveSheet } from "./derive";
import { combineModes } from "./exhaustion";
import { explain } from "./explain";
import { equipItem } from "./slots";
import { assumeBeast } from "./wildShape";

type Edition = "srd51" | "srd52";
const sheetOf = (
  edition: Edition,
  cls: string,
  level: number,
  worn: string[] = [],
  subclass?: string,
) => {
  const c = createCharacter(edition);
  c.choices.species = `${edition}:species/human`;
  c.classes = [
    {
      classId: `${edition}:class/${cls}`,
      level,
      ...(subclass && { subclassId: `${edition}:subclass/${subclass}` }),
    },
  ];
  c.abilityBase = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  c.inventory = worn.map((slug) => ({
    itemId: `${edition}:item/${slug}`,
    quantity: 1,
    equipped: true,
    attuned: true,
  }));
  return deriveSheet(c, bothIndex);
};

describe("advantage on initiative", () => {
  it("comes with the features of the book, at their level", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      expect(sheetOf(edition, "barbarian", 6).initiativeAdvantage).toBe(false);
      expect(sheetOf(edition, "barbarian", 7).initiativeAdvantage).toBe(true);
    }
    expect(sheetOf("srd52", "fighter", 3, [], "champion").initiativeAdvantage).toBe(true);
    // The 2014 Remarkable Athlete is another thing (half the proficiency bonus).
    expect(sheetOf("srd51", "fighter", 7, [], "champion").initiativeAdvantage).toBe(false);
  });

  it("comes with an item in hand", () => {
    expect(sheetOf("srd51", "fighter", 1, ["rod-of-alertness"]).initiativeAdvantage).toBe(true);
    for (const slug of ["rod-of-alertness", "sentinel-shield", "weapon-of-warning"])
      expect(sheetOf("srd52", "fighter", 1, [slug]).initiativeAdvantage, slug).toBe(true);
  });
});

describe("mithral armor", () => {
  it("takes away the disadvantage on Stealth and the Strength needed", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      const plain = sheetOf(edition, "fighter", 1, ["chain-mail"]);
      expect(plain.armorClass.stealthDisadvantage).toBe(true);
      expect(plain.speed).toBe(20);
      expect(plain.warnings.map((w) => w.code)).toContain("strengthMinimum");
      const mithral = sheetOf(edition, "fighter", 1, ["chain-mail", "mithral-armor"]);
      expect(mithral.armorClass.stealthDisadvantage).toBe(false);
      expect(mithral.speed).toBe(30);
      expect(mithral.warnings.map((w) => w.code)).not.toContain("strengthMinimum");
      expect(mithral.armorClass.value).toBe(16);
    }
  });
});

describe("mithral armor on the board", () => {
  it("goes with the armor it is made of, and takes nothing off", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      const ids = ["chain-mail", "mithral-armor"].map((slug) => `${edition}:item/${slug}`);
      const inventory = ids.map((itemId) => ({ itemId, quantity: 1, equipped: false }));
      for (const id of ids) equipItem(inventory, bothIndex, id);
      expect(inventory.map((i) => i.equipped)).toEqual([true, true]);
    }
  });
});

describe("advantage on initiative in the shape of a beast", () => {
  it("stays when a feature gives it, not when an item merged into the shape does", () => {
    const wolf = (cls: string, level: number, worn: string[]) => {
      const c = createCharacter("srd51");
      c.classes = [
        { classId: "srd51:class/druid", level: 2 },
        { classId: `srd51:class/${cls}`, level },
      ];
      c.inventory = worn.map((slug) => ({
        itemId: `srd51:item/${slug}`,
        quantity: 1,
        equipped: true,
      }));
      c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
      return deriveSheet(c, bothIndex).initiativeAdvantage;
    };
    expect(wolf("fighter", 1, ["rod-of-alertness"])).toBe(false);
    expect(wolf("barbarian", 7, [])).toBe(true);
  });
});

describe("advantage and disadvantage on a skill", () => {
  const skill = (sheet: ReturnType<typeof sheetOf>, slug: string) =>
    sheet.skills.find((s) => s.id.endsWith(`/${slug}`));

  it("comes from an item or a feature, and raises the passive score by 5", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      const plain = sheetOf(edition, "fighter", 3);
      expect(skill(plain, "perception")).not.toHaveProperty("modes");
      const alert = sheetOf(edition, "fighter", 3, ["rod-of-alertness"]);
      expect(skill(alert, "perception")?.modes).toEqual(["advantage"]);
      expect(skill(alert, "stealth")).not.toHaveProperty("modes");
      expect(alert.passivePerception).toBe(plain.passivePerception + 5);
      const c = createCharacter(edition);
      const why = explain({ kind: "passivePerception" }, alert, c, bothIndex);
      expect(why?.lines.reduce((sum, l) => sum + l.value, 0)).toBe(alert.passivePerception);
    }
    const champion = sheetOf("srd52", "fighter", 3, [], "champion");
    expect(skill(champion, "athletics")?.modes).toEqual(["advantage"]);
  });

  it("is a disadvantage on Stealth in noisy armor, which an advantage cancels", () => {
    const noisy = sheetOf("srd52", "fighter", 1, ["chain-mail"]);
    expect(skill(noisy, "stealth")?.modes).toEqual(["disadvantage"]);
    expect(passiveShift(skill(noisy, "stealth"))).toBe(-5);
    const both = sheetOf("srd52", "fighter", 1, ["chain-mail", "boots-of-elvenkind"]);
    expect(passiveShift(skill(both, "stealth"))).toBe(0);
    const mithral = sheetOf("srd52", "fighter", 1, ["chain-mail", "mithral-armor"]);
    expect(skill(mithral, "stealth")).not.toHaveProperty("modes");
  });
});

describe("what is worn merges into the shape of a beast", () => {
  const druid = (worn: string[], beast: boolean) => {
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/druid", level: 5 }];
    c.inventory = worn.map((slug) => ({
      itemId: `srd51:item/${slug}`,
      quantity: 1,
      equipped: true,
    }));
    if (beast) c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
    return deriveSheet(c, bothIndex);
  };
  const numbers = (s: ReturnType<typeof druid>) => ({
    save: s.saves.cha.bonus,
    skill: s.skills.find((k) => k.id.endsWith("/arcana"))?.bonus,
    initiative: s.initiative,
    attack: s.spellcasters[0]?.attackBonus,
    darkvision: s.senses.darkvision,
    defenses: s.defenses,
    immune: s.conditionImmunities,
    passive: s.passivePerception,
    told: s.bonuses,
  });
  const WORN = [
    "stone-of-good-luck-luckstone",
    "staff-of-the-woodlands",
    "goggles-of-night",
    "ring-of-warmth",
    "periapt-of-proof-against-poison",
    "rod-of-alertness",
  ];

  it("so it gives no bonus, sense or defense there, and all of them outside", () => {
    expect(numbers(druid(WORN, true))).toEqual(numbers(druid([], true)));
    const worn = numbers(druid(WORN, false));
    const bare = numbers(druid([], false));
    expect(worn.save).toBe(bare.save + 1);
    expect(worn.initiative).toBe(bare.initiative + 1);
    expect(worn.attack).toBe((bare.attack ?? 0) + 2);
    expect(worn.darkvision).toBe(60);
    expect(worn.immune).toHaveLength(1);
  });
});

describe("what still counts in the shape of a beast", () => {
  const RESISTANT = "srd51:trait/dwarven-resilience";
  const made = (slug: string, effects: Effect[], category = "magic-items"): Entry => ({
    id: `test:item/${slug}`,
    kind: "item",
    effects,
    data: { category, cost: { amount: 0, unit: "gp" }, rarity: "rare" },
  });
  const save: Effect = { type: "modifier", target: "save", value: 1 };
  const index = new Map<string, Entry>([
    ...bothIndex,
    ...[
      made("ring", [save]),
      made("gift", [save], "supernatural-gifts"),
      made("dwarf-belt", [{ type: "trait", id: RESISTANT }]),
      made("stone", [
        { type: "proficiency", category: "save", target: "cha" },
        { type: "proficiency", category: "skill", target: "arcana" },
      ]),
    ].map((e) => [e.id, e] as const),
  ]);
  const wolf = (worn: string[], edit: (c: Character) => void = () => {}) => {
    const c = createCharacter("srd51");
    c.choices.species = "srd51:species/dwarf";
    c.classes = [{ classId: "srd51:class/druid", level: 5 }];
    c.inventory = worn.map((slug) => ({
      itemId: `test:item/${slug}`,
      quantity: 1,
      equipped: true,
    }));
    c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
    edit(c);
    const sheet = deriveSheet(c, index);
    for (const ability of ["cha", "wis"] as const) {
      const why = explain({ kind: "save", ability }, sheet, c, index);
      expect(why?.lines.reduce((sum, l) => sum + l.value, 0)).toBe(sheet.saves[ability].bonus);
    }
    return sheet;
  };
  const bare = wolf([]).saves.cha.bonus;

  it("a supernatural gift, which is not worn, but not a ring", () => {
    expect(wolf(["ring"]).saves.cha.bonus).toBe(bare);
    expect(wolf(["gift"]).saves.cha.bonus).toBe(bare + 1);
  });

  it("a trait of the species, also when an item gives the same one", () => {
    const poison = (worn: string[]) => JSON.stringify(wolf(worn).defenses).includes("poison");
    expect(poison([])).toBe(true);
    expect(poison(["dwarf-belt"])).toBe(true);
  });

  it("a spell in force and an effect written by hand", () => {
    const resisting = wolf([], (c) => {
      const effects: Effect[] = [save, { type: "defense", kind: "resistance", damage: "slashing" }];
      c.play.customEffects = [{ id: "blessed", name: "Blessed", effects }];
    });
    expect(resisting.saves.cha.bonus).toBe(bare + 1);
    expect(JSON.stringify(resisting.defenses)).toContain("slashing");
    expect(JSON.stringify(wolf([]).defenses)).not.toContain("slashing");
    const shielded = wolf([], (c) => {
      c.play.activeSpells = ["srd51:spell/shield-of-faith"];
    });
    expect(shielded.armorClass.value).toBe(wolf([]).armorClass.value + 2);
  });

  it("not a score of the mind that an item raises, while hit points and uses stay", () => {
    const of = (beast: boolean, worn: string[]) => {
      const c = createCharacter("srd52");
      c.choices.species = "srd52:species/human";
      c.classes = [
        { classId: "srd52:class/druid", level: 5 },
        { classId: "srd52:class/bard", level: 1 },
      ];
      c.abilityBase = { str: 10, dex: 10, con: 12, int: 10, wis: 14, cha: 14 };
      c.inventory = worn.map((id) => ({ itemId: id, quantity: 1, equipped: true }));
      if (beast)
        c.play = {
          ...c.play,
          wildShape: { monster: "srd51:monster/wolf", hp: 0, max: 0, own: true },
        };
      return deriveSheet(c, minded);
    };
    const minded = new Map<string, Entry>([
      ...index,
      ...[
        made("crown", [
          { type: "abilityFloor", ability: "cha", value: 19 },
          { type: "abilityBonus", ability: "wis", value: 2, max: 20 },
          { type: "abilityFloor", ability: "con", value: 19 },
        ]),
      ].map((e) => [e.id, e] as const),
    ]);
    const crown = ["test:item/crown"];
    const [standing, wolf52, bareWolf] = [of(false, crown), of(true, crown), of(true, [])];
    expect(standing.abilities.cha.score).toBe(19);
    expect(standing.abilities.wis.score).toBe(16);
    expect(wolf52.abilities.cha.score).toBe(14);
    expect(wolf52.abilities.wis.score).toBe(14);
    expect(wolf52.abilities.con.score).toBe(12);
    expect(wolf52.saves).toEqual(bareWolf.saves);
    expect(wolf52.spellcasters[0]?.saveDc).toBe(bareWolf.spellcasters[0]?.saveDc);
    // "You retain your Hit Points and Hit Point Dice", and the uses are those of the last rest.
    expect(wolf52.hitPoints).toEqual(standing.hitPoints);
    expect(wolf52.hitPoints.max).toBeGreaterThan(bareWolf.hitPoints.max);
    expect(wolf52.resources).toEqual(standing.resources);
    expect(wolf52.spellcasters.map((s) => s.lists)).toEqual(
      standing.spellcasters.map((s) => s.lists),
    );
  });

  it("a score that a book raised for good, not one of an item that asks for attunement", () => {
    const wis: Effect = { type: "abilityBonus", ability: "wis", value: 2 };
    const withItem = (attunement: boolean) => {
      const item = made("tome", [wis]);
      const raised = new Map(index).set(item.id, { ...item, data: { ...item.data, attunement } });
      const c = createCharacter("srd51");
      c.classes = [{ classId: "srd51:class/druid", level: 5 }];
      c.inventory = [{ itemId: item.id, quantity: 1, equipped: true }];
      const standing = deriveSheet(c, raised).abilities.wis.score;
      c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
      return deriveSheet(c, raised).abilities.wis.score - standing;
    };
    expect(withItem(false)).toBe(0);
    expect(withItem(true)).toBe(-2);
  });

  it("the uses the person set on a trait of an item, and what spends them", () => {
    const trait: Entry = { id: "test:trait/spark", kind: "trait", effects: [], data: {} };
    const item = made("spark-ring", [{ type: "trait", id: trait.id }]);
    const sparked = new Map(index).set(trait.id, trait).set(item.id, item);
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/druid", level: 5 }];
    c.inventory = [{ itemId: item.id, quantity: 1, equipped: true }];
    c.featureSettings = { [trait.id]: { uses: 3, recharge: "long" } };
    const standing = deriveSheet(c, sparked);
    expect(standing.resources.some((r) => r.max === 3)).toBe(true);
    c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
    expect(deriveSheet(c, sparked).resources).toEqual(standing.resources);
  });

  it("not a proficiency that an item gives", () => {
    const sheet = wolf(["stone"]);
    expect(sheet.saves.cha).toEqual(wolf([]).saves.cha);
    expect(sheet.skills).toEqual(wolf([]).skills);
  });
});

describe("advantages and disadvantages together", () => {
  it("cancel each other out, however many there are", () => {
    expect(combineModes("normal", "normal")).toBe("normal");
    expect(combineModes("normal", "advantage", "advantage")).toBe("advantage");
    expect(combineModes("disadvantage", "normal")).toBe("disadvantage");
    expect(combineModes("advantage", "disadvantage", "disadvantage")).toBe("normal");
  });
});
