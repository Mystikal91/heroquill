import { describe, expect, it } from "vitest";
import type { Entry } from "../data/schema";
import { bothIndex } from "../test/srd52";
import { isAbilityWay, withoutAbilityWays } from "./abilityWays";

const trait = (id: string, effects: Entry["effects"]): Entry => ({
  id,
  kind: "trait",
  effects,
  data: {},
});
const plusOne = (ability: "str" | "dex" | "con") =>
  ({ type: "abilityBonus", ability, value: 1 }) as const;

describe("the traits that only support an ability increase", () => {
  it("are, in the SRD, the two of each 2024 background and no other trait", () => {
    const found = [...bothIndex.values()].filter((e) => isAbilityWay(e, bothIndex));
    expect(found.map((e) => e.id).sort()).toEqual(
      ["acolyte", "criminal", "sage", "soldier"].flatMap((b) => [
        `srd52:trait/${b}-ability-1-1-1`,
        `srd52:trait/${b}-ability-2-1`,
      ]),
    );
  });

  it("are also the choice between the ways, as Aurora writes it", () => {
    const way = trait("imp1:trait/each", [plusOne("str"), plusOne("dex"), plusOne("con")]);
    const both = trait("imp1:trait/str-dex-con", [
      { type: "choice", id: "offer", choose: 1, grants: "trait", from: [way.id] },
    ]);
    const index = new Map([way, both].map((e) => [e.id, e]));
    expect(isAbilityWay(both, index)).toBe(true);
  });

  it("are not a trait with another bonus or with more than the increase", () => {
    const one = trait("x:trait/strong", [plusOne("str")]);
    const more = trait("x:trait/more", [
      plusOne("str"),
      plusOne("dex"),
      plusOne("con"),
      { type: "flag", id: "x" },
    ]);
    const empty = trait("x:trait/text", []);
    for (const e of [one, more, empty]) expect(isAbilityWay(e, new Map())).toBe(false);
  });

  it("stay in the menu when they are of the pack being written", () => {
    const own = trait("mine:trait/each", [plusOne("str"), plusOne("dex"), plusOne("con")]);
    const index = new Map([[own.id, own]]);
    expect(withoutAbilityWays([{ id: own.id }], index, "mine")).toHaveLength(1);
    expect(withoutAbilityWays([{ id: own.id }], index, "other")).toHaveLength(0);
  });
});
