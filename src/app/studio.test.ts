// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { addEntry, setText, updateEntry } from "../homebrew/entries";
import { dbClear } from "../storage/db";
import { type UserPackRecord, listUserPacks } from "../storage/packs";
import { applyChange, flushStudio, openStudioPack, saveState, workingPack } from "./studio";
import { addUserPack, replaceUserPack, userPacks } from "./userPacks";

const empty = (id: string): UserPackRecord => ({
  id,
  name: id,
  origin: "homebrew",
  addedAt: 1,
  lang: "en",
  strings: {},
  pack: {
    manifest: { id, ruleset: "custom", version: "1", license: "x", attribution: "x" },
    entries: [],
  },
});

const feat = (pack: string, slug: string) => ({
  id: `${pack}:feat/${slug}` as `${string}:${string}/${string}`,
  kind: "feat" as const,
  effects: [],
  data: {},
});

/** An effect half written: a trait not chosen yet. */
const halfDone = (record: UserPackRecord, id: string) =>
  updateEntry(record, id, { effects: [{ type: "trait", id: "" as never }] });

const open = () => {
  const record = workingPack();
  if (!record) throw new Error("no pack open");
  return record;
};

describe("saving in the Studio", () => {
  beforeEach(async () => {
    await openStudioPack(undefined);
    await dbClear("packs");
    await dbClear("meta");
    userPacks.value = [];
    await addUserPack(addEntry(addEntry(empty("a"), feat("a", "one")), feat("a", "two")));
    await addUserPack(empty("b"));
    await openStudioPack("a");
  });

  async function breakAndLeave() {
    applyChange(halfDone(open(), "a:feat/one"));
    applyChange(setText(open(), "a:feat/two", "name", "Kept"));
    await flushStudio();
    expect(saveState.value).toBe("invalid");
    await openStudioPack("b");
  }

  it("keeps what was written while an entry cannot be saved", async () => {
    await breakAndLeave();
    await openStudioPack("a");
    expect(open().strings["a:feat/two.name"]).toBe("Kept");
    expect(saveState.value).toBe("invalid");
    // The rules keep the last version that could be written.
    const stored = (await listUserPacks()).find((p) => p.id === "a");
    expect(stored?.strings["a:feat/two.name"]).toBeUndefined();
  });

  it("writes the pack and drops the draft once the entry is finished", async () => {
    await breakAndLeave();
    await openStudioPack("a");
    applyChange(updateEntry(open(), "a:feat/one", { effects: [] }));
    await flushStudio();
    expect(saveState.value).toBe("saved");
    await openStudioPack("b");
    await openStudioPack("a");
    expect(saveState.value).toBe("saved");
    expect(open().strings["a:feat/two.name"]).toBe("Kept");
  });

  it("takes in what was added to the pack from elsewhere", async () => {
    await breakAndLeave();
    const stored = userPacks.value.find((p) => p.id === "a") as UserPackRecord;
    await addUserPack(addEntry(stored, feat("a", "three"), { name: "Outside" }));
    await openStudioPack("a");
    expect(open().pack.entries.map((e) => e.id)).toContain("a:feat/three");
    expect(open().strings["a:feat/three.name"]).toBe("Outside");
    expect(open().strings["a:feat/two.name"]).toBe("Kept");
  });

  it("lets a pack put back from a file take the place of the unfinished work", async () => {
    await breakAndLeave();
    const stored = userPacks.value.find((p) => p.id === "a") as UserPackRecord;
    await replaceUserPack(setText(stored, "a:feat/two", "name", "From the file"));
    await openStudioPack("a");
    expect(saveState.value).toBe("saved");
    expect(open().strings["a:feat/two.name"]).toBe("From the file");
  });
});
