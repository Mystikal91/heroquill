import { describe, expect, it } from "vitest";
import type { Effect, Entry } from "../data/schema";
import { srd51Index } from "../test/srd51";
import { type Character, createCharacter } from "./character";
import { deriveSheet } from "./derive";

/** "You gain proficiency in the skill, or Expertise if you are already proficient" (the 2024 Keen Mind). */
const either: Effect = {
  type: "proficiency",
  category: "skill",
  target: "arcana",
  orExpertise: true,
};
const feat = (slug: string, ...effects: Effect[]): Entry => ({
  id: `test:feat/${slug}`,
  kind: "feat",
  effects,
  data: {},
});
const ring = (slug: string): Entry => ({
  id: `test:item/${slug}`,
  kind: "item",
  effects: [either],
  data: { category: "rings", cost: { amount: 0, unit: "gp" }, rarity: "rare" },
});
const index = new Map<string, Entry>([
  ...srd51Index,
  ...[
    feat("keen", either),
    feat("sharp", either),
    feat("arcane", { type: "proficiency", category: "skill", target: "arcana" }),
    feat("expert", {
      type: "choice",
      id: "expert",
      choose: 1,
      grants: "expertise",
      from: ["arcana"],
    }),
    ring("ring"),
    ring("other-ring"),
  ].map((e) => [e.id, e] as const),
]);

/** A 5th-level fighter (proficiency +3) with Intelligence 10 and these feats, in this order. */
const sheetOf = (feats: string[], edit: (c: Character) => void = () => {}) => {
  const c = createCharacter("srd51");
  c.classes = [{ classId: "srd51:class/fighter", level: 5 }];
  c.abilityBase = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  c.feats = feats.map((slug) => `test:feat/${slug}`);
  edit(c);
  return deriveSheet(c, index);
};
const arcana = (sheet: ReturnType<typeof sheetOf>) =>
  sheet.skills.find((s) => s.id === "srd51:skill/arcana")?.bonus;

describe("a proficiency that is expertise for who has it", () => {
  it("is the proficiency alone when nothing else gives it", () => {
    expect(arcana(sheetOf([]))).toBe(0);
    expect(arcana(sheetOf(["keen"]))).toBe(3);
  });

  it("doubles the bonus when something else gives it, in any order", () => {
    expect(arcana(sheetOf(["keen", "arcane"]))).toBe(6);
    expect(arcana(sheetOf(["arcane", "keen"]))).toBe(6);
  });

  it("doubles it for two of its kind, and never more than twice", () => {
    expect(arcana(sheetOf(["keen", "sharp"]))).toBe(6);
    expect(arcana(sheetOf(["keen", "sharp", "arcane"]))).toBe(6);
  });

  it("counts one source once: two copies of a ring are not two", () => {
    const rings = (...slugs: string[]) =>
      arcana(
        sheetOf([], (c) => {
          c.inventory = slugs.map((slug) => ({
            itemId: `test:item/${slug}`,
            quantity: 1,
            equipped: true,
          }));
        }),
      );
    expect(rings("ring", "ring")).toBe(3);
    expect(rings("ring", "other-ring")).toBe(6);
  });

  it("is not offered again by a choice of expertise once it is one", () => {
    const options = (feats: string[]) =>
      sheetOf(feats).choices.find((p) => p.grants === "expertise")?.options;
    expect(options(["keen", "expert"])).toEqual(["arcana"]);
    expect(options(["keen", "arcane", "expert"])).toEqual([]);
  });
});
