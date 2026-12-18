import { describe, expect, it } from "vitest";
import { bothIndex as index } from "../test/srd52";
import { type ClassSpells, createCharacter } from "./character";
import { deriveSheet } from "./derive";
import { heldOutsideChoice, heldOutsideList } from "./spellsHeld";

type Edition = "srd51" | "srd52";
const spells = (edition: Edition, ...slugs: string[]) => slugs.map((s) => `${edition}:spell/${s}`);

function make(edition: Edition, ...classes: [string, number][]) {
  const c = createCharacter(edition);
  c.classes = classes.map(([name, level]) => ({ classId: `${edition}:class/${name}`, level }));
  c.abilityBase = { str: 10, dex: 14, con: 12, int: 16, wis: 16, cha: 16 };
  return c;
}
const lists = (part: Partial<ClassSpells>): ClassSpells => ({
  cantrips: [],
  known: [],
  prepared: [],
  ...part,
});

describe("spells the character has from somewhere else", () => {
  const INITIATE = "srd52:feat/magic-initiate-cleric";
  const CLERIC = "srd52:class/cleric";
  const [flame = "", bless = "", guidance = ""] = spells(
    "srd52",
    "sacred-flame",
    "bless",
    "guidance",
  );

  function acolyte() {
    const c = make("srd52", ["cleric", 1]);
    c.choices.background = "srd52:background/acolyte";
    c.selections[`${INITIATE}/cantrips`] = [flame];
    c.selections[`${INITIATE}/level-1-spell`] = [bless];
    return c;
  }

  it("are not offered again to the Cleric: the cantrip and the spell of the Acolyte's Magic Initiate", () => {
    const sheet = deriveSheet(acolyte(), index);
    expect([...heldOutsideList(sheet, index, CLERIC, "cantrips")]).toContain(flame);
    expect([...heldOutsideList(sheet, index, CLERIC, "prepared")]).toContain(bless);
    expect([...heldOutsideList(sheet, index, CLERIC, "cantrips")]).not.toContain(guidance);
  });

  it("are not offered to the feat when the class has them, but the feat's own picks are", () => {
    const c = acolyte();
    c.spells[CLERIC] = lists({ cantrips: [guidance] });
    const sheet = deriveSheet(c, index);
    const choice = sheet.choices.find((x) => x.key === `${INITIATE}/cantrips`);
    if (!choice) throw new Error("no choice");
    const held = heldOutsideChoice(sheet, index, choice);
    expect(held.has(guidance)).toBe(true);
    expect(held.has(flame)).toBe(false);
  });

  it("keep the picks made before: nothing is taken off a character that has a spell twice", () => {
    const c = acolyte();
    c.spells[CLERIC] = lists({ cantrips: [flame] });
    const sheet = deriveSheet(c, index);
    expect(sheet.spellcasters[0]?.lists.cantrips?.chosen).toEqual([flame]);
    expect(sheet.warnings).toEqual(deriveSheet(acolyte(), index).warnings);
  });

  it("are not offered to a second class, except to the spellbook of a wizard", () => {
    const c = make("srd52", ["sorcerer", 3], ["wizard", 3]);
    const [shield = "", light = ""] = spells("srd52", "shield", "light");
    c.spells["srd52:class/sorcerer"] = lists({ cantrips: [light], prepared: [shield] });
    const sheet = deriveSheet(c, index);
    const wizard = (list: "cantrips" | "known" | "prepared") =>
      heldOutsideList(sheet, index, "srd52:class/wizard", list);
    expect(wizard("cantrips").has(light)).toBe(true);
    expect(wizard("prepared").has(shield)).toBe(true);
    expect(wizard("known").size).toBe(0);
  });

  it("are offered again when nothing else can fill the list: the cantrips of a Cleric 10", () => {
    const c = acolyte();
    c.classes = [{ classId: CLERIC, level: 10 }];
    c.selections[`${INITIATE}/cantrips`] = [flame, guidance];
    const taken = deriveSheet(c, index);
    const order = taken.choices.find((x) => x.options.some((o) => o.includes("thaumaturge")));
    if (!order) throw new Error("no choice");
    c.selections[order.key] = order.options.filter((o) => o.includes("thaumaturge"));
    const extra = deriveSheet(c, index).choices.find(
      (x) => x.grants === "spell" && !x.source.includes("magic-initiate"),
    );
    if (!extra) throw new Error("no choice");
    c.selections[extra.key] = spells("srd52", "light");
    const sheet = deriveSheet(c, index);
    const pick = sheet.spellcasters[0]?.lists.cantrips;
    expect(pick?.allowed).toBe(5);
    expect(pick?.pool.length).toBe(7);
    expect(heldOutsideList(sheet, index, CLERIC, "cantrips").size).toBe(0);
  });

  it("stay on offer in 2014 when they are cast once a day: Slow of Mire the Mind", () => {
    const c = make("srd51", ["warlock", 5], ["sorcerer", 5]);
    const mire = "srd51:feature/eldritch-invocation-mire-the-mind";
    const invocations = deriveSheet(c, index).choices.find((x) => x.options.includes(mire));
    if (!invocations) throw new Error("no choice");
    c.selections[invocations.key] = [mire];
    const sheet = deriveSheet(c, index);
    const [slow = ""] = spells("srd51", "slow");
    expect(sheet.grantedSpells).toContain(slow);
    expect(heldOutsideList(sheet, index, "srd51:class/sorcerer", "known").has(slow)).toBe(false);
  });

  it("are not offered to the 2014 Bard who took them with Magical Secrets, nor the other way round", () => {
    const c = make("srd51", ["bard", 10], ["sorcerer", 5]);
    const [fireball = "", haste = ""] = spells("srd51", "fireball", "haste");
    const key = "srd51:feature/magical-secrets-1/secrets";
    c.selections[key] = [fireball];
    c.spells["srd51:class/sorcerer"] = lists({ known: [haste] });
    const sheet = deriveSheet(c, index);
    const secrets = sheet.choices.find((x) => x.key === key);
    if (!secrets) throw new Error("no choice");
    expect(heldOutsideList(sheet, index, "srd51:class/sorcerer", "known").has(fireball)).toBe(true);
    expect(heldOutsideChoice(sheet, index, secrets).has(haste)).toBe(true);
  });

  it("can be prepared from the wizard's own spellbook", () => {
    const c = make("srd52", ["wizard", 3]);
    const [shield = ""] = spells("srd52", "shield");
    c.spells["srd52:class/wizard"] = lists({ known: [shield] });
    const held = heldOutsideList(deriveSheet(c, index), index, "srd52:class/wizard", "prepared");
    expect(held.has(shield)).toBe(false);
  });

  it("can be mastered: Spell Mastery and Signature Spells pick what the wizard has prepared", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      const c = make(edition, ["wizard", 20]);
      const known = spells(edition, "shield", "misty-step", "fireball");
      c.spells[`${edition}:class/wizard`] = lists({ known, prepared: known });
      const sheet = deriveSheet(c, index);
      const choices = sheet.choices.filter((x) => /mastery|signature/.test(x.source));
      expect(choices.length, edition).toBeGreaterThan(1);
      for (const choice of choices)
        expect(heldOutsideChoice(sheet, index, choice).size, choice.key).toBe(0);
    }
  });

  it("stay on offer in 2014 when they are only cast at will: Mage Armor of Armor of Shadows", () => {
    const c = make("srd51", ["warlock", 2], ["wizard", 1]);
    const armor = "srd51:spell/mage-armor";
    const shadows = "srd51:feature/eldritch-invocation-armor-of-shadows";
    const invocations = deriveSheet(c, index).choices.find((x) => x.options.includes(shadows));
    if (!invocations) throw new Error("no choice");
    c.selections[invocations.key] = [shadows];
    const sheet = deriveSheet(c, index);
    expect(sheet.grantedSpells).toContain(armor);
    expect(heldOutsideList(sheet, index, "srd51:class/wizard", "prepared").has(armor)).toBe(false);
  });

  it("are not offered again to the 2014 High Elf wizard: the cantrip of the species", () => {
    const c = make("srd51", ["wizard", 1]);
    c.choices.species = "srd51:species/elf";
    c.choices.subspecies = "srd51:subspecies/high-elf";
    const choice = deriveSheet(c, index).choices.find((x) => x.grants === "spell");
    if (!choice) throw new Error("no choice");
    const [light = ""] = spells("srd51", "light");
    c.selections[choice.key] = [light];
    const held = heldOutsideList(deriveSheet(c, index), index, "srd51:class/wizard", "cantrips");
    expect(held.has(light)).toBe(true);
  });
});
