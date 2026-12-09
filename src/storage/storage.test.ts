import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCharacter } from "../engine/character";
import {
  deleteCharacter,
  getCurrentId,
  listCharacters,
  loadCharacter,
  saveCharacter,
  setCurrentId,
} from "./characters";
import { dbPut } from "./db";
import {
  backupFileName,
  exportFileName,
  parseBackup,
  parseImport,
  serializeBackup,
  serializeCharacter,
} from "./transfer";

function named(name: string) {
  const c = createCharacter("srd51");
  c.name = name;
  return c;
}

describe("character storage", () => {
  it("keeps the date of a character that was saved again without a change", async () => {
    const c = named("Dated");
    await saveCharacter(c, 1000);
    await saveCharacter(c, 5000);
    const date = async () => (await listCharacters()).find((s) => s.id === c.id)?.updatedAt;
    expect(await date()).toBe(1000);
    await saveCharacter({ ...c, name: "Dated again" }, 7000);
    expect(await date()).toBe(7000);
  });

  it("keeps the date of a character that was only opened and saved again", async () => {
    const date = async (id: string) => (await listCharacters()).find((s) => s.id === id)?.updatedAt;
    // The way the app builds it: what is added in a session comes last, reading puts it in order.
    const c = named("Opened");
    const { hp: _none, ...rest } = c.play;
    c.play = { ...rest, hp: 7 };
    c.coins = { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 };
    await saveCharacter(c, 1000);
    const opened = await loadCharacter(c.id);
    if (!opened) throw new Error("not saved");
    await saveCharacter(opened, 5000);
    expect(await date(c.id)).toBe(1000);

    // One of an older version is brought up to date when it is opened: that is no edit either.
    const { feats: _feats, ...v5 } = { ...named("Older"), schemaVersion: 5 };
    await dbPut("characters", { id: v5.id, updatedAt: 1000, character: v5 });
    const upgraded = await loadCharacter(v5.id);
    if (!upgraded) throw new Error("not read");
    await saveCharacter({ ...upgraded, rulesPending: true }, 5000);
    expect(await date(v5.id)).toBe(1000);
    await saveCharacter({ ...upgraded, name: "Edited" }, 7000);
    expect(await date(v5.id)).toBe(7000);
    await deleteCharacter(c.id);
    await deleteCharacter(v5.id);
  });

  it("saves and loads a character", async () => {
    const c = named("Aria");
    c.classes = [{ classId: "srd51:class/rogue", level: 2 }];
    await saveCharacter(c);
    expect(await loadCharacter(c.id)).toEqual(c);
    await deleteCharacter(c.id);
  });

  it("overwrites on save, lists newest first, and deletes", async () => {
    const a = named("Old");
    const b = named("New");
    await saveCharacter(a, 1000);
    await saveCharacter(b, 2000);
    a.name = "Old, renamed";
    await saveCharacter(a, 3000);

    const names = (await listCharacters())
      .filter((s) => [a.id, b.id].includes(s.id))
      .map((s) => s.name);
    expect(names).toEqual(["Old, renamed", "New"]);

    await deleteCharacter(a.id);
    await deleteCharacter(b.id);
    expect(await loadCharacter(a.id)).toBeUndefined();
  });

  it("returns undefined for a missing or corrupt record instead of throwing", async () => {
    expect(await loadCharacter("does-not-exist")).toBeUndefined();
    await dbPut("characters", { id: "broken", updatedAt: 1, character: { nonsense: true } });
    expect(await loadCharacter("broken")).toBeUndefined();
    await deleteCharacter("broken");
  });

  it("remembers the current character", async () => {
    await setCurrentId("abc");
    expect(await getCurrentId()).toBe("abc");
  });
});

describe("export and import", () => {
  it("round-trips a character but gives the import a new id", () => {
    const c = named("Thorin");
    c.choices.species = "srd51:species/dwarf";
    const imported = parseImport(serializeCharacter(c));
    expect({ ...imported, id: c.id }).toEqual(c);
    expect(imported.id).not.toBe(c.id);
  });

  it("accepts a bare character document", () => {
    const c = named("Bare");
    expect(parseImport(JSON.stringify(c)).name).toBe("Bare");
  });

  it("rejects invalid files", () => {
    expect(() => parseImport("not json")).toThrow();
    expect(() =>
      parseImport(JSON.stringify({ format: "dnd-character-maker", character: {} })),
    ).toThrow();
  });

  it("builds a safe file name", () => {
    expect(exportFileName(named("Elowen of the Vale!"))).toBe("elowen-of-the-vale.dndchar.json");
    expect(exportFileName(named(""))).toBe("character.dndchar.json");
  });
});

describe("backup of all characters", () => {
  it("keeps every character, with the same ids, in one file", () => {
    const a = named("Elowen");
    const b = named("Brom");
    const backup = parseBackup(serializeBackup([a, b]));
    expect(backup?.unreadable).toBe(0);
    expect(backup?.characters).toEqual([a, b]);
  });

  it("counts a character it cannot read instead of failing the whole file", () => {
    const text = serializeBackup([named("Elowen")]);
    const doc = JSON.parse(text);
    doc.characters.push({ ...doc.characters[0], schemaVersion: 999 }, "junk");
    const backup = parseBackup(JSON.stringify(doc));
    expect(backup?.characters.map((c) => c.name)).toEqual(["Elowen"]);
    expect(backup?.unreadable).toBe(2);
  });

  it("is not mistaken for a single character, and the other way round", () => {
    expect(parseBackup(serializeCharacter(named("Solo")))).toBeUndefined();
    expect(parseBackup("not json")).toBeUndefined();
    expect(parseBackup(JSON.stringify({ format: "other", characters: [] }))).toBeUndefined();
    expect(() => parseImport(serializeBackup([named("A")]))).toThrow();
  });

  it("names the file with the day", () => {
    expect(backupFileName(new Date("2026-10-21T10:00:00Z"))).toBe(
      "dnd-characters-2026-10-21.dndbackup.json",
    );
  });
});
