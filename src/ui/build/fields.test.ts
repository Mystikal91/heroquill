// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeAll, describe, expect, it } from "vitest";
import { character, content } from "../../app/store";
import { history, selectedEntry } from "../../app/studio";
import { loadContent } from "../../content/browser";
import { createCharacter } from "../../engine/character";
import { startHistory } from "../../homebrew/history";
import type { UserPackRecord } from "../../storage/packs";
import { entriesOfKindAnyEdition, studioEntriesOfKind, uniqueIds } from "./fields";

/** A pack open in the Studio with one background, of the edition given (none: both). */
function open(ruleset?: string) {
  const record: UserPackRecord = {
    id: "mine",
    name: "Mine",
    origin: "homebrew",
    addedAt: 1,
    lang: "en",
    strings: {},
    pack: {
      manifest: { id: "mine", ruleset: "custom", version: "1", license: "Own", attribution: "Me" },
      entries: [
        {
          id: "mine:background/smith",
          kind: "background",
          effects: [],
          data: ruleset ? { ruleset } : {},
        },
      ],
    },
  };
  history.value = startHistory(record);
  selectedEntry.value = "mine:background/smith";
}

describe("the menus of the Studio", () => {
  beforeAll(async () => {
    content.value = await loadContent(["en"]);
    // The open character has nothing to do with what a pack points at.
    character.value = createCharacter("srd51");
  });

  it("offer both editions, and a repeated name says where each is from", () => {
    open();
    const classes = studioEntriesOfKind("class").map((o) => o.id);
    expect(classes).toContain("srd51:class/fighter");
    expect(classes).toContain("srd52:class/fighter");
    const elves = studioEntriesOfKind("species").filter((o) => o.label.startsWith("Elf"));
    expect(elves.map((o) => o.label)).toEqual(["Elf (2014 · SRD)", "Elf (2024 · SRD)"]);
  });

  it("offer one edition when the entry being written says it is of that edition", () => {
    open("srd52");
    const classes = studioEntriesOfKind("class").map((o) => o.id);
    expect(classes).toContain("srd52:class/fighter");
    expect(classes).not.toContain("srd51:class/fighter");
    expect(studioEntriesOfKind("species").find((o) => o.label.startsWith("Elf"))?.label).toBe(
      "Elf",
    );
  });

  it("offer both editions of the classes of a spell written for one, since a book names the 2014 ones", () => {
    open("srd52");
    const classes = studioEntriesOfKind("class", true).map((o) => o.id);
    expect(classes).toContain("srd52:class/wizard");
    expect(classes).toContain("srd51:class/wizard");
  });

  it("give a slug once, though both editions have it", () => {
    open();
    const schools = uniqueIds(
      entriesOfKindAnyEdition("school").map((e) => ({
        id: e.id.split("/")[1] ?? e.id,
        label: e.label,
      })),
    );
    expect(schools.filter((o) => o.id === "evocation")).toHaveLength(1);
  });
});
