import { describe, expect, it } from "vitest";
import { giversOf } from "../../app/givers";
import type { Effect, Entry } from "../../data/schema";
import { tellApart } from "./tellApart";

const entry = (id: string, kind: Entry["kind"], effects: Effect[] = []): Entry => ({
  id,
  kind,
  effects,
  data: {},
});
const offers = (...from: string[]): Effect => ({
  type: "choice",
  id: "pick",
  choose: 1,
  grants: "trait",
  from,
});

describe("what a trait belongs to", () => {
  const index = new Map(
    [
      entry("p:feat/telekinetic", "feat", [offers("p:trait/wisdom")]),
      entry("p:species/kender", "species", [{ type: "trait", id: "p:trait/taunt" }]),
      entry("p:trait/taunt", "trait", [offers("p:trait/wisdom-2")]),
      entry("p:trait/gift", "trait", [offers("p:trait/wisdom-3")]),
      entry("p:trait/loop", "trait", [offers("p:trait/loop")]),
      entry("p:species/elf", "species", [
        { type: "when", requires: "x", effects: [{ type: "trait", id: "p:trait/sight" }] },
      ]),
    ].map((e) => [e.id, e]),
  );

  it("is the entry that gives it or offers it, also through a trait or behind a requirement", () => {
    expect(giversOf(index, "p:trait/wisdom")).toEqual(["p:feat/telekinetic"]);
    expect(giversOf(index, "p:trait/wisdom-2")).toEqual(["p:species/kender"]);
    expect(giversOf(index, "p:trait/sight")).toEqual(["p:species/elf"]);
  });

  it("is the trait that holds it when nothing gives that one, and nothing for a trait alone", () => {
    expect(giversOf(index, "p:trait/wisdom-3")).toEqual(["p:trait/gift"]);
    expect(giversOf(index, "p:trait/loop")).toEqual([]);
    expect(giversOf(index, "p:trait/other")).toEqual([]);
  });
});

describe("what a feat belongs to", () => {
  it("is nothing, even when a feature gives it: anyone can take it", () => {
    const given: Effect = { type: "trait", id: "p:feat/skilled" };
    const index = new Map(
      [entry("p:feat/skilled", "feat"), entry("p:feature/lessons", "feature", [given])].map((e) => [
        e.id,
        e,
      ]),
    );
    expect(giversOf(index, "p:feat/skilled")).toEqual([]);
  });
});

describe("options with the same name", () => {
  const labels = (
    rows: [id: string, label: string, owners: string[], source: string, text: string][],
  ) =>
    tellApart(
      rows.map(([id, label]) => ({ id, label })),
      {
        owners: (id) => rows.find((r) => r[0] === id)?.[2] ?? [],
        source: (id) => rows.find((r) => r[0] === id)?.[3] ?? "",
        text: (id) => rows.find((r) => r[0] === id)?.[4] ?? "",
      },
    ).map((o) => o.label);

  it("say what they belong to, and a name that comes once stays as it is", () => {
    expect(
      labels([
        ["a", "Wisdom", ["Telekinetic"], "Book", ""],
        ["b", "Wisdom", ["Fairy"], "Book", ""],
        ["c", "Brave", ["Halfling"], "Book", ""],
        ["d", "Wisdom", ["A", "B", "C", "D"], "Book", ""],
      ]),
    ).toEqual(["Wisdom (Telekinetic)", "Wisdom (Fairy)", "Brave", "Wisdom (A, B, C…)"]);
  });

  it("add the book, the text and a number only when they are needed", () => {
    expect(
      labels([
        ["a", "Armor", ["Tortle"], "Tomb", ""],
        ["b", "Armor", ["Tortle"], "Multiverse", ""],
        ["c", "Armor", ["Loxodon"], "Ravnica", ""],
        ["d", "Wisdom", [], "Book", "For the cantrip."],
        ["e", "Wisdom", [], "Book", "For the rune."],
        ["f", "Claws", [], "Book", ""],
        ["g", "Claws", [], "Book", ""],
        ["h", "Fireball", [], "2014 · SRD", "Same words."],
        ["i", "Fireball", [], "2024 · SRD", "Same words."],
      ]),
    ).toEqual([
      "Armor (Tortle — Tomb)",
      "Armor (Tortle — Multiverse)",
      "Armor (Loxodon)",
      "Wisdom (For the cantrip.)",
      "Wisdom (For the rune.)",
      "Claws (Book — 1)",
      "Claws (Book — 2)",
      "Fireball (2014 · SRD)",
      "Fireball (2024 · SRD)",
    ]);
  });
});
