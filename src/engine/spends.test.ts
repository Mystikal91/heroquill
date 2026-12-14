import { describe, expect, it } from "vitest";
import { srd51Index as index } from "../test/srd51";
import { createCharacter, createPlayState } from "./character";
import { deriveSheet } from "./derive";
import { canSpend, spendPool } from "./spends";

function hero(classes: { id: string; level: number; subclass?: string }[]) {
  const c = createCharacter("srd51");
  c.classes = classes.map((x) => ({
    classId: `srd51:class/${x.id}`,
    level: x.level,
    ...(x.subclass && { subclassId: `srd51:subclass/${x.subclass}` }),
  }));
  c.abilityBase = { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 16 };
  return deriveSheet(c, index);
}

describe("the features that spend a pool of the class", () => {
  it("takes one ki point for a Flurry of Blows, and four for Empty Body", () => {
    const sheet = hero([{ id: "monk", level: 18 }]);
    const flurry = sheet.spends["srd51:feature/flurry-of-blows"];
    expect(flurry).toMatchObject({ pool: "ki", cost: 1, resource: "ki:monk" });
    expect(sheet.spends["srd51:feature/empty-body"]?.cost).toBe(4);
  });

  it("spends from the pool and stops when it does not hold enough", () => {
    const sheet = hero([{ id: "monk", level: 2 }]);
    const flurry = sheet.spends["srd51:feature/flurry-of-blows"];
    expect(flurry).toBeDefined();
    if (!flurry) return;
    let play = createPlayState();
    expect(canSpend(play, flurry, sheet.resources)).toBe(true);
    play = spendPool(play, flurry, sheet.resources);
    play = spendPool(play, flurry, sheet.resources);
    expect(play.resourcesUsed?.["ki:monk"]).toBe(2);
    // A monk of level 2 has two points: the third use changes nothing.
    expect(canSpend(play, flurry, sheet.resources)).toBe(false);
    expect(spendPool(play, flurry, sheet.resources)).toEqual(play);
  });

  it("counts the feature's own uses first, or as well as the pool", () => {
    // A cleric 6 has two Channel Divinity uses; Destroy Undead, given one use of its own here, spends them too.
    const ownId = "srd51:feature/destroy-undead-cr-1-2-or-below";
    const entry = index.get(ownId);
    if (!entry) throw new Error(ownId);
    const withOwn = (own: "first" | "too") =>
      new Map(index).set(ownId, {
        ...entry,
        effects: [
          ...entry.effects.filter((e) => e.type !== "spends"),
          { type: "uses", term: 1, recharge: "long" },
          { type: "spends", pool: "channelDivinity", own },
        ],
      });
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/cleric", level: 6 }];
    const res = (sheet: ReturnType<typeof deriveSheet>) => sheet.resources;
    // `too`: each use takes its own use and a Channel Divinity; with its own spent, nothing more.
    const too = deriveSheet(c, withOwn("too"));
    const tooSpend = too.spends[ownId];
    if (!tooSpend?.own) throw new Error("no own counter");
    let play = spendPool(createPlayState(), tooSpend, res(too));
    expect(play.resourcesUsed?.[tooSpend.resource]).toBe(1);
    expect(play.resourcesUsed?.[tooSpend.own.resource]).toBe(1);
    expect(canSpend(play, tooSpend, res(too))).toBe(false);
    // `first`: the first use is its own, then the Channel Divinity ones, then nothing.
    const first = deriveSheet(c, withOwn("first"));
    const firstSpend = first.spends[ownId];
    if (!firstSpend?.own) throw new Error("no own counter");
    play = spendPool(createPlayState(), firstSpend, res(first));
    expect(play.resourcesUsed?.[firstSpend.own.resource]).toBe(1);
    expect(play.resourcesUsed?.[firstSpend.resource] ?? 0).toBe(0);
    play = spendPool(play, firstSpend, res(first));
    play = spendPool(play, firstSpend, res(first));
    expect(play.resourcesUsed?.[firstSpend.resource]).toBe(2);
    expect(canSpend(play, firstSpend, res(first))).toBe(false);
  });

  it("sizes the die of a check boost by a value of the feature it spends", () => {
    // A pool feature whose die grows (d6, then d8 at the 5th level), and a boost that rolls it.
    const poolId = "srd51:feature/fighter-fighting-style";
    const boostId = "srd51:feature/second-wind";
    const pool = index.get(poolId);
    const boost = index.get(boostId);
    if (!pool || !boost) throw new Error(poolId);
    const withBoost = new Map(index)
      .set(poolId, {
        ...pool,
        effects: [
          ...pool.effects,
          { type: "uses", term: 4, recharge: "long" },
          { type: "featureValue", name: "die size", term: 6, bonus: "base" },
          { type: "featureValue", name: "die size", term: 8, minLevel: 5, bonus: "base" },
        ],
      })
      .set(boostId, {
        ...boost,
        effects: [
          ...boost.effects,
          { type: "checkBoost", dice: "1d6", spends: poolId, size: "die size" },
        ],
      });
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/fighter", level: 4 }];
    expect(deriveSheet(c, withBoost).checkBoosts).toEqual([
      { feature: boostId, dice: "1d6", spends: poolId },
    ]);
    c.classes = [{ classId: "srd51:class/fighter", level: 5 }];
    expect(deriveSheet(c, withBoost).checkBoosts[0]?.dice).toBe("1d8");
  });

  it("gives each class its own Channel Divinity", () => {
    const sheet = hero([
      { id: "cleric", level: 3 },
      { id: "paladin", level: 3, subclass: "devotion" },
    ]);
    expect(sheet.spends["srd51:feature/channel-divinity-turn-undead"]?.resource).toBe(
      "channelDivinity:cleric",
    );
    expect(sheet.spends["srd51:feature/channel-divinity-sacred-weapon"]?.resource).toBe(
      "channelDivinity:paladin",
    );
  });

  it("has nothing to spend for a pool the character does not have", () => {
    // A rogue has no ki: the monk's features are not hers anyway, and nothing is made up.
    expect(hero([{ id: "rogue", level: 5 }]).spends).toEqual({});
  });

  it("writes the action a feature takes in the data", () => {
    const entry = (id: string) => index.get(id)?.data.activation;
    expect(entry("srd51:feature/flurry-of-blows")).toBe("bonus");
    expect(entry("srd51:feature/cunning-action")).toBe("bonus");
    expect(entry("srd51:feature/uncanny-dodge")).toBe("reaction");
    expect(entry("srd51:feature/empty-body")).toBe("action");
    expect(entry("srd51:trait/breath-weapon")).toBe("action");
    // Action Surge is taken on the turn, with no action of its own.
    expect(entry("srd51:feature/action-surge-1-use")).toBeUndefined();
  });
});
