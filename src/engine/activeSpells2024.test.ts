import { describe, expect, it } from "vitest";
import { bothIndex } from "../test/srd52";
import { createCharacter } from "./character";
import { deriveSheet } from "./derive";
import { activeSpellsOf, isConcentratingOn, isSpellActive, setSpellActive } from "./play";

const OLD = "srd51:spell/shield";
const NEW = "srd52:spell/shield";

const withActive = (ruleset: "srd51" | "srd52", activeSpells: string[]) => {
  const character = createCharacter(ruleset);
  return { ...character, play: { ...character.play, activeSpells } };
};
const ac = (ruleset: "srd51" | "srd52", active: string[]) =>
  deriveSheet(withActive(ruleset, active), bothIndex).armorClass.value;

describe("a spell turned on as the 2014 one by a 2024 character", () => {
  it("is the 2024 spell, and counts once beside it", () => {
    expect(activeSpellsOf(withActive("srd52", [OLD, NEW]), bothIndex)).toEqual([NEW]);
    const none = ac("srd52", []);
    expect(ac("srd52", [NEW])).toBe(none + 5);
    expect(ac("srd52", [OLD])).toBe(none + 5);
    expect(ac("srd52", [OLD, NEW])).toBe(none + 5);
  });

  it("goes off and on under either name", () => {
    const { play } = withActive("srd52", [OLD]);
    expect(setSpellActive(play, NEW, false).activeSpells).toBeUndefined();
    expect(setSpellActive(play, NEW, true).activeSpells).toEqual([NEW]);
  });

  it("shows as on, and goes off, from a card that holds the 2014 id (the Artificer of a pack)", () => {
    const character = withActive("srd52", [OLD]);
    expect(isSpellActive(character, OLD, bothIndex)).toBe(true);
    expect(isSpellActive(character, NEW, bothIndex)).toBe(true);
    expect(setSpellActive(character.play, OLD, false).activeSpells).toBeUndefined();
    const held = { ...character, play: { ...character.play, concentration: "srd51:spell/bless" } };
    expect(isConcentratingOn(held, "srd52:spell/bless", bothIndex)).toBe(true);
    expect(isConcentratingOn(character, "srd52:spell/bless", bothIndex)).toBe(false);
  });

  it("stays the 2014 spell for a 2014 character", () => {
    expect(activeSpellsOf(withActive("srd51", [OLD]), bothIndex)).toEqual([OLD]);
  });
});
