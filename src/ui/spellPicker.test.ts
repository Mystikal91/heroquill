// @vitest-environment happy-dom
import { h, render } from "preact";
import { expect, it } from "vitest";
import { character, content } from "../app/store";
import { loadContent } from "../content/browser";
import { createCharacter } from "../engine/character";
import { SpellList } from "./SpellPicker";

it("unticks a 2014 spell that a 2024 character picked, shown as the 2024 one", async () => {
  content.value = await loadContent(["en"]);
  const c = content.value;
  const classId = "srd52:class/wizard";
  const made = createCharacter("srd52");
  made.classes = [{ classId, level: 1 }];
  made.spells[classId] = {
    cantrips: [],
    known: ["srd51:spell/shield", "srd52:spell/sleep"],
    prepared: ["srd51:spell/shield"],
  };
  character.value = made;
  const shield = "srd52:spell/shield";
  const pick = { allowed: 6, chosen: [shield], pool: [shield] };
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(h(SpellList, { classId, list: "known", title: "", pick, filter: "", c }), host);
  host.querySelector<HTMLInputElement>("input[type=checkbox]")?.click();
  expect(character.value.spells[classId]).toEqual({
    cantrips: [],
    known: ["srd52:spell/sleep"],
    prepared: [],
  });
  render(null, host);
  host.remove();
});
