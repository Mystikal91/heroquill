import { describe, expect, it } from "vitest";
import {
  editionOf,
  inRuleset,
  isBackgroundOf2024,
  isSrdId,
  offeredIn,
  srdEditionOf,
  subclassOf,
  writtenForOther,
} from "./rulesets";

describe("rulesets", () => {
  it("shows a character its own SRD and the packs, never the other SRD", () => {
    expect(inRuleset("srd52:spell/fireball", "srd52")).toBe(true);
    expect(inRuleset("srd51:spell/fireball", "srd52")).toBe(false);
    expect(inRuleset("imp1:spell/fireball", "srd52")).toBe(true);
  });

  it("gives a subclass of a book to the 2014 class and to the 2024 class of the same name", () => {
    const book = { id: "imp1:subclass/battle-master", parent: "srd51:class/fighter" };
    expect(subclassOf(book, "srd51:class/fighter")).toBe(true);
    expect(subclassOf(book, "srd52:class/fighter")).toBe(true);
    expect(subclassOf(book, "srd52:class/wizard")).toBe(false);
  });

  it("keeps the subclasses of an SRD with the class of its own edition", () => {
    const srd51 = { id: "srd51:subclass/champion", parent: "srd51:class/fighter" };
    expect(subclassOf(srd51, "srd52:class/fighter")).toBe(false);
    const srd52 = { id: "srd52:subclass/champion", parent: "srd52:class/fighter" };
    expect(subclassOf(srd52, "srd52:class/fighter")).toBe(true);
    expect(subclassOf(srd52, "srd51:class/fighter")).toBe(false);
  });

  it("decides the edition of an entry by its SRD prefix, else by what a book wrote", () => {
    const srd = { id: "srd52:spell/fireball", data: {} };
    const sage2014 = { id: "imp1:background/sage", data: { ruleset: "srd51" } };
    const both = { id: "imp1:feat/alert", data: {} };
    expect(srdEditionOf("srd51:class/wizard")).toBe("srd51");
    expect(srdEditionOf("imp1:class/wizard")).toBeUndefined();
    expect(isSrdId("srd52:item/arrows")).toBe(true);
    expect(isSrdId("imp1:item/arrow")).toBe(false);
    expect(editionOf(srd)).toBe("srd52");
    expect(editionOf(sage2014)).toBe("srd51");
    expect(editionOf(both)).toBeUndefined();
    expect(offeredIn(srd, "srd52")).toBe(true);
    expect(offeredIn(srd, "srd51")).toBe(false);
    expect(offeredIn(sage2014, "srd52")).toBe(false);
    expect(offeredIn(both, "srd52")).toBe(true);
  });

  it("counts only what a book wrote for the other edition as of the other edition in a list", () => {
    // A 2014 SRD spell named by a list stays for a 2024 character: it gets the 2024 twin.
    expect(writtenForOther({ id: "srd51:spell/shield", data: {} }, "srd52")).toBe(false);
    expect(writtenForOther({ id: "imp1:spell/x", data: { ruleset: "srd51" } }, "srd52")).toBe(true);
    expect(writtenForOther({ id: "imp1:spell/x", data: { ruleset: "srd52" } }, "srd52")).toBe(
      false,
    );
    expect(writtenForOther(undefined, "srd52")).toBe(false);
  });

  it("knows a background of the 2024 books by the flag it sets", () => {
    const flag = { type: "flag", id: "ID_INTERNAL_GRANTS_BACKGROUND_ASI" };
    expect(isBackgroundOf2024({ kind: "background", effects: [flag] })).toBe(true);
    expect(
      isBackgroundOf2024({ kind: "background", effects: [{ type: "when", effects: [flag] }] }),
    ).toBe(true);
    expect(isBackgroundOf2024({ kind: "background", effects: [{ type: "flag", id: "x" }] })).toBe(
      false,
    );
    expect(isBackgroundOf2024({ kind: "species", effects: [flag] })).toBe(false);
  });
});
