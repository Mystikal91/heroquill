import { describe, expect, it } from "vitest";
import type { Effect, Entry } from "../data/schema";
import { bothIndex } from "../test/srd52";
import { type Character, type ClassSpells, createCharacter } from "./character";
import { deriveSheet } from "./derive";

type Ruleset = Character["ruleset"];

/** A spell of an imported book: the importer names the 2014 classes, whatever the edition of the book. */
const spell = (slug: string, level: number, data: Record<string, unknown> = {}): Entry => ({
  id: `book:spell/${slug}`,
  kind: "spell",
  effects: [],
  data: { level, school: "necromancy", classes: ["srd51:class/wizard"], ...data },
});

const index = (...entries: Entry[]) =>
  new Map([...bothIndex, ...entries.map((e) => [e.id, e] as const)]);

function wizard(edition: Ruleset, entries: Entry[], picks: Partial<ClassSpells> = {}) {
  const c = createCharacter(edition);
  const classId = `${edition}:class/wizard`;
  c.abilityBase = { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 };
  c.classes = [{ classId, level: 3 }];
  c.spells[classId] = { cantrips: [], known: [], prepared: [], ...picks };
  const sheet = deriveSheet(c, index(...entries));
  const lists = sheet.spellcasters[0]?.lists;
  return {
    warnings: sheet.warnings,
    cantrips: lists?.cantrips,
    known: lists?.known,
    prepared: lists?.prepared,
    pool: [...(lists?.cantrips?.pool ?? []), ...(lists?.known?.pool ?? [])],
  };
}

describe("the spells of a book on the list of a class, in both editions", () => {
  it("offers a spell the book lists for the 2014 class to the 2024 class too", () => {
    const entries = [spell("toll", 0), spell("ray", 2), spell("doom", 3)];
    for (const edition of ["srd51", "srd52"] as const) {
      const { pool } = wizard(edition, entries);
      expect(pool).toContain("book:spell/toll");
      expect(pool).toContain("book:spell/ray");
      // A level the wizard has no slots for yet.
      expect(pool).not.toContain("book:spell/doom");
    }
  });

  it("keeps it among the picks of a 2024 character, without a warning", () => {
    const { cantrips, warnings } = wizard("srd52", [spell("toll", 0)], {
      cantrips: ["book:spell/toll"],
    });
    expect(cantrips?.chosen).toEqual(["book:spell/toll"]);
    expect(warnings.filter((w) => w.code === "invalidSpell")).toEqual([]);
  });

  it("keeps it in the spellbook and among the prepared spells of a 2024 wizard", () => {
    const ray = spell("ray", 2);
    const { known, prepared, warnings } = wizard("srd52", [ray], {
      known: [ray.id],
      prepared: [ray.id],
    });
    expect(known?.chosen).toEqual([ray.id]);
    expect(prepared?.chosen).toEqual([ray.id]);
    expect(warnings.filter((w) => w.code === "invalidSpell")).toEqual([]);
  });

  it("offers a spell of the name of a 2024 one that the SRD does not give to the class", () => {
    // The SRD's Hex is the warlock's alone: a pack that gives it to the wizard is the only one to do so.
    const hex = spell("hex", 1);
    expect(bothIndex.get("srd52:spell/hex")?.data.classes).toEqual(["srd52:class/warlock"]);
    expect(wizard("srd52", [hex]).pool).toContain(hex.id);
  });

  it("leaves another class's spell, and a 2024 class's spell on a 2014 character, out", () => {
    const cleric = spell("toll", 0, { classes: ["srd51:class/cleric"] });
    expect(wizard("srd52", [cleric]).pool).not.toContain(cleric.id);
    const newer = spell("toll", 0, { classes: ["srd52:class/wizard"] });
    expect(wizard("srd52", [newer]).pool).toContain(newer.id);
    expect(wizard("srd51", [newer]).pool).not.toContain(newer.id);
  });

  it("offers of a spell in both editions only the character's, and keeps a pick made before", () => {
    const entries = [
      spell("toll", 0, { ruleset: "srd51" }),
      spell("toll-2", 0, { ruleset: "srd52" }),
    ];
    const books = (edition: Ruleset, picks = {}) =>
      wizard(edition, entries, picks).pool.filter((id) => id.startsWith("book:"));
    expect(books("srd51")).toEqual(["book:spell/toll"]);
    expect(books("srd52")).toEqual(["book:spell/toll-2"]);
    expect(books("srd52", { cantrips: ["book:spell/toll"] })).toContain("book:spell/toll");
  });

  it("keeps the spells of the SRD in their own edition", () => {
    for (const edition of ["srd51", "srd52"] as const) {
      const { pool } = wizard(edition, []);
      expect(pool.length).toBeGreaterThan(20);
      expect(pool.every((id) => id.startsWith(`${edition}:`))).toBe(true);
    }
  });

  it("does not offer twice a spell that the 2024 SRD has and the 2014 one lacks", () => {
    // Ray of Sickness: a book's on a 2014 character, the SRD's on a 2024 one.
    const ray = spell("ray-of-sickness", 1);
    expect(bothIndex.has("srd52:spell/ray-of-sickness")).toBe(true);
    expect(bothIndex.has("srd51:spell/ray-of-sickness")).toBe(false);
    const named = (edition: Ruleset, entry: Entry) =>
      wizard(edition, [entry]).pool.filter((id) => id.includes("ray-of-sickness"));
    expect(named("srd51", ray)).toEqual([ray.id]);
    expect(named("srd52", ray)).toEqual(["srd52:spell/ray-of-sickness"]);
    // The second version of a book has a number in its id.
    const second = spell("ray-of-sickness-2", 1, { ruleset: "srd52" });
    expect(named("srd52", second)).toEqual(["srd52:spell/ray-of-sickness"]);
    // One picked before stays.
    expect(wizard("srd52", [ray], { known: [ray.id] }).known?.chosen).toEqual([ray.id]);
    // One that a person wrote for the 2024 class itself is theirs to have.
    const own = spell("ray-of-sickness", 1, { classes: ["srd52:class/wizard"] });
    expect(named("srd52", own)).toContain(own.id);
  });

  it("offers it in an open choice from the list of a class, which names the 2014 one or the 2024 one", () => {
    const options = (edition: Ruleset, spellClass: string) => {
      const pick: Effect = {
        type: "choice",
        id: "pick",
        choose: 1,
        grants: "spell",
        from: [],
        spellLevel: 0,
        spellClass,
      };
      const trait: Entry = { id: "book:trait/lore", kind: "trait", effects: [pick], data: {} };
      const species: Entry = {
        id: "book:species/scholar",
        kind: "species",
        effects: [{ type: "trait", id: trait.id }],
        data: { speed: 30, size: "medium" },
      };
      const c = createCharacter(edition);
      c.choices.species = species.id;
      const sheet = deriveSheet(c, index(trait, species, spell("toll", 0)));
      return sheet.choices.find((x) => x.grants === "spell")?.options ?? [];
    };
    // For a 2014 character the 2024 class is not turned into the 2014 one: only the pack's spell is on its list.
    expect(options("srd51", "srd52:class/wizard")).toEqual(["book:spell/toll"]);
    const old = options("srd51", "srd51:class/wizard");
    expect(old).toContain("book:spell/toll");
    expect(old).toContain("srd51:spell/light");
    for (const classId of ["srd51:class/wizard", "srd52:class/wizard"]) {
      const found = options("srd52", classId);
      expect(found).toContain("book:spell/toll");
      expect(found).toContain("srd52:spell/light");
      expect(found.some((id) => id.startsWith("srd51:"))).toBe(false);
    }
  });
});
