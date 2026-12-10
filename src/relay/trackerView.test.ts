import { describe, expect, it } from "vitest";
import { type Combatant, createEncounter, startCombat } from "../engine/encounter";
import { bandOf, fitView, matchSeats, trackerViewOf } from "./trackerView";

const c = (over: Partial<Combatant>): Combatant => ({
  id: "x",
  kind: "monster",
  name: "Goblin",
  hp: 7,
  maxHp: 7,
  tempHp: 0,
  ac: 15,
  initiativeBonus: 0,
  conditions: [],
  rounds: {},
  effects: [],
  notes: "secret notes",
  ...over,
});

describe("bandOf", () => {
  it("tells how hurt a creature looks", () => {
    expect(bandOf({ hp: 7, maxHp: 7 })).toBe("unhurt");
    expect(bandOf({ hp: 5, maxHp: 7 })).toBe("hurt");
    expect(bandOf({ hp: 3, maxHp: 7 })).toBe("bloodied");
    expect(bandOf({ hp: 0, maxHp: 7 })).toBe("down");
  });
});

describe("matchSeats", () => {
  it("pairs a character with the seat of the same name, once", () => {
    const list = [
      c({ id: "a", kind: "character", name: "Aria" }),
      c({ id: "b", kind: "character", name: " aria " }),
      c({ id: "m", name: "Aria" }),
    ];
    const found = matchSeats(list, [{ seat: "p1", name: "ARIA" }]);
    expect([...found]).toEqual([["a", "p1"]]);
  });
});

describe("matchSeats with an old seat", () => {
  it("prefers the player who is here to an old seat of the same name", () => {
    const list = [c({ id: "a", kind: "character", name: "Thalia" })];
    const found = matchSeats(list, [
      { seat: "p1", name: "Thalia", online: false },
      { seat: "p2", name: "Thalia", online: true },
    ]);
    expect([...found]).toEqual([["a", "p2"]]);
  });
});

describe("trackerViewOf", () => {
  it("shows nothing before the fight starts", () => {
    const e = { ...createEncounter("f"), combatants: [c({ id: "g", initiative: 10 })] };
    expect(trackerViewOf(e, [])).toEqual({ round: 0, order: [] });
  });

  it("gives order, turn and bands, never the numbers of a monster", () => {
    const base = createEncounter("f");
    const e = startCombat({
      ...base,
      combatants: [
        c({ id: "g", initiative: 12, hp: 2 }),
        c({ id: "p", kind: "character", name: "Aria", initiative: 17, hp: 4, maxHp: 12 }),
      ],
    });
    const view = trackerViewOf(e, [{ seat: "p1", name: "Aria" }]);
    expect(view.round).toBe(1);
    expect(view.turn).toBe("p");
    expect(view.order).toEqual([
      { id: "p", name: "Aria", seat: "p1", initiative: 17 },
      { id: "g", name: "Goblin", initiative: 12, band: "bloodied" },
    ]);
    expect(JSON.stringify(view)).not.toContain("secret");
    expect(JSON.stringify(view)).not.toContain("ac");
  });

  it("keeps from the players what the DM chose to keep", () => {
    const base = createEncounter("f");
    const e = startCombat({
      ...base,
      combatants: [
        c({ id: "g", name: "Lich", initiative: 12, hp: 2 }),
        c({ id: "p", kind: "character", name: "Aria", initiative: 17, hp: 4, maxHp: 12 }),
      ],
    });
    const players = [{ seat: "p1", name: "Aria" }];
    const names = trackerViewOf(e, players, { names: "Unknown creature" });
    expect(names.order.map((o) => o.name)).toEqual(["Aria", "Unknown creature"]);
    const bands = trackerViewOf(e, players, { bands: true });
    expect(bands.order.some((o) => "band" in o)).toBe(false);
    const order = trackerViewOf(e, players, { order: true });
    expect(order.order).toEqual([{ id: "p", name: "Aria", seat: "p1" }]);
    expect(order.turn).toBe("p");
  });
});

describe("a view too long for a message", () => {
  const order = Array.from({ length: 60 }, (_, n) => ({
    id: `${n}`.padStart(36, "0"),
    name: `${n} ${"x".repeat(70)}`,
    initiative: 60 - n,
    band: "bloodied" as const,
  }));
  const environment = Array.from({ length: 10 }, () => ({ name: "y".repeat(80), rounds: 10 }));
  const view = { round: 1, turn: order[59]?.id ?? "", order, environment };

  it("is cut to fit, with the creature whose turn it is", () => {
    const small = fitView(view);
    expect(JSON.stringify({ t: "tracker", view: small }).length).toBeLessThanOrEqual(8192);
    expect(small.order.some((c) => c.id === view.turn)).toBe(true);
    expect(small.order.length).toBeGreaterThan(50);
  });

  it("is left alone when it fits", () => {
    const few = { ...view, order: order.slice(0, 10) };
    expect(fitView(few)).toBe(few);
  });
});
