import { describe, expect, it } from "vitest";
import type { Entry } from "../data/schema";
import { backgroundFeatAsEffect } from "../storage/packFormat";
import { bothIndex } from "../test/srd52";
import { createCharacter, createPlayState } from "./character";
import { deriveSheet } from "./derive";
import { longRest, resourceLeft, setResourceUsed, shortRest } from "./play";

const STYLE = "srd52:feature/fighter-fighting-style/fighting-style";
const SECOND_STYLE = "srd52:subclass/champion"; // the Champion's own feature is below
const MORE_STYLE = "srd52:feature/champion-additional-fighting-style/fighting-style";
const BOON = "srd52:feature/fighter-epic-boon/epic-boon";

function fighter(level: number, subclass = true) {
  const c = createCharacter("srd52");
  c.choices.species = "srd52:species/human";
  c.choices.background = "srd52:background/soldier";
  c.classes = [
    {
      classId: "srd52:class/fighter",
      level,
      ...(subclass && level >= 3 && { subclassId: SECOND_STYLE }),
    },
  ];
  c.abilityBase = { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 };
  return c;
}

const usesOf = (level: number, feature: string) =>
  deriveSheet(fighter(level), bothIndex).resources.find(
    (r) => r.entry === `srd52:feature/${feature}`,
  );

describe("a 2024 Fighter", () => {
  it("picks a Fighting Style feat from the four of the SRD", () => {
    const pick = deriveSheet(fighter(1), bothIndex).choices.find((c) => c.key === STYLE);
    expect(pick?.choose).toBe(1);
    expect([...(pick?.options ?? [])].sort()).toEqual([
      "srd52:feat/archery",
      "srd52:feat/defense",
      "srd52:feat/great-weapon-fighting",
      "srd52:feat/two-weapon-fighting",
    ]);
  });

  it("also offers the Fighting Style feats that a pack adds", () => {
    const index = new Map(bothIndex);
    index.set("book:feat/blind-fighting", {
      id: "book:feat/blind-fighting",
      kind: "feat",
      effects: [],
      data: { category: "fighting-style" },
    });
    // A feat of another category, and one that is a version of another, are not styles to pick.
    index.set("book:feat/lucky", {
      id: "book:feat/lucky",
      kind: "feat",
      effects: [],
      data: { category: "general" },
    });
    // The book's own Archery is the SRD's: not offered twice. A version of another feat is not a style to pick.
    index.set("book:feat/archery", {
      id: "book:feat/archery",
      kind: "feat",
      effects: [],
      data: { category: "fighting-style" },
    });
    index.set("book:feat/variant-style", {
      id: "book:feat/variant-style",
      kind: "feat",
      effects: [],
      data: { category: "fighting-style", variantOf: "book:feat/blind-fighting" },
    });
    const pick = deriveSheet(fighter(1), index).choices.find((c) => c.key === STYLE);
    expect(pick?.options).not.toContain("book:feat/archery");
    expect(pick?.options).not.toContain("book:feat/variant-style");
    expect(pick?.options).toContain("book:feat/blind-fighting");
    expect(pick?.options).not.toContain("book:feat/lucky");
    expect(pick?.options.length).toBe(5);
  });

  it("gives the feat that a background of the Studio named in its data, once the pack is read", () => {
    const index = new Map(bothIndex);
    index.set("mine:feat/tough-guy", {
      id: "mine:feat/tough-guy",
      kind: "feat",
      effects: [{ type: "modifier", target: "initiative", value: 5 }],
      data: {},
    });
    // The field of older packs becomes the effect when the pack is read (migratePackRecord).
    const brawler: Entry = backgroundFeatAsEffect({
      id: "mine:background/brawler",
      kind: "background",
      effects: [],
      data: { feat: "mine:feat/tough-guy" },
    });
    expect(brawler.data.feat).toBeUndefined();
    index.set(brawler.id, brawler);
    const plain = deriveSheet(fighter(1), index).initiative;
    const c = fighter(1);
    c.choices.background = "mine:background/brawler";
    const sheet = deriveSheet(c, index);
    expect(sheet.initiative).toBe(plain + 5);
    expect(sheet.feats).toContain("mine:feat/tough-guy");
  });

  it("gets +1 armor class from Defense only while wearing armor", () => {
    const c = fighter(1);
    c.selections[STYLE] = ["srd52:feat/defense"];
    c.inventory = [{ itemId: "srd51:item/chain-mail", quantity: 1, equipped: true }];
    const worn = deriveSheet(c, bothIndex).armorClass.value;
    const without = fighter(1);
    without.selections[STYLE] = ["srd52:feat/archery"];
    without.inventory = [{ itemId: "srd51:item/chain-mail", quantity: 1, equipped: true }];
    expect(worn).toBe(deriveSheet(without, bothIndex).armorClass.value + 1);
    // No armor: no bonus.
    const bare = fighter(1);
    bare.selections[STYLE] = ["srd52:feat/defense"];
    const bareArmorless = fighter(1);
    expect(deriveSheet(bare, bothIndex).armorClass.value).toBe(
      deriveSheet(bareArmorless, bothIndex).armorClass.value,
    );
  });

  it("adds 2 to ranged attacks with Archery and not to melee ones", () => {
    const c = fighter(1);
    c.selections[STYLE] = ["srd52:feat/archery"];
    c.inventory = [
      { itemId: "srd52:item/longbow", quantity: 1, equipped: true },
      { itemId: "srd52:item/longsword", quantity: 1, equipped: true },
    ];
    const sheet = deriveSheet(c, bothIndex);
    const bow = sheet.attacks.find((a) => a.itemId === "srd52:item/longbow");
    const sword = sheet.attacks.find((a) => a.itemId === "srd52:item/longsword");
    // Dexterity +2 and proficiency +2, then the style; the sword is Strength +2 and proficiency +2.
    expect(bow?.attackBonus).toBe(6);
    expect(sword?.attackBonus).toBe(4);
  });

  it("gives the Champion a second Fighting Style at level 7", () => {
    expect(deriveSheet(fighter(6), bothIndex).choices.some((c) => c.key === MORE_STYLE)).toBe(
      false,
    );
    const second = deriveSheet(fighter(7), bothIndex).choices.find((c) => c.key === MORE_STYLE);
    expect(second?.options.length).toBe(4);
  });

  it("picks an Epic Boon at level 19, and not before", () => {
    expect(deriveSheet(fighter(18), bothIndex).choices.some((c) => c.key === BOON)).toBe(false);
    const boon = deriveSheet(fighter(19), bothIndex).choices.find((c) => c.key === BOON);
    expect(boon?.options.length).toBe(7);
  });

  it("gets one use of Second Wind back on a short rest, all of them on a long one", () => {
    const wind = usesOf(5, "fighter-second-wind");
    expect(wind).toMatchObject({ max: 3, recovery: "long", shortRegain: 1 });
    const id = wind?.id as string;
    const spent = setResourceUsed(createPlayState(), id, 3, 3);
    const rested = shortRest(spent, "none", [], [{ id, count: wind?.shortRegain ?? 0 }]);
    expect(resourceLeft(rested, id, 3)).toBe(1);
    expect(resourceLeft(longRest(rested, {}), id, 3)).toBe(3);
    // Action Surge still comes back whole on a short rest.
    const surge = usesOf(5, "fighter-action-surge");
    expect(surge?.recovery).toBe("short");
    expect(surge?.shortRegain).toBeUndefined();
  });

  it("counts Second Wind, Action Surge and Indomitable by level", () => {
    expect(usesOf(1, "fighter-second-wind")?.max).toBe(2);
    expect(usesOf(4, "fighter-second-wind")?.max).toBe(3);
    expect(usesOf(10, "fighter-second-wind")?.max).toBe(4);
    expect(usesOf(1, "fighter-action-surge")).toBeUndefined();
    expect(usesOf(2, "fighter-action-surge")?.max).toBe(1);
    expect(usesOf(17, "fighter-action-surge")?.max).toBe(2);
    expect(usesOf(8, "fighter-indomitable")).toBeUndefined();
    expect(usesOf(9, "fighter-indomitable")?.max).toBe(1);
    expect(usesOf(13, "fighter-indomitable")?.max).toBe(2);
    expect(usesOf(17, "fighter-indomitable")?.max).toBe(3);
  });

  it("gives Alert's proficiency bonus on initiative", () => {
    const plain = deriveSheet(fighter(5), bothIndex).initiative;
    const c = fighter(5);
    c.feats = ["srd52:feat/alert"];
    expect(deriveSheet(c, bothIndex).initiative).toBe(plain + 3);
  });

  it("offers only General feats for a free pick, never the ability score increase itself", () => {
    const general = [...bothIndex.values()].filter(
      (e) => e.id.startsWith("srd52:feat/") && e.data.category === "general",
    );
    expect(general.map((e) => e.id).sort()).toEqual([
      "srd52:feat/ability-score-improvement",
      "srd52:feat/grappler",
    ]);
    expect(bothIndex.get("srd52:feat/ability-score-improvement")?.data.builtIn).toBe(true);
  });

  it("keeps the level a feat asks for in the form the pickers read", () => {
    expect(bothIndex.get("srd52:feat/grappler")?.data.prerequisites).toEqual([
      { type: "level", level: 4 },
    ]);
  });
});
