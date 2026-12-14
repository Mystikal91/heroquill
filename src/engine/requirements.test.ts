import { describe, expect, it } from "vitest";
import { type Effect, type Entry, parsePack } from "../data/schema";
import { srd51Index } from "../test/srd51";
import { createCharacter } from "./character";
import { collectEffects } from "./choices";
import { deriveSheet } from "./derive";
import { evaluateRequirements, heldBy, plainEffects } from "./requirements";

const holding = (...words: string[]) => {
  const held = new Set(words);
  return (requirements: string) => evaluateRequirements(requirements, (w) => held.has(w));
};

describe("a requirement", () => {
  it("reads and, or, not and groups", () => {
    expect(holding("B")("!(A||B)")).toBe(false);
    expect(holding("C")("!(A||B)")).toBe(true);
    expect(holding("A")("A,!B")).toBe(true);
    expect(holding("A", "B")("A,!B")).toBe(false);
    expect(holding("B", "C")("(A||B),C")).toBe(true);
    expect(holding("B")("A||B,C")).toBe(false);
    expect(holding()("")).toBe(true);
  });

  it("reads && as a comma", () => {
    expect(holding("A", "C")("A&&C")).toBe(true);
    expect(holding("A")("A && C")).toBe(false);
    expect(holding("B", "C")("(A||B)&&!D,C")).toBe(true);
    expect(holding("A")("A||B&&C")).toBe(true);
  });

  it("takes a condition on the sheet as one word, which nothing holds yet", () => {
    expect(holding()("[str:13]")).toBe(false);
    expect(holding()("![str:13]")).toBe(true);
    expect(holding("ID_X")("ID_X,![innate speed:fly:1]")).toBe(true);
  });

  it("shows an entry as it stands before any choice", () => {
    const effects: Effect[] = [
      { type: "abilityBonus", ability: "str", value: 1 },
      {
        type: "when",
        requires: "!FLAG",
        effects: [{ type: "abilityBonus", ability: "cha", value: 2 }],
      },
      {
        type: "when",
        requires: "FLAG",
        effects: [{ type: "abilityBonus", ability: "dex", value: 1 }],
      },
    ];
    expect(plainEffects(effects)).toEqual([
      { type: "abilityBonus", ability: "str", value: 1 },
      { type: "abilityBonus", ability: "cha", value: 2 },
    ]);
    expect(plainEffects(effects, new Set(["FLAG"]))).toEqual([
      { type: "abilityBonus", ability: "str", value: 1 },
      { type: "abilityBonus", ability: "dex", value: 1 },
    ]);
  });
});

const entry = (id: string, kind: Entry["kind"], effects: Effect[], parent?: string): Entry => ({
  id,
  kind,
  effects,
  data: {},
  ...(parent && { parent }),
});

const race = entry("test:species/fiend", "species", [
  { type: "abilityBonus", ability: "int", value: 1 },
  {
    type: "when",
    requires: "!LINE",
    effects: [{ type: "abilityBonus", ability: "cha", value: 2 }],
  },
]);
const line = entry(
  "test:subspecies/line",
  "subspecies",
  [
    { type: "flag", id: "LINE" },
    { type: "abilityBonus", ability: "cha", value: 1 },
  ],
  race.id,
);
// A trait that sets the flag, and a sub-race that grants the trait: the flag arrives one step
// later than the entry that is chosen.
const marked = entry("test:trait/marked", "trait", [{ type: "flag", id: "LINE" }]);
const viaTrait = entry(
  "test:subspecies/via-trait",
  "subspecies",
  [{ type: "trait", id: marked.id }],
  race.id,
);
// A rule that asks for an entry by its id, such as a class.
const forFighters = entry("test:trait/fighters", "trait", [
  {
    type: "when",
    requires: "srd51:class/fighter",
    effects: [{ type: "abilityBonus", ability: "str", value: 1 }],
  },
]);

const index = new Map<string, Entry>([
  ...srd51Index,
  ...[race, line, marked, viaTrait, forFighters].map((e): [string, Entry] => [e.id, e]),
]);

const bonuses = (...entries: Entry[]) =>
  collectEffects(entries, { index, selections: {}, warnings: [] })
    .effects.flatMap((e) => (e.type === "abilityBonus" ? [e.ability + e.value] : []))
    .sort();

describe("effects behind a requirement", () => {
  it("count while it holds and give way to the flag a sub-race sets", () => {
    expect(bonuses(race)).toEqual(["cha2", "int1"]);
    expect(bonuses(race, line)).toEqual(["cha1", "int1"]);
  });

  it("see a flag set by a trait that is granted", () => {
    expect(bonuses(race, viaTrait)).toEqual(["int1"]);
  });

  it("follow a chain of requirements to its end", () => {
    const links = Array.from(
      { length: 8 },
      (_, n): Effect => ({
        type: "when",
        requires: `LINK_${n}`,
        effects: [{ type: "flag", id: `LINK_${n + 1}` }],
      }),
    );
    const chain = entry("test:trait/chain", "trait", [
      ...links,
      { type: "flag", id: "LINK_0" },
      {
        type: "when",
        requires: "LINK_8",
        effects: [{ type: "abilityBonus", ability: "wis", value: 1 }],
      },
    ]);
    expect(bonuses(chain)).toEqual(["wis1"]);
  });

  it("see the class of the character", () => {
    const none = collectEffects([forFighters], { index, selections: {}, warnings: [] });
    expect(none.effects).toEqual([]);
    const fighter = collectEffects([forFighters], { index, selections: {}, warnings: [] }, [
      "srd51:class/fighter",
    ]);
    expect(fighter.effects).toEqual([{ type: "abilityBonus", ability: "str", value: 1 }]);
  });

  it("do not repeat a warning because the walk was made twice", () => {
    const warnings: never[] = [];
    const lost = entry("test:trait/lost", "trait", [{ type: "trait", id: "test:trait/missing" }]);
    collectEffects([race, line, lost], { index, selections: {}, warnings });
    expect(warnings).toHaveLength(1);
  });

  it("reach the sheet", () => {
    const c = createCharacter("srd51");
    c.choices.species = race.id;
    c.classes = [{ classId: "srd51:class/fighter", level: 1 }];
    expect(deriveSheet(c, index).abilities.cha.bonus).toBe(2);
    c.choices.subspecies = line.id;
    const sheet = deriveSheet(c, index);
    expect(sheet.abilities.cha.bonus).toBe(1);
    expect(sheet.abilities.int.bonus).toBe(1);
  });

  it("follow an optional rule the character has switched on", () => {
    const option = entry("test:option/custom", "option", []);
    const tuned = entry("test:species/tuned", "species", [
      {
        type: "when",
        requires: "!test:option/custom",
        effects: [{ type: "abilityBonus", ability: "str", value: 2 }],
      },
      {
        type: "when",
        requires: "test:option/custom",
        effects: [
          {
            type: "choice",
            id: "any",
            choose: 1,
            grants: "abilityBonus",
            from: ["str", "dex"],
            value: 2,
          },
        ],
      },
    ]);
    const withOption = new Map(index).set(option.id, option).set(tuned.id, tuned);
    const c = createCharacter("srd51");
    c.choices.species = tuned.id;
    c.classes = [{ classId: "srd51:class/fighter", level: 1 }];
    const off = deriveSheet(c, withOption);
    expect(off.abilities.str.bonus).toBe(2);
    expect(off.choices.filter((p) => p.id === "any")).toEqual([]);
    c.options = [option.id, "test:option/gone"]; // an option of a pack that is gone is ignored
    c.selections[`${tuned.id}/any`] = ["dex"];
    const on = deriveSheet(c, withOption);
    expect(on.abilities.str.bonus).toBe(0);
    expect(on.abilities.dex.bonus).toBe(2);
    expect(on.warnings).toEqual([]);
  });

  it("works out natural armor with or without Dexterity", () => {
    const species = (id: string, base: number, noDex: boolean) =>
      entry(`test:species/${id}`, "species", [
        { type: "unarmoredDefense", base, add: [], shield: true, ...(noDex && { noDex: true }) },
      ]);
    const scales = species("scales", 13, false);
    const shell = species("shell", 17, true);
    const known = new Map(index).set(scales.id, scales).set(shell.id, shell);
    const armorClass = (who: Entry, dex: number) => {
      const c = createCharacter("srd51");
      c.choices.species = who.id;
      c.classes = [{ classId: "srd51:class/fighter", level: 1 }];
      c.abilityBase = { ...c.abilityBase, dex };
      return deriveSheet(c, known).armorClass;
    };
    // 13 and Dexterity (+2); a shell of 17 whatever the Dexterity is; neither if the plain 10 and Dexterity is better.
    expect(armorClass(scales, 14).value).toBe(15);
    expect(armorClass(shell, 14).value).toBe(17);
    expect(armorClass(shell, 20).value).toBe(17);
    expect(armorClass(scales, 20).value).toBe(18);
    expect(armorClass(shell, 20).parts.some((p) => p.source === "dex")).toBe(false);
  });

  it("lets +2 and +1 of one entry go to different abilities", () => {
    const origin = entry("test:species/free", "species", [
      {
        type: "choice",
        id: "two",
        choose: 1,
        grants: "abilityBonus",
        from: ["str", "dex", "con"],
        value: 2,
      },
      {
        type: "choice",
        id: "one",
        choose: 1,
        grants: "abilityBonus",
        from: ["str", "dex", "con"],
        value: 1,
      },
    ]);
    const known = new Map(index).set(origin.id, origin);
    const run = (selections: Record<string, string[]>) => {
      const warnings: never[] = [];
      const found = collectEffects([origin], { index: known, selections, warnings });
      return { found, warnings };
    };

    const same = run({ "test:species/free/two": ["str"], "test:species/free/one": ["str"] });
    const [two, one] = same.found.choices;
    expect(two?.selected).toEqual(["str"]);
    // The +1 cannot take Strength: it is not offered, and the pick is left open without a warning.
    expect(one?.options).toEqual(["dex", "con"]);
    expect(one?.selected).toEqual([]);
    expect(one?.remaining).toBe(1);
    expect(same.warnings).toEqual([]);

    const apart = run({ "test:species/free/two": ["str"], "test:species/free/one": ["dex"] });
    expect(apart.found.choices.map((p) => p.selected)).toEqual([["str"], ["dex"]]);
  });

  it("find a choice made before an option was numbered anew", () => {
    const pick = (id: string): Entry => entry(id, "trait", []);
    const feat = entry("test:feat/touched", "feat", [
      {
        type: "choice",
        id: "offer",
        choose: 1,
        grants: "trait",
        from: ["test:trait/charisma-11", "test:trait/wisdom-10"],
      },
    ]);
    const known = new Map(index).set(feat.id, feat);
    for (const e of [pick("test:trait/charisma-11"), pick("test:trait/wisdom-10")])
      known.set(e.id, e);
    const stale = {
      "test:feat/touched/offer": ["test:trait/charisma-2", "test:trait/charisma-16"],
    };
    const warnings: never[] = [];
    const found = collectEffects([feat], { index: known, selections: stale, warnings });
    expect(found.choices[0]?.selected).toEqual(["test:trait/charisma-11"]);
    expect(warnings).toEqual([]);
  });

  it("find a choice made on the same content imported as another pack", () => {
    const pick = (id: string): Entry => entry(id, "trait", []);
    const lineage = entry("test:species/lineage", "species", [
      {
        type: "choice",
        id: "offer",
        choose: 1,
        grants: "trait",
        from: ["test:trait/medium", "test:trait/small"],
      },
    ]);
    const known = new Map(index).set(lineage.id, lineage);
    for (const e of [pick("test:trait/medium"), pick("test:trait/small")]) known.set(e.id, e);
    const stale = { "test:species/lineage/offer": ["old:trait/medium", "test:trait/medium"] };
    const warnings: never[] = [];
    const found = collectEffects([lineage], { index: known, selections: stale, warnings });
    expect(found.choices[0]?.selected).toEqual(["test:trait/medium"]);
    expect(warnings).toEqual([]);
  });

  it("are told apart by the entry that sets them", () => {
    expect([...heldBy(line.id, line.effects)].sort()).toEqual(["LINE", line.id].sort());
  });

  it("pass the pack schema, nested", () => {
    const pack = parsePack({
      manifest: { id: "test", ruleset: "custom", version: "1", license: "x", attribution: "x" },
      entries: [race, line],
    });
    expect(pack.entries[0]?.effects[1]).toMatchObject({ type: "when", requires: "!LINE" });
    expect(() =>
      parsePack({
        manifest: { id: "test", ruleset: "custom", version: "1", license: "x", attribution: "x" },
        entries: [
          entry("test:trait/bad", "trait", [
            { type: "when", requires: "X", effects: [{ type: "nope" } as never] },
          ]),
        ],
      }),
    ).toThrow();
  });
});
