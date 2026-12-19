import { describe, expect, it } from "vitest";
import type { Effect, Entry } from "../data/schema";
import { bothIndex } from "../test/srd52";
import { type Character, createCharacter } from "./character";
import { deriveSheet } from "./derive";

type Ruleset = Character["ruleset"];

const row = (level: number) => ({
  level,
  features: [],
  cantripsKnown: 2,
  spellsKnown: 3,
  spellSlots: [2, 0, 0, 0, 0, 0, 0, 0, 0],
});

/** A third caster of a 2014 book (the Eldritch Knight): its list is the 2014 wizard's. */
const KNIGHT: Entry = {
  id: "book:subclass/knight",
  kind: "subclass",
  parent: "srd51:class/fighter",
  effects: [],
  data: {
    levels: [...[3, 4, 5].map(row), { ...row(13), spellSlots: [4, 3, 2, 0, 0, 0, 0, 0, 0] }],
    spells: [],
    spellcasting: {
      ability: "int",
      list: "srd51:class/wizard",
      kind: "third",
      startsAtLevel: 3,
      schools: ["abjuration", "evocation"],
    },
  },
};

const spell = (slug: string, level: number, data: Record<string, unknown> = {}): Entry => ({
  id: `book:spell/${slug}`,
  kind: "spell",
  effects: [],
  data: { level, school: "evocation", classes: ["srd51:class/wizard"], ...data },
});

const withEntries = (entries: Entry[]) =>
  new Map([...bothIndex, ...entries.map((e) => [e.id, e] as const)]);

function knight(
  edition: Ruleset,
  picks: { cantrips?: string[]; known?: string[] } = {},
  more: Entry[] = [],
  level = 3,
) {
  const c = createCharacter(edition);
  const classId = `${edition}:class/fighter`;
  c.abilityBase = { str: 14, dex: 10, con: 10, int: 14, wis: 10, cha: 10 };
  c.classes = [{ classId, level, subclassId: KNIGHT.id }];
  c.spells[classId] = { cantrips: [], known: [], prepared: [], ...picks };
  const sheet = deriveSheet(c, withEntries([KNIGHT, ...more]));
  const lists = sheet.spellcasters[0]?.lists;
  if (!lists?.known || !lists.cantrips) throw new Error("no lists");
  return { known: lists.known, cantrips: lists.cantrips, warnings: sheet.warnings };
}

describe("a 2014 subclass of a book that picks from the list of another class", () => {
  it("reads the list of the character's edition", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      const { known, cantrips } = knight(edition);
      expect(known.pool).toContain(`${edition}:spell/shield`);
      expect(cantrips.pool).toContain(`${edition}:spell/light`);
      expect([...known.pool, ...cantrips.pool].every((id) => id.startsWith(`${edition}:`))).toBe(
        true,
      );
    }
    // New in the 2024 SRD.
    expect(knight("srd52").known.pool).toContain("srd52:spell/ray-of-sickness");
  });

  it("still has the spells of a book, one of each name", () => {
    const { known } = knight("srd52", {}, [spell("bolt", 1), spell("ray-of-sickness", 1)]);
    expect(known.pool).toContain("book:spell/bolt");
    expect(known.pool).not.toContain("book:spell/ray-of-sickness");
  });

  it("turns the 2014 spells picked before into the 2024 ones, within the number and the schools", () => {
    const { known, cantrips, warnings } = knight("srd52", {
      cantrips: ["srd51:spell/light"],
      known: ["srd51:spell/shield", "srd52:spell/shield", "srd51:spell/magic-missile"],
    });
    expect(cantrips.chosen).toEqual(["srd52:spell/light"]);
    expect(known.chosen).toEqual(["srd52:spell/shield", "srd52:spell/magic-missile"]);
    expect(warnings.filter((w) => /spell/i.test(w.code))).toEqual([]);
    // Sending is of evocation in 2014 and of divination in 2024: picked before, it takes no free pick.
    const free = ["srd51:spell/sending", "srd51:spell/charm-person", "srd51:spell/sleep"];
    expect(knight("srd52", { known: free }, [], 13).known.chosen).toHaveLength(3);
    const two = knight("srd52", { known: free.slice(0, 2) }, [], 13).known;
    expect(two.freeLeft).toBe((two.restriction?.free ?? 0) - 1);
    const now = free.map((id) => id.replace("srd51", "srd52"));
    expect(knight("srd52", { known: now }, [], 13).known.chosen).toHaveLength(2);
    // A 2014 character keeps the 2014 ones.
    expect(knight("srd51", { known: ["srd51:spell/shield"] }).known.chosen).toEqual([
      "srd51:spell/shield",
    ]);
  });
});

describe("the whole list of another class, added by a 2014 book", () => {
  const sorcerer = (
    edition: Ruleset,
    known: string[],
    more: Entry[] = [],
    level = 5,
    from = "druid",
  ) => {
    const feature: Entry = {
      id: "book:feature/divine-magic",
      kind: "feature",
      effects: [
        {
          type: "spellList",
          spells: [],
          classes: ["srd51:class/sorcerer"],
          fromClasses: [`srd51:class/${from}`],
        },
      ],
      data: { class: "srd51:class/sorcerer" },
    };
    const sub: Entry = {
      id: "book:subclass/soul",
      kind: "subclass",
      parent: "srd51:class/sorcerer",
      effects: [],
      data: { levels: [{ level: 1, features: [feature.id] }], spells: [] },
    };
    const c = createCharacter(edition);
    const classId = `${edition}:class/sorcerer`;
    c.abilityBase = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 14 };
    c.classes = [{ classId, level, subclassId: sub.id }];
    c.spells[classId] = { cantrips: [], known, prepared: known };
    const lists = deriveSheet(c, withEntries([feature, sub, ...more])).spellcasters[0]?.lists;
    return lists?.known ?? lists?.prepared;
  };
  const listed = (edition: Ruleset, cls: string) =>
    [...bothIndex.values()]
      .filter(
        (e) =>
          e.kind === "spell" &&
          (e.data.classes as string[]).includes(`${edition}:class/${cls}`) &&
          Number(e.data.level) >= 1 &&
          Number(e.data.level) <= 3,
      )
      .map((e) => e.id);

  it("is the list of that class in the character's edition", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      const pool = sorcerer(edition, [])?.pool ?? [];
      expect(new Set(pool)).toEqual(
        new Set([...listed(edition, "sorcerer"), ...listed(edition, "druid")]),
      );
    }
  });

  it("has the spell a pack wrote for the 2024 class", () => {
    const own = spell("moss", 1, { classes: ["srd52:class/druid"] });
    expect(sorcerer("srd52", [], [own])?.pool).toContain(own.id);
  });

  it("keeps a pick that the 2024 list no longer has", () => {
    // Feeblemind has no 2024 spell of its name.
    const old = "srd51:spell/feeblemind";
    expect(sorcerer("srd52", [], [], 15)?.pool).not.toContain(old);
    expect(sorcerer("srd52", [old], [], 15)?.chosen).toEqual([old]);
    // Conjure Fey left the warlock's list in 2024: not offered, and kept as the 2024 spell when picked.
    const fey = "srd52:spell/conjure-fey";
    expect(sorcerer("srd52", [], [], 15, "warlock")?.pool).not.toContain(fey);
    expect(sorcerer("srd52", ["srd51:spell/conjure-fey"], [], 15, "warlock")?.chosen).toEqual([
      fey,
    ]);
  });
});

describe("an open choice of spells from any class's list", () => {
  const options = (edition: Ruleset, entries: Entry[], picks: string[] = []) => {
    const pick: Effect = {
      type: "choice",
      id: "pick",
      choose: 3,
      grants: "spell",
      from: [],
      spellLevel: 0,
    };
    const species: Entry = {
      id: "book:species/scholar",
      kind: "species",
      effects: [pick],
      data: { speed: 30, size: "medium" },
    };
    const c = createCharacter(edition);
    c.choices.species = species.id;
    c.selections["book:species/scholar/pick"] = picks;
    return (
      deriveSheet(c, withEntries([species, ...entries])).choices.find((x) => x.grants === "spell")
        ?.options ?? []
    );
  };

  it("offers once a spell that the 2024 SRD and a book both have", () => {
    const wisp = spell("starry-wisp", 0);
    const found = options("srd52", [wisp, spell("toll", 0)]);
    expect(found).toContain("srd52:spell/starry-wisp");
    expect(found).toContain("book:spell/toll");
    expect(found).not.toContain(wisp.id);
    // The book's is the only one for a 2014 character, and one picked before stays.
    expect(options("srd51", [wisp])).toContain(wisp.id);
    expect(options("srd52", [wisp], [wisp.id])).toContain(wisp.id);
    // One written for a 2024 class is the person's own.
    const own = spell("starry-wisp", 0, { classes: ["srd52:class/wizard"] });
    expect(options("srd52", [own])).toContain(own.id);
  });
});
