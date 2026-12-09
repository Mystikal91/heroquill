// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadContent } from "../content/browser";
import { createCharacter } from "../engine/character";
import { currentHp } from "../engine/play";
import { changePlay, damageCharacter, hpUndo, undoHp, vitals } from "./play";
import { character, content, offerCharacterUndo } from "./store";
import { takeUndo } from "./undo";

describe("taking back a change of hit points", () => {
  beforeAll(async () => {
    content.value = await loadContent(["en"]);
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/fighter", level: 3 }];
    character.value = c;
  });

  it("offers to undo damage and puts the hit points back", () => {
    const max = vitals()?.max ?? 0;
    expect(max).toBeGreaterThan(8);
    damageCharacter(5);
    expect(currentHp(character.value.play, max)).toBe(max - 5);
    expect(hpUndo.value?.change).toBe(-5);
    undoHp();
    expect(currentHp(character.value.play, max)).toBe(max);
    expect(hpUndo.value).toBeUndefined();
  });

  it("takes back a quick run of changes as one", () => {
    const max = vitals()?.max ?? 0;
    hpUndo.value = undefined;
    damageCharacter(1);
    damageCharacter(1);
    damageCharacter(1);
    expect(currentHp(character.value.play, max)).toBe(max - 3);
    expect(hpUndo.peek()?.change).toBe(-3);
    undoHp();
    expect(currentHp(character.value.play, max)).toBe(max);
  });

  it("never touches another character that is open by then", () => {
    hpUndo.value = undefined;
    const first = character.value;
    damageCharacter(4);
    const other = createCharacter("srd51");
    other.classes = [{ classId: "srd51:class/wizard", level: 5 }];
    other.play.slotsUsed = [2, 0, 0, 0, 0, 0, 0, 0, 0];
    character.value = other;
    undoHp();
    expect(character.value.play).toEqual(other.play);
    character.value = first;
  });

  it("leaves alone what changed after the hit points", () => {
    hpUndo.value = undefined;
    const max = vitals()?.max ?? 0;
    damageCharacter(4);
    changePlay((p) => ({ ...p, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0] }));
    undoHp();
    expect(currentHp(character.value.play, max)).toBe(max);
    expect(character.value.play.slotsUsed[0]).toBe(1);
  });

  it("keeps an undo of the open character from acting on another", async () => {
    const first = character.value;
    const undo = vi.fn();
    offerCharacterUndo("Coins", undo);
    character.value = createCharacter("srd51");
    await takeUndo();
    expect(undo).not.toHaveBeenCalled();
    character.value = first;
    offerCharacterUndo("Coins", undo);
    await takeUndo();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("does not offer anything for a change that is not about hit points", () => {
    hpUndo.value = undefined;
    changePlay((p) => ({ ...p, inspiration: true }));
    expect(hpUndo.value).toBeUndefined();
  });
});
