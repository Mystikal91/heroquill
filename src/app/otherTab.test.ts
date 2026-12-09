// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { type Character, createCharacter } from "../engine/character";
import { loadCharacter, saveCharacter } from "../storage/characters";
import { dbClear, dbPut } from "../storage/db";
import { migrateSavedCharacters } from "./migrate";
import {
  allCharacters,
  character,
  characters,
  deleteCurrentCharacter,
  openCharacter,
  refreshList,
  saveNow,
  tabCopy,
  takeFromOtherTab,
  undoDelete,
  updateCharacter,
} from "./store";

const rename = (name: string) =>
  updateCharacter((d) => {
    d.name = name;
  });

/** What another tab of the app would leave in storage. */
let writes = 0;
async function otherTabWrites(edit: (c: Character) => void) {
  const c = structuredClone(character.value);
  edit(c);
  writes += 1;
  await dbPut("characters", {
    id: c.id,
    updatedAt: Date.now() + writes,
    character: c,
    rev: `other-${writes}`,
  });
}

const stored = async (id: string) => (await loadCharacter(id))?.name;

describe("the same character open in two tabs", () => {
  let id = "";

  beforeEach(async () => {
    await dbClear("characters");
    const c = createCharacter("srd51");
    c.name = "Aria";
    id = c.id;
    await saveCharacter(c);
    await refreshList();
    await openCharacter(id);
    tabCopy.value = undefined;
  });

  it("shows what the other tab wrote", async () => {
    await otherTabWrites((c) => {
      c.name = "Aria of the other tab";
    });
    await takeFromOtherTab();
    expect(character.value.name).toBe("Aria of the other tab");
    // And goes on from there.
    rename("Aria again");
    await saveNow();
    expect(await stored(id)).toBe("Aria again");
    expect(tabCopy.value).toBeUndefined();
  });

  it("does not write over it when nothing was edited here", async () => {
    await otherTabWrites((c) => {
      c.name = "Newer";
    });
    const all = await allCharacters();
    expect(all.map((c) => c.name)).toEqual(["Newer"]);
    expect(await stored(id)).toBe("Newer");
  });

  it("keeps both when both edited it", async () => {
    await otherTabWrites((c) => {
      c.name = "Newer";
    });
    rename("Mine");
    await saveNow();
    expect(await stored(id)).toBe("Newer");
    expect(character.value.id).not.toBe(id);
    expect(tabCopy.value).toBe(character.value.name);
    expect(await stored(character.value.id)).toBe(character.value.name);
    expect(character.value.name).toContain("Mine");
    expect(characters.value).toHaveLength(2);
    // Only once: from here on the copy is the one that is edited.
    rename("Mine again");
    await saveNow();
    expect(characters.value).toHaveLength(2);
  });

  it("keeps the edits that wait to be saved when the other tab writes", async () => {
    rename("Mine");
    await otherTabWrites((c) => {
      c.name = "Newer";
    });
    await takeFromOtherTab();
    expect(character.value.name).toBe("Mine");
    await saveNow();
  });

  it("saves the edits of a character that is left while they are being written", async () => {
    const other = createCharacter("srd51");
    await saveCharacter(other);
    rename("Edited");
    const saving = saveNow();
    await openCharacter(other.id);
    await saving;
    expect(await stored(id)).toBe("Edited");
    expect(character.value.id).toBe(other.id);
  });

  it("does not lose what the other tab wrote to an edit made while it is being read", async () => {
    await otherTabWrites((c) => {
      c.name = "Newer";
    });
    const taking = takeFromOtherTab();
    rename("Mine");
    await taking;
    await saveNow();
    expect(await stored(id)).toBe("Newer");
    expect(character.value.name).toContain("Mine");
  });

  it("makes one copy only when two saves run together", async () => {
    await otherTabWrites((c) => {
      c.name = "Newer";
    });
    rename("Mine");
    await Promise.all([saveNow(), saveNow()]);
    expect(characters.value).toHaveLength(2);
  });

  it("still tells of the copy when another character is opened at once", async () => {
    const other = createCharacter("srd51");
    await saveCharacter(other);
    await otherTabWrites((c) => {
      c.name = "Newer";
    });
    rename("Mine");
    await openCharacter(other.id);
    expect(tabCopy.value).toContain("Mine");
  });

  it("makes no copy after a pack moved the ids of the open character", async () => {
    updateCharacter((d) => {
      d.feats = ["impa:feat/old"];
    });
    await saveNow();
    await migrateSavedCharacters(new Map([["impa:feat/old", "impa:feat/new"]]));
    expect(character.value.feats).toEqual(["impa:feat/new"]);
    await otherTabWrites((c) => {
      c.name = "Newer";
    });
    await saveNow();
    expect(characters.value).toHaveLength(1);
    expect(character.value.name).toBe("Newer");
  });

  it("does not bring back a deleted character with a save that was running", async () => {
    rename("Mine");
    const saving = saveNow();
    await deleteCurrentCharacter();
    await saving;
    expect(await stored(id)).toBeUndefined();
    await undoDelete();
    await saveNow();
    expect(await stored(id)).toBe("Mine");
    expect(character.value.id).toBe(id);
  });

  it("is one character when both wrote the same", async () => {
    rename("Same");
    await otherTabWrites(() => undefined);
    await saveNow();
    expect(tabCopy.value).toBeUndefined();
    expect(characters.value).toHaveLength(1);
  });

  it("does not take its own quick saves for another tab's", async () => {
    for (let i = 0; i < 5; i++) {
      rename(`Aria ${i}`);
      void saveNow();
    }
    rename("Aria last");
    await saveNow();
    await saveNow();
    expect(tabCopy.value).toBeUndefined();
    expect(await stored(id)).toBe("Aria last");
    expect(characters.value).toHaveLength(1);
  });
});
