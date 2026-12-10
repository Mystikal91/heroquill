// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { type UserPackRecord, serializePack } from "../storage/packs";
import { confirmRequest } from "./confirm";
import { importPackFile, userPacks } from "./userPacks";

const mine = (): UserPackRecord => ({
  id: "hbmine",
  name: "Mine",
  origin: "homebrew",
  addedAt: 1,
  lang: "en",
  pack: {
    manifest: { id: "hbmine", ruleset: "custom", version: "1", license: "x", attribution: "x" },
    entries: [
      { id: "hbmine:feat/own", kind: "feat", effects: [], data: {} },
      { id: "hbmine:feat/copied", kind: "feat", effects: [], data: {} },
    ],
  },
  strings: { "hbmine:feat/own.name": "Own", "hbmine:feat/copied.name": "Copied" },
  translations: { it: { "hbmine:feat/own.name": "Mio", "hbmine:feat/copied.name": "Copiato" } },
  provenance: { "hbmine:feat/copied": { from: "imp1:feat/x", restricted: true } },
});

/** Imports the file and answers the question, when there is one. */
async function load(text: string, answer: boolean): Promise<boolean> {
  const done = importPackFile(new File([text], "mine.dndpack.json"));
  for (let n = 0; n < 50 && !confirmRequest.value; n++) await new Promise((r) => setTimeout(r));
  const asked = confirmRequest.value !== undefined;
  confirmRequest.value?.answer(answer);
  await done;
  return asked;
}

describe("the file of a homebrew pack that is already here", () => {
  it("asks first, and keeps the entries that the file leaves out", async () => {
    const file = serializePack(mine());
    const edited = { ...mine(), strings: { ...mine().strings, "hbmine:feat/own.name": "Newer" } };
    userPacks.value = [edited];
    expect(await load(file, false)).toBe(true);
    expect(userPacks.value).toEqual([edited]);

    expect(await load(file, true)).toBe(true);
    const [now] = userPacks.value;
    expect(now?.pack.entries.map((e) => e.id)).toEqual(["hbmine:feat/own", "hbmine:feat/copied"]);
    expect(now?.strings).toEqual(mine().strings);
    expect(now?.translations).toEqual(mine().translations);
    expect(now?.provenance).toEqual(mine().provenance);
  });

  it("does not ask when the pack is new", async () => {
    userPacks.value = [];
    expect(await load(serializePack(mine()), false)).toBe(false);
    expect(userPacks.value[0]?.pack.entries.map((e) => e.id)).toEqual(["hbmine:feat/own"]);
  });
});
