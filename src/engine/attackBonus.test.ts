import { describe, expect, it } from "vitest";
import type { Entry } from "../data/schema";
import { srd51Index } from "../test/srd51";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";

const ring: Entry = {
  id: "test:item/ring",
  kind: "item",
  effects: [
    { type: "modifier", target: "attack", value: 0, plus: "proficiency" },
    { type: "modifier", target: "damage", value: 1, plus: "cha" },
  ],
  data: { category: "rings", cost: { amount: 0, unit: "gp" }, rarity: "rare" },
};
const index = new Map<string, Entry>([...srd51Index, [ring.id, ring]]);

describe("a bonus to attacks that adds the proficiency bonus or an ability", () => {
  const sheetOf = (worn: boolean, ...arms: string[]) => {
    const c = createCharacter("srd51");
    c.choices.species = "srd51:species/human";
    c.classes = [{ classId: "srd51:class/fighter", level: 1 }];
    c.abilityBase = { str: 13, dex: 10, con: 10, int: 10, wis: 10, cha: 15 };
    c.inventory = [...arms, ...(worn ? [ring.id] : [])].map((itemId) => ({
      itemId,
      quantity: 1,
      equipped: true,
    }));
    return deriveSheet(c, index);
  };

  it("counts with a weapon", () => {
    const plain = sheetOf(false, "srd51:item/longsword").attacks[0];
    const bonus = sheetOf(true, "srd51:item/longsword").attacks[0];
    expect(bonus?.attackBonus).toBe((plain?.attackBonus ?? 0) + 2);
    expect(bonus?.damage?.bonus).toBe((plain?.damage?.bonus ?? 0) + 4);
    expect(bonus?.twoHandedDamage?.bonus).toBe((plain?.twoHandedDamage?.bonus ?? 0) + 4);
  });

  it("counts with bare hands", () => {
    const plain = sheetOf(false).unarmed;
    const bonus = sheetOf(true).unarmed;
    expect(bonus?.attackBonus).toBe((plain?.attackBonus ?? 0) + 2);
    expect(bonus?.damage?.bonus).toBe((plain?.damage?.bonus ?? 0) + 4);
  });
});
