import { describe, expect, it } from "vitest";
import { srd51Index } from "../test/srd51";
import { loadSrd52Pack, srd52Packs } from "../test/srd52";
import { createCharacter } from "./character";
import { deriveSheet, indexPacks } from "./derive";
import { explain } from "./explain";
import { applyDamage, currentHp } from "./play";
import { assumeBeast, assumeBeastKeepingHitPoints, leaveBeast } from "./wildShape";

/** A level 4 druid with Wisdom 16 (+3, proficient in Perception: +5), Strength 8 and Dexterity 12. */
function druid() {
  const c = createCharacter("srd51");
  c.classes = [{ classId: "srd51:class/druid", level: 4 }];
  c.abilityBase = { str: 8, dex: 12, con: 14, int: 10, wis: 16, cha: 10 };
  c.selections = {};
  return c;
}

const skill = (sheet: ReturnType<typeof deriveSheet>, slug: string) =>
  sheet.skills.find((s) => s.id.endsWith(`/${slug}`));

describe("a druid in the shape of a beast", () => {
  const own = deriveSheet(druid(), srd51Index);
  const wolf = (() => {
    const c = druid();
    c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
    return deriveSheet(c, srd51Index);
  })();

  it("has the physical scores, the armor class and the speed of the beast", () => {
    // The wolf: Strength 12, Dexterity 15, Constitution 12, armor class 13, speed 40.
    expect(wolf.abilities.str.score).toBe(12);
    expect(wolf.abilities.dex.score).toBe(15);
    expect(wolf.abilities.con.score).toBe(12);
    expect(wolf.armorClass.value).toBe(13);
    expect(wolf.speed).toBe(40);
    expect(own.abilities.str.score).toBe(8);
  });

  it("keeps their own scores for what multiclassing asks", () => {
    const warned = (form: "own" | "beast", str: number) => {
      const c = druid();
      c.classes.push({ classId: "srd51:class/barbarian", level: 1 });
      c.abilityBase.str = str;
      // A brown bear: Strength 19. A cat: Strength 3.
      if (form === "beast")
        c.play = assumeBeast(c.play, `srd51:monster/${str < 13 ? "brown-bear" : "cat"}`, 11);
      return deriveSheet(c, srd51Index).warnings.some((w) => w.code === "multiclassPrerequisite");
    };
    expect(warned("own", 8)).toBe(true);
    expect(warned("beast", 8)).toBe(true);
    expect(warned("own", 14)).toBe(false);
    expect(warned("beast", 14)).toBe(false);
  });

  it("counts the spells in force on the beast, not what is worn", () => {
    const c = druid();
    c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
    const of = (...spells: string[]) => {
      c.play.activeSpells = spells.map((s) => `srd51:spell/${s}`);
      const s = deriveSheet(c, srd51Index);
      return [s.armorClass.value, s.speed];
    };
    expect(of()).toEqual([13, 40]);
    // Barkskin: at least 16. Shield of Faith: +2. Haste: +2 and twice the speed. Longstrider: 10 feet more.
    expect(of("barkskin")).toEqual([16, 40]);
    expect(of("shield-of-faith")).toEqual([15, 40]);
    expect(of("barkskin", "shield-of-faith")).toEqual([18, 40]);
    expect(of("haste", "longstrider")).toEqual([15, 100]);
    // Mage Armor: 13 + the wolf's Dexterity (+2), better than its 13.
    expect(of("mage-armor")).toEqual([15, 40]);
    // Armor, shield and ring merge into the wolf; a number forced by hand is the druid's own.
    c.inventory = ["leather-armor", "shield", "ring-of-protection"].map((slug) => ({
      itemId: `srd51:item/${slug}`,
      quantity: 1,
      equipped: true,
    }));
    c.overrides = { ac: 20, speed: 5 };
    expect(of()).toEqual([13, 40]);
    c.play = leaveBeast(c.play);
    expect(of()).toEqual([20, 5]);
  });

  it("takes the speed of the beast, whatever that of the species and of what is worn", () => {
    const index = indexPacks(...srd52Packs, loadSrd52Pack("monsters"));
    const c = createCharacter("srd52");
    c.classes = [{ classId: "srd52:class/druid", level: 6 }];
    c.choices.species = "srd52:species/elf";
    c.inventory = [{ itemId: "srd52:item/ring-of-swimming", quantity: 1, equipped: true }];
    const choice = deriveSheet(c, index).choices.find((o) =>
      o.options.some((id) => id.endsWith("elven-lineage-wood-elf")),
    );
    const woodElf = choice?.options.find((id) => id.endsWith("wood-elf"));
    if (!choice || !woodElf) throw new Error("no wood elf");
    c.selections[choice.key] = [woodElf];
    expect(deriveSheet(c, index).speed).toBe(35);
    c.overrides.speed = 5;
    c.play = assumeBeastKeepingHitPoints(c.play, "srd52:monster/wolf", 6);
    const sheet = deriveSheet(c, index);
    expect(sheet.speed).toBe(40);
    expect(sheet.movement.swim).not.toBe(40);
    expect(explain({ kind: "speed" }, sheet, c, index)).toMatchObject({
      total: 40,
      forced: false,
      lines: [{ part: "base", value: 40 }],
    });
  });

  it("keeps their own mind and level", () => {
    expect(wolf.abilities.wis.score).toBe(own.abilities.wis.score);
    expect(wolf.abilities.int.score).toBe(own.abilities.int.score);
    expect(wolf.proficiencyBonus).toBe(own.proficiencyBonus);
    expect(wolf.level).toBe(4);
  });

  it("uses the scores of the beast for the checks that depend on them", () => {
    // Athletics goes with Strength: -1 for the druid, +1 as a wolf.
    expect(skill(wolf, "athletics")?.bonus).toBe(1);
    expect(skill(own, "athletics")?.bonus).toBe(-1);
    expect(wolf.initiative).toBe(own.initiative + 1); // Dexterity 15 (+2) against 12 (+1)
  });

  it("takes the skills and saves of the beast where they are better", () => {
    // The wolf is good at Stealth (+4): better than the druid's Dexterity (+1) alone.
    expect(skill(wolf, "stealth")?.bonus).toBe(4);
    expect(skill(own, "stealth")?.bonus).toBe(2 - 1); // Dexterity 12 (+1), no proficiency
    // Never worse: a skill the beast does not have keeps the druid's own bonus.
    expect(skill(wolf, "insight")?.bonus).toBe(skill(own, "insight")?.bonus);
    expect(wolf.passivePerception).toBe(10 + (skill(wolf, "perception")?.bonus ?? 0));
  });

  it("goes back to the sheet of the druid when the shape ends", () => {
    const back = druid();
    back.play = assumeBeast(back.play, "srd51:monster/wolf", 11);
    back.play = leaveBeast(back.play);
    expect(deriveSheet(back, srd51Index).abilities.str.score).toBe(8);
  });

  it("does nothing when the beast is not known", () => {
    const c = druid();
    c.play = assumeBeast(c.play, "imp1:monster/missing", 5);
    expect(deriveSheet(c, srd51Index).abilities.str.score).toBe(8);
  });

  it("does not change the druid's own hit points (2014), which wait under the beast's", () => {
    const c = druid(); // Constitution 14: the wolf has 12
    const max = deriveSheet(c, srd51Index).hitPoints;
    c.play = assumeBeast(c.play, "srd51:monster/wolf", 11);
    expect(deriveSheet(c, srd51Index).hitPoints).toEqual(max);
  });

  it("keeps the druid's own hit points whatever the Constitution of the beast (2024)", () => {
    const index = indexPacks(...srd52Packs, loadSrd52Pack("monsters"));
    const c = createCharacter("srd52");
    c.classes = [{ classId: "srd52:class/druid", level: 6 }];
    c.abilityBase = { str: 8, dex: 12, con: 16, int: 10, wis: 16, cha: 10 };
    const maxOf = () => deriveSheet(c, index).hitPoints.max;
    expect(maxOf()).toBe(51); // 8 + 3, then five levels of 5 + 3
    // The wolf's Constitution is 12 and the brown bear's is 15: lower than the druid's.
    for (const beast of ["wolf", "brown-bear"]) {
      c.play = assumeBeastKeepingHitPoints(c.play, `srd52:monster/${beast}`, 6);
      expect(maxOf(), beast).toBe(51);
    }
    // The saving throw is the beast's: the bear's +2, where the druid has +3.
    expect(deriveSheet(c, index).saves.con.bonus).toBe(2);

    // 11 damage: 6 off the temporary hit points, 5 off the druid's own, which stay so after the shape.
    c.play = applyDamage(c.play, maxOf(), 11);
    c.play = leaveBeast(c.play);
    expect(currentHp(c.play, maxOf())).toBe(46);

    // A druid with less Constitution than the bear gains nothing.
    c.abilityBase.con = 10;
    c.play = assumeBeastKeepingHitPoints(c.play, "srd52:monster/brown-bear", 6);
    expect(maxOf()).toBe(33);
  });
});
