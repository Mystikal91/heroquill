// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { createCharacter } from "../../engine/character";
import { deriveSheet } from "../../engine/derive";
import { bothIndex } from "../../test/srd52";
import { casterOf } from "./SpellList";

describe("the class a spell is cast with", () => {
  it("is the bard for a cleric's spell the bard prepared (Magical Secrets)", () => {
    const id = "srd52:spell/spirit-guardians";
    const classes = bothIndex.get(id)?.data.classes as string[];
    const c = createCharacter("srd52");
    c.classes = [
      { classId: "srd52:class/cleric", level: 1 },
      { classId: "srd52:class/bard", level: 10 },
    ];
    expect(casterOf(deriveSheet(c, bothIndex), id, classes)?.classId).toBe("srd52:class/cleric");
    c.spells["srd52:class/bard"] = { cantrips: [], known: [id], prepared: [id] };
    expect(casterOf(deriveSheet(c, bothIndex), id, classes)?.classId).toBe("srd52:class/bard");
  });

  it("is the 2024 class of the same name for a spell of a book, which names the 2014 one", () => {
    const c = createCharacter("srd52");
    c.classes = [
      { classId: "srd52:class/cleric", level: 1 },
      { classId: "srd52:class/wizard", level: 1 },
    ];
    const s = deriveSheet(c, bothIndex);
    expect(casterOf(s, "book:spell/x", ["srd51:class/wizard"])?.classId).toBe("srd52:class/wizard");
  });
});
