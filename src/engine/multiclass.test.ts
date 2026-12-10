import { describe, expect, it } from "vitest";
import type { Entry } from "../data/schema";
import { srd51Index as index } from "../test/srd51";
import { bothIndex } from "../test/srd52";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";
import { MULTICLASS_SLOTS, casterLevel, slotPools } from "./multiclass";

function multiclass(classes: { id: string; level: number }[], scores = {}) {
  const c = createCharacter("srd51");
  c.classes = classes.map((x) => ({ classId: `srd51:class/${x.id}`, level: x.level }));
  c.abilityBase = { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14, ...scores };
  return c;
}

describe("multiclass spell slots", () => {
  it("combines full casters into one caster level", () => {
    const sheet = deriveSheet(
      multiclass([
        { id: "wizard", level: 3 },
        { id: "cleric", level: 2 },
      ]),
      index,
    );
    // Caster level 5.
    expect(sheet.spellSlots).toEqual([4, 3, 2, 0, 0, 0, 0, 0, 0]);
    expect(sheet.spellcasters.map((c) => c.classId)).toEqual([
      "srd51:class/wizard",
      "srd51:class/cleric",
    ]);
    // Both classes use the shared slots.
    for (const caster of sheet.spellcasters) expect(caster.spellSlots).toEqual(sheet.spellSlots);
    expect(sheet.warnings).toEqual([]);
  });

  it("counts half of a paladin's or ranger's levels, rounded down", () => {
    const sheet = deriveSheet(
      multiclass([
        { id: "wizard", level: 2 },
        { id: "paladin", level: 5 },
      ]),
      index,
    );
    // 2 + floor(5 / 2) = 4.
    expect(sheet.spellSlots).toEqual([4, 3, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("keeps a single casting class on its own table", () => {
    const sheet = deriveSheet(
      multiclass([
        { id: "paladin", level: 5 },
        { id: "fighter", level: 2 },
      ]),
      index,
    );
    // Paladin 5 has its own table (4 first-level and 2 second-level slots), not the half-caster formula.
    expect(sheet.spellSlots).toEqual([4, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(sheet.spellcasters).toHaveLength(1);
  });

  it("keeps Pact Magic apart when a warlock multiclasses with another caster", () => {
    const sheet = deriveSheet(
      multiclass([
        { id: "wizard", level: 3 },
        { id: "warlock", level: 3 },
      ]),
      index,
    );
    expect(sheet.spellSlots).toEqual([4, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(sheet.pactSlots).toEqual({ level: 2, count: 2 });
  });

  it("shows a lone warlock's slots like any other class", () => {
    const sheet = deriveSheet(multiclass([{ id: "warlock", level: 3 }]), index);
    expect(sheet.spellSlots).toEqual([0, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(sheet.pactSlots).toBeUndefined();
  });

  it("has no slots for characters that cast nothing", () => {
    const sheet = deriveSheet(multiclass([{ id: "fighter", level: 4 }]), index);
    expect(sheet.spellcasters).toEqual([]);
    expect(sheet.spellSlots.every((n) => n === 0)).toBe(true);
  });
});

describe("half casters, by edition", () => {
  const slotsOf = (edition: "srd51" | "srd52", classes: [string, number][], packs = bothIndex) => {
    const c = createCharacter(edition);
    c.classes = classes.map(([id, level]) => ({ classId: `${edition}:class/${id}`, level }));
    c.abilityBase = { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 };
    const slots = deriveSheet(c, packs).spellSlots;
    return slots.slice(0, slots.findLastIndex((n) => n > 0) + 1);
  };

  it("count half of their levels, rounded down in 2014 and up in 2024", () => {
    // 2014: 2 + 1 = caster level 3. 2024: 3 + 1 = caster level 4.
    const paladin: [string, number][] = [
      ["paladin", 5],
      ["sorcerer", 1],
    ];
    expect(slotsOf("srd51", paladin)).toEqual([4, 2]);
    expect(slotsOf("srd52", paladin)).toEqual([4, 3]);
    // The example of the 2024 book: a Ranger 4 / Sorcerer 3 counts as a level 5 character.
    const ranger: [string, number][] = [
      ["ranger", 4],
      ["sorcerer", 3],
    ];
    expect(slotsOf("srd52", ranger)).toEqual([4, 3, 2]);
    // A single level counts in 2024, and in 2014 it does not (the class casts from level 2).
    const one: [string, number][] = [
      ["paladin", 1],
      ["wizard", 2],
    ];
    expect(slotsOf("srd52", one)).toEqual([4, 2]);
    expect(slotsOf("srd51", one)).toEqual([3]);
  });

  it("add up their levels before halving them, as the book says of the two classes together", () => {
    const both = (level: number): [string, number][] => [
      ["paladin", level],
      ["ranger", level],
    ];
    // 2024: half of 10 is caster level 5 (each on its own, rounded up, would be 6).
    expect(slotsOf("srd52", both(5))).toEqual([4, 3, 2]);
    // 2014: half of 6 is caster level 3 (each on its own, rounded down, would be 2).
    expect(slotsOf("srd51", both(3))).toEqual([4, 2]);
    // The third casters (Eldritch Knight, Arcane Trickster): a third of 9.
    expect(
      casterLevel([
        { kind: "third", level: 4, ownSlots: [] },
        { kind: "third", level: 5, ownSlots: [] },
      ]),
    ).toBe(3);
  });

  it("keep their own table when they are the only casting class (2024)", () => {
    expect(
      slotsOf("srd52", [
        ["paladin", 5],
        ["fighter", 2],
      ]),
    ).toEqual([4, 2]);
  });

  it("a 2014 half caster that casts from level 1 (the Artificer) is no full caster, and rounds up", () => {
    const ranger = bothIndex.get("srd51:class/ranger") as Entry;
    const data = structuredClone(ranger.data) as {
      spellcasting: { startsAtLevel: number };
      levels: { level: number; spellSlots?: number[] }[];
    };
    data.spellcasting.startsAtLevel = 1;
    for (const l of data.levels) if (l.level === 1) l.spellSlots = [2, 0, 0, 0, 0, 0, 0, 0, 0];
    const packs = new Map(bothIndex).set("srd51:class/ranger", { ...ranger, data });
    // 3 + 1 = caster level 4.
    expect(
      slotsOf(
        "srd51",
        [
          ["ranger", 5],
          ["wizard", 1],
        ],
        packs,
      ),
    ).toEqual([4, 3]);
  });
});

describe("multiclass tables", () => {
  it("has a row for every caster level up to 20", () => {
    expect(MULTICLASS_SLOTS).toHaveLength(20);
  });

  it("matches the full caster table of the wizard at each level", () => {
    for (let level = 1; level <= 20; level++) {
      const wizard = deriveSheet(multiclass([{ id: "wizard", level }]), index).spellSlots;
      expect(MULTICLASS_SLOTS[level - 1]).toEqual(wizard);
    }
  });

  it("ignores pact casters when working out the caster level", () => {
    expect(
      casterLevel([
        { kind: "full", level: 4, ownSlots: [] },
        { kind: "pact", level: 5, ownSlots: [] },
      ]),
    ).toBe(4);
    expect(slotPools([]).slots.every((n) => n === 0)).toBe(true);
  });
});

describe("multiclass prerequisites", () => {
  it("warns when an ability is below what a class asks for", () => {
    const sheet = deriveSheet(
      multiclass(
        [
          { id: "wizard", level: 3 },
          { id: "fighter", level: 1 },
        ],
        { str: 8, dex: 10, int: 13 },
      ),
      index,
    );
    const codes = sheet.warnings.filter((w) => w.code === "multiclassPrerequisite");
    expect(codes.length).toBeGreaterThan(0);
    expect(codes.every((w) => w.params.class === "srd51:class/fighter")).toBe(true);
  });

  it("is quiet when the abilities are high enough, and for a single class", () => {
    expect(
      deriveSheet(
        multiclass([
          { id: "wizard", level: 3 },
          { id: "fighter", level: 1 },
        ]),
        index,
      ).warnings,
    ).toEqual([]);
    expect(
      deriveSheet(multiclass([{ id: "fighter", level: 3 }], { str: 8, dex: 8 }), index).warnings,
    ).toEqual([]);
  });
});

describe("what a second class lets choose", () => {
  it("offers nothing when a homebrew class writes it wrong", () => {
    const bard = bothIndex.get("srd51:class/bard") as Entry;
    const data = bard.data as { multiclassing: object };
    const wrong = {
      ...bard,
      id: "hb:class/bard",
      data: { ...data, multiclassing: { ...data.multiclassing, proficiencyChoices: ["skill"] } },
    };
    const c = createCharacter("srd51");
    c.classes = ["srd51:class/fighter", wrong.id].map((classId) => ({ classId, level: 1 }));
    const sheet = deriveSheet(c, new Map([...bothIndex, [wrong.id, wrong]]));
    expect(sheet.choices.filter((x) => x.source === wrong.id)).toEqual([]);
  });

  const choicesOf = (ruleset: "srd51" | "srd52", first: string, second?: string) => {
    const c = createCharacter(ruleset);
    c.classes = [first, ...(second ? [second] : [])].map((slug) => ({
      classId: `${ruleset}:class/${slug}`,
      level: 1,
    }));
    return c;
  };
  for (const ruleset of ["srd51", "srd52"] as const) {
    it(`offers a skill to a fighter who becomes a ranger or a rogue (${ruleset})`, () => {
      for (const slug of ["ranger", "rogue"]) {
        const c = choicesOf(ruleset, "fighter", slug);
        const key = `${ruleset}:class/${slug}/multiclass-1`;
        const choice = deriveSheet(c, bothIndex).choices.find((x) => x.key === key);
        expect(choice?.choose).toBe(1);
        expect(choice?.options).toContain("skill:stealth");
        c.selections[key] = ["skill:stealth"];
        expect(deriveSheet(c, bothIndex).proficiencies.skill).toContain("stealth");
      }
    });

    it(`offers a skill and an instrument to a fighter who becomes a bard (${ruleset})`, () => {
      const made = deriveSheet(choicesOf(ruleset, "fighter", "bard"), bothIndex).choices.filter(
        (x) => x.source === `${ruleset}:class/bard`,
      );
      expect(made.map((x) => [x.id, x.choose])).toEqual([
        ["multiclass-1", 1],
        ["multiclass-2", 1],
      ]);
      expect(made[0]?.options).toHaveLength(18);
      expect(made[1]?.options).toContain("tool:lute");
    });

    it(`offers nothing more to who starts as a ranger or becomes a wizard (${ruleset})`, () => {
      for (const c of [choicesOf(ruleset, "ranger"), choicesOf(ruleset, "fighter", "wizard")])
        expect(
          deriveSheet(c, bothIndex).choices.filter((x) => x.id.startsWith("multiclass")),
        ).toEqual([]);
    });
  }
});
