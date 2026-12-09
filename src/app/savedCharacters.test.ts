// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { type Character, createCharacter } from "../engine/character";
import { loadCharacter, saveCharacter } from "../storage/characters";
import { dbClear, dbGet, dbPut } from "../storage/db";
import { parseImport, serializeCharacter } from "../storage/transfer";
import {
  allCharacters,
  character,
  characters,
  initStorage,
  openCharacter,
  refreshList,
  restoreCharacters,
  unreadableCharacter,
} from "./store";

/** A character with something to lose, changed into what the app could save before it was checked. */
function damaged(edit: (c: Character) => void): Character {
  const c = createCharacter("srd51");
  c.name = "Aria";
  c.classes = [{ classId: "srd51:class/fighter", level: 8 }];
  c.inventory = [
    { itemId: "srd51:item/longsword", quantity: 1, equipped: true },
    { itemId: "srd51:item/torch", quantity: 3, equipped: false },
  ];
  c.coins = { cp: 1, sp: 2, ep: 0, gp: 30, pp: 0 };
  edit(c);
  return c;
}

const CASES: [string, (c: Character) => void, (c: Character) => void][] = [
  [
    "a list where an object should be",
    (c) => {
      (c.inventory as unknown[])[1] = [];
      (c.spells as unknown as Record<string, unknown>)["srd51:class/wizard"] = [];
    },
    (c) => expect(c.inventory).toHaveLength(1),
  ],
  [
    "an ability score improvement left empty before another",
    (c) => {
      c.asi[1] = ["str"];
    },
    (c) => expect(c.asi).toEqual([["str"]]),
  ],
  [
    "a free item with a very long name",
    (c) => {
      c.inventory.push({
        itemId: "custom:1",
        quantity: 1,
        equipped: false,
        custom: { name: "x".repeat(200) },
      });
    },
    (c) => expect(c.inventory[2]?.custom?.name).toBe("x".repeat(80)),
  ],
  [
    "no pieces of an item",
    (c) => {
      c.inventory[1] = { itemId: "srd51:item/torch", quantity: 0, equipped: false };
    },
    (c) => expect(c.inventory[1]?.quantity).toBe(1),
  ],
  [
    "a quantity that is not a number",
    (c) => {
      c.inventory[1] = { itemId: "srd51:item/torch", quantity: Number.NaN, equipped: false };
    },
    (c) => expect(c.inventory[1]?.quantity).toBe(1),
  ],
  [
    "part of a coin",
    (c) => {
      c.coins = { cp: 1, sp: 2, ep: 0, gp: 37.5, pp: 0 };
    },
    (c) => expect(c.coins).toEqual({ cp: 1, sp: 2, ep: 0, gp: 37, pp: 0 }),
  ],
  [
    "a coin that is not a number",
    (c) => {
      c.coins = { cp: 1, sp: 2, ep: Number.NaN, gp: 30, pp: 0 };
    },
    (c) => expect(c.coins).toEqual({ cp: 1, sp: 2, ep: 0, gp: 30, pp: 0 }),
  ],
  [
    "a damage reduction over the limit",
    (c) => {
      c.extraDefenses = [{ kind: "reduction", amount: 5000 }];
    },
    (c) => expect(c.extraDefenses).toEqual([{ kind: "reduction", amount: 999 }]),
  ],
  [
    "hit points under zero",
    (c) => {
      c.play.hp = -4;
    },
    (c) => expect(c.play.hp).toBe(0),
  ],
  [
    "an effect with no number beside a good one",
    (c) => {
      c.play.customEffects = [
        { id: "bad", name: "Bad", effects: [{ type: "damageReduction" } as never] },
        {
          id: "good",
          name: "Good",
          effects: [{ type: "modifier", target: "ac", value: 1 } as never],
        },
      ];
    },
    (c) =>
      expect(c.play.customEffects?.map((e) => [e.id, e.effects.length])).toEqual([
        ["bad", 0],
        ["good", 1],
      ]),
  ],
  [
    "a list of spent slots of the wrong length",
    (c) => {
      c.play.slotsUsed = [1, 2];
    },
    (c) => expect(c.play.slotsUsed).toEqual([1, 2, 0, 0, 0, 0, 0, 0, 0]),
  ],
];

describe("a character saved with a value out of its limits", () => {
  beforeEach(async () => {
    await dbClear("characters");
    await dbClear("meta");
    await refreshList();
  });

  it.each(CASES)("opens again with the rest untouched: %s", async (_name, edit, check) => {
    const c = damaged(edit);
    await saveCharacter(c);
    const back = await loadCharacter(c.id);
    expect(back?.name).toBe("Aria");
    expect(back?.classes).toEqual(c.classes);
    expect(back?.inventory[0]).toEqual(c.inventory[0]);
    if (back) check(back);
  });

  it.each(CASES)("can be read from a file: %s", (_name, edit, check) => {
    check(parseImport(serializeCharacter(damaged(edit))));
  });
});

describe("a character that cannot be read at all", () => {
  const raw = { ...createCharacter("srd51"), id: "newer", name: "Newer", schemaVersion: 99 };

  beforeEach(async () => {
    await dbClear("characters");
    await dbClear("meta");
    await dbPut("characters", { id: "newer", updatedAt: 5, character: raw });
    await dbPut("meta", "newer", "currentCharacterId");
    unreadableCharacter.value = undefined;
    await refreshList();
  });

  const stored = async () =>
    (await dbGet<{ character: unknown }>("characters", "newer"))?.character;

  it("is told, not replaced without a word, when the app starts", async () => {
    await initStorage();
    expect(unreadableCharacter.value).toBe("Newer");
    expect(await stored()).toEqual(raw);
  });

  it("is told when it is picked from the list", async () => {
    await openCharacter("newer");
    expect(unreadableCharacter.value).toBe("Newer");
  });

  it("opens the newest one that can be read instead of a blank one", async () => {
    const other = createCharacter("srd51");
    other.name = "Other";
    await saveCharacter(other);
    await initStorage();
    expect(character.value.id).toBe(other.id);
    expect(characters.value).toHaveLength(2);
  });

  it("is in the copy of everything, as it is", async () => {
    expect((await allCharacters()).find((c) => c.id === "newer")).toEqual(raw);
  });

  it("is left as it is by a backup, unless the backup is newer and the newest is wanted", async () => {
    const theirs = { ...createCharacter("srd51"), id: "newer", name: "Backup" };
    expect(await restoreCharacters([theirs], "keep")).toMatchObject({ skipped: 1, added: 0 });
    expect(await stored()).toEqual(raw);
    expect(await restoreCharacters([theirs], "copy")).toMatchObject({ added: 1 });
    expect(await stored()).toEqual(raw);
    expect(await restoreCharacters([theirs], "newest", { newer: 1 })).toMatchObject({ skipped: 1 });
    expect(await stored()).toEqual(raw);
  });
});
