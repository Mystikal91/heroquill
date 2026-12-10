// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCharacter } from "../engine/character";
import { loadCharacter, saveCharacter } from "../storage/characters";
import { dbClear } from "../storage/db";
import { confirmRequest } from "./confirm";
import { character, openCharacter, refreshList, startNewCharacter, updateCharacter } from "./store";

let broken = false;
vi.mock("../storage/characters", async (original) => {
  const real = await original<typeof import("../storage/characters")>();
  return {
    ...real,
    saveCharacter: (...args: Parameters<typeof real.saveCharacter>) =>
      broken ? Promise.reject(new Error("storage full")) : real.saveCharacter(...args),
  };
});

/** Waits for the action, answering the question it asks, if it asks one. */
async function answering(action: () => Promise<unknown>, answer: boolean): Promise<boolean> {
  let over = false;
  let asked = false;
  const done = action().finally(() => {
    over = true;
  });
  while (!over) {
    if (confirmRequest.value) {
      asked = true;
      confirmRequest.value.answer(answer);
    }
    await new Promise((r) => setTimeout(r));
  }
  await done;
  return asked;
}

describe("another character opened when the open one could not be saved", () => {
  const [a, b] = [createCharacter("srd51"), createCharacter("srd51")];
  a.name = "Aria";
  b.name = "Borin";

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    broken = false;
    await dbClear("characters");
    await saveCharacter(a);
    await saveCharacter(b);
    await refreshList();
    await answering(() => openCharacter(b.id), true);
    await openCharacter(a.id);
  });
  const edit = () =>
    updateCharacter((d) => {
      d.name = "Aria the Bold";
    });

  it("asks, and stays with it when the person does not go on", async () => {
    edit();
    broken = true;
    expect(await answering(() => openCharacter(b.id), false)).toBe(true);
    expect(character.value.name).toBe("Aria the Bold");
    // The save that failed is tried again, also when no more edits wait.
    expect(await answering(() => startNewCharacter(), false)).toBe(true);
    expect(character.value.name).toBe("Aria the Bold");
    broken = false;
    expect(await answering(() => openCharacter(b.id), false)).toBe(false);
    expect(character.value.name).toBe("Borin");
    expect((await loadCharacter(a.id))?.name).toBe("Aria the Bold");
  });

  it("goes on when the person says so, and asks nothing without edits", async () => {
    edit();
    broken = true;
    expect(await answering(() => openCharacter(b.id), true)).toBe(true);
    expect(character.value.name).toBe("Borin");
    expect(await answering(() => openCharacter(a.id), false)).toBe(false);
    expect(character.value.name).toBe("Aria");
  });
});
