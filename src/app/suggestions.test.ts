import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCharacter } from "../engine/character";
import { type DerivedSheet, deriveSheet } from "../engine/derive";
import { bothIndex as index } from "../test/srd52";

type Character = ReturnType<typeof createCharacter>;

const state = vi.hoisted(() => ({ character: undefined as unknown }));
vi.mock("./store", () => ({
  character: {
    get value() {
      return state.character;
    },
  },
  content: { value: { index: undefined as unknown, name: (id: string) => id } },
  sheet: {
    get value() {
      return deriveSheet(state.character as Character, index);
    },
  },
  updateCharacter: (change: (d: Character) => void) => change(state.character as Character),
}));

import { content } from "./store";
import { fillSpellsForMe, spellsLeft } from "./suggestions";

const castBy = ({ lists }: DerivedSheet["spellcasters"][number]) => [
  ...(lists.cantrips?.chosen ?? []),
  ...((lists.preparation === "known" ? lists.known : lists.prepared)?.chosen ?? []),
];

describe("the spells picked for me", () => {
  beforeEach(() => {
    (content.value as unknown as { index: unknown }).index = index;
  });

  it("fill every list of two classes, in either order, with no spell twice", () => {
    for (const edition of ["srd51", "srd52"] as const)
      for (const other of ["sorcerer", "cleric", "bard", "warlock"])
        for (const level of [1, 3, 5, 10])
          for (const names of [
            ["wizard", other],
            [other, "wizard"],
          ]) {
            const c = createCharacter(edition);
            c.classes = names.map((n) => ({ classId: `${edition}:class/${n}`, level }));
            c.abilityBase = { str: 10, dex: 14, con: 12, int: 16, wis: 16, cha: 16 };
            state.character = c;
            fillSpellsForMe();
            const what = `${edition} ${names.join("/")} ${level}`;
            expect(spellsLeft(), what).toBe(0);
            const cast = deriveSheet(c, index).spellcasters.flatMap(castBy);
            expect(cast.length - new Set(cast).size, what).toBe(0);
          }
  });
});
