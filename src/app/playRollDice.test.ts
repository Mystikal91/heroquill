// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadContent } from "../content/browser";
import { createCharacter } from "../engine/character";
import { setExhaustion } from "../engine/exhaustion";
import { setSpellActive } from "../engine/play";
import { changePlay, rollCheck, rollInitiative, rollLog, rollMode } from "./play";
import { character, content } from "./store";

const BLESS = "srd51:spell/bless";

describe("a die that an effect adds to the rolls (Bless)", () => {
  beforeAll(async () => {
    content.value = await loadContent(["en"]);
  });

  beforeEach(() => {
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/cleric", level: 3 }];
    character.value = c;
    rollLog.value = [];
  });

  it("is rolled with an attack roll and a saving throw, and written in the log", () => {
    changePlay((p) => setSpellActive(p, BLESS, true));
    for (const kind of ["attack", "save"] as const) {
      rollLog.value = [];
      const roll = rollCheck("Test", 5, undefined, undefined, kind);
      const entry = rollLog.value[0];
      expect(entry?.detail).toMatch(/\+ d4 \([1-4]\)/);
      // The total counts the d4: 5 + the d20 (1 to 20) + the d4 (1 to 4).
      expect(roll.total).toBeGreaterThanOrEqual(7);
      expect(roll.total).toBeLessThanOrEqual(29);
      expect(entry?.total).toBe(roll.total);
    }
  });

  it("is not rolled with an ability check, or when the spell is off", () => {
    changePlay((p) => setSpellActive(p, BLESS, true));
    rollCheck("Check", 3, undefined, true, "check");
    expect(rollLog.value[0]?.detail).not.toMatch(/d4/);
    changePlay((p) => setSpellActive(p, BLESS, false));
    rollLog.value = [];
    rollCheck("Attack", 3, undefined, undefined, "attack");
    expect(rollLog.value[0]?.detail).not.toMatch(/d4/);
  });

  it("is spent by the first roll it goes to, and the spell ends with it (Guidance)", () => {
    changePlay((p) => setSpellActive(p, "srd51:spell/guidance", true));
    // Not on an attack: it is for an ability check.
    rollCheck("Attack", 3, undefined, undefined, "attack");
    expect(character.value.play.activeSpells).toEqual(["srd51:spell/guidance"]);
    rollLog.value = [];
    rollCheck("Check", 3, undefined, true, "check");
    expect(rollLog.value[0]?.detail).toMatch(/\+ d4 \([1-4]\)/);
    expect(character.value.play.activeSpells).toBeUndefined();
    rollLog.value = [];
    rollCheck("Check", 3, undefined, true, "check");
    expect(rollLog.value[0]?.detail).not.toMatch(/d4/);
  });
});

describe("initiative with advantage (Feral Instinct)", () => {
  beforeAll(async () => {
    content.value = await loadContent(["en"]);
  });

  const faces = (level: number) => {
    const c = createCharacter("srd51");
    c.classes = [{ classId: "srd51:class/barbarian", level }];
    character.value = c;
    return () => {
      rollLog.value = [];
      rollInitiative();
      return rollLog.value[0]?.parts?.d20;
    };
  };

  it("rolls two dice and keeps the higher, from level 7", () => {
    expect(faces(6)()?.mode).toBe("normal");
    const d20 = faces(7)();
    expect(d20?.mode).toBe("advantage");
    expect(d20?.faces).toHaveLength(2);
  });

  it("is cancelled by a disadvantage, and by no other roll taken", () => {
    const roll = faces(7);
    rollCheck("Athletics", 0, undefined, true, "check", "str");
    expect(rollLog.value[0]?.parts?.d20?.mode).toBe("normal");
    rollMode.value = "disadvantage";
    expect(roll()?.mode).toBe("normal");
    rollMode.value = "normal";
    changePlay((p) => setExhaustion(p, 1));
    expect(roll()?.mode).toBe("normal");
  });
});
