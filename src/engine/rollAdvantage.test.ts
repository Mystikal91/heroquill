import { describe, expect, it } from "vitest";
import { bothIndex } from "../test/srd52";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";
import { combineModes } from "./exhaustion";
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

describe("advantages and disadvantages together", () => {
  it("cancel each other out, however many there are", () => {
    expect(combineModes("normal", "normal")).toBe("normal");
    expect(combineModes("normal", "advantage", "advantage")).toBe("advantage");
    expect(combineModes("disadvantage", "normal")).toBe("disadvantage");
    expect(combineModes("advantage", "disadvantage", "disadvantage")).toBe("normal");
  });
});
