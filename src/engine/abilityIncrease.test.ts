import { describe, expect, it } from "vitest";
import type { Ability, Effect, Entry } from "../data/schema";
import { bothIndex } from "../test/srd52";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";

/** The ability increase of a 2024 background (Player's Handbook 2024): +2 and +1, or +1 to all three. */
const ID = "hb:background/scholar";
const KEY = `${ID}/increase-way`;

function sheetWith(
  abilities: Ability[],
  selections: Record<string, string[]>,
  effects: Effect[] = [{ type: "abilityIncrease", abilities }],
  ruleset: "srd51" | "srd52" = "srd52",
) {
  const background: Entry = { id: ID, kind: "background", effects, data: {} };
  const c = createCharacter(ruleset);
  c.choices.background = ID;
  c.abilityBase = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  c.selections = selections;
  return deriveSheet(c, new Map([...bothIndex, [ID, background]]));
}
const scores = (sheet: ReturnType<typeof sheetWith>) =>
  Object.values(sheet.abilities).map((a) => a.score);
const keys = (sheet: ReturnType<typeof sheetWith>) =>
  sheet.choices.filter((x) => x.source === ID).map((x) => x.key);

describe("abilityIncrease", () => {
  it("asks first for the way, and gives nothing until it is chosen", () => {
    const sheet = sheetWith(["int", "wis", "cha"], {});
    const way = sheet.choices.find((x) => x.key === KEY);
    expect(way).toMatchObject({
      grants: "increaseWay",
      options: ["2-1", "1-1-1"],
      among: ["int", "wis", "cha"],
      remaining: 1,
    });
    expect(keys(sheet)).toEqual([KEY]);
    expect(scores(sheet)).toEqual([10, 10, 10, 10, 10, 10]);
  });

  it("gives +2 to one and +1 to another, never to the same", () => {
    const picks = { [KEY]: ["2-1"], [`${KEY}-plus-2`]: ["int"], [`${KEY}-plus-1`]: ["wis"] };
    const sheet = sheetWith(["int", "wis", "cha"], picks);
    expect(scores(sheet)).toEqual([10, 10, 10, 12, 11, 10]);
    expect(sheet.choices.find((x) => x.key === `${KEY}-plus-1`)?.options).toEqual(["wis", "cha"]);
    const same = sheetWith(["int", "wis", "cha"], { ...picks, [`${KEY}-plus-1`]: ["int"] });
    expect(scores(same)).toEqual([10, 10, 10, 12, 10, 10]);
  });

  it("gives +1 to all three with nothing more to pick, and drops the picks of the other way", () => {
    const sheet = sheetWith(["int", "wis", "cha"], {
      [KEY]: ["1-1-1"],
      [`${KEY}-plus-2`]: ["int"],
    });
    expect(scores(sheet)).toEqual([10, 10, 10, 11, 11, 11]);
    expect(keys(sheet)).toEqual([KEY]);
  });

  it("lets pick the three when there are more", () => {
    const all: Ability[] = ["str", "dex", "con", "int", "wis", "cha"];
    const sheet = sheetWith(all, {
      [KEY]: ["1-1-1"],
      [`${KEY}-plus-1-each`]: ["str", "con", "cha"],
    });
    expect(scores(sheet)).toEqual([11, 10, 11, 10, 10, 11]);
  });

  it("gives nothing with fewer than three abilities, one of them twice included", () => {
    expect(keys(sheetWith(["int", "wis", "int"], { [KEY]: ["1-1-1"] }))).toEqual([]);
  });

  it("gives nothing to a 2014 character, whose increases come from the species", () => {
    const picks = { [KEY]: ["1-1-1"] };
    const effects: Effect[] = [{ type: "abilityIncrease", abilities: ["int", "wis", "cha"] }];
    const sheet = sheetWith([], picks, effects, "srd51");
    expect(keys(sheet)).toEqual([]);
    expect(scores(sheet)).toEqual([10, 10, 10, 10, 10, 10]);
    expect(sheet.warnings.filter((w) => w.code === "invalidChoice")).toEqual([]);
  });

  it("warns about a way it does not know", () => {
    const sheet = sheetWith(["int", "wis", "cha"], { [KEY]: ["3"] });
    expect(sheet.warnings.some((w) => w.code === "invalidChoice")).toBe(true);
    expect(sheet.choices.find((x) => x.key === KEY)?.remaining).toBe(1);
  });

  it("keeps the picks of two increases of one entry apart", () => {
    const abilities: Ability[] = ["str", "dex", "con"];
    const two: Effect[] = [
      { type: "abilityIncrease", abilities },
      { type: "abilityIncrease", abilities: ["int", "wis", "cha"] },
    ];
    const sheet = sheetWith([], { [KEY]: ["1-1-1"], [`${KEY}-2`]: ["1-1-1"] }, two);
    expect(scores(sheet)).toEqual([11, 11, 11, 11, 11, 11]);
  });

  it("lets two increases raise the same ability, whichever way each is taken", () => {
    const one: Effect = { type: "abilityIncrease", abilities: ["int", "wis", "cha"] };
    const split = (key: string) => ({
      [key]: ["2-1"],
      [`${key}-plus-2`]: ["int"],
      [`${key}-plus-1`]: ["wis"],
    });
    const sheet = sheetWith([], { ...split(KEY), ...split(`${KEY}-2`) }, [one, one]);
    expect(scores(sheet)).toEqual([10, 10, 10, 14, 12, 10]);
    expect(sheet.choices.filter((x) => x.source === ID).every((x) => x.remaining === 0)).toBe(true);
  });

  it("does not move the picks when an increase before it comes to apply, or has too few abilities", () => {
    const second: Effect = { type: "abilityIncrease", abilities: ["int", "wis", "cha"] };
    const picks = { [`${KEY}-2`]: ["1-1-1"] };
    const gated = (on: boolean): Effect[] => [
      ...(on ? [{ type: "flag", id: "gate" } as const] : []),
      {
        type: "when",
        requires: "gate",
        effects: [{ type: "abilityIncrease", abilities: ["str", "dex", "con"] }],
      },
      second,
    ];
    expect(scores(sheetWith([], picks, gated(false)))).toEqual([10, 10, 10, 11, 11, 11]);
    const on = sheetWith([], picks, gated(true));
    expect(scores(on)).toEqual([10, 10, 10, 11, 11, 11]);
    expect(on.choices.find((x) => x.key === KEY)?.remaining).toBe(1);
    const short = sheetWith([], picks, [{ type: "abilityIncrease", abilities: ["str"] }, second]);
    expect(scores(short)).toEqual([10, 10, 10, 11, 11, 11]);
  });

  it("does not share its picks with the choice a copy of a 2024 SRD background has", () => {
    const copied = bothIndex.get("srd52:background/acolyte")?.effects ?? [];
    const old = `${ID}/ability-increase`;
    const sheet = sheetWith([], { [old]: ["srd52:trait/acolyte-ability-2-1"] }, [
      ...copied,
      { type: "abilityIncrease", abilities: ["int", "wis", "cha"] },
    ]);
    const all = sheet.choices.map((x) => x.key);
    expect(new Set(all).size).toBe(all.length);
    expect(sheet.warnings.filter((w) => w.code === "invalidChoice")).toEqual([]);
    expect(sheet.choices.find((x) => x.key === KEY)?.remaining).toBe(1);
  });
});
