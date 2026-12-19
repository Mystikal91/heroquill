// @vitest-environment happy-dom
import { h, render } from "preact";
import { afterEach, expect, it } from "vitest";
import { DATA_FIELDS } from "../../homebrew/catalog";
import { FieldControl } from "./Controls";

const host = document.createElement("div");
document.body.appendChild(host);
afterEach(() => render(null, host));

/** Draws a field of a spell with a value, and gives back its menus and what they write. */
function mount(key: string, value: unknown) {
  const changes: unknown[] = [];
  const spec = DATA_FIELDS.spell.find((f) => f.key === key);
  const onChange = (next: unknown) => changes.push(next);
  render(
    h(FieldControl, { label: key, type: spec?.type ?? { type: "json" }, value, onChange }),
    host,
  );
  const menus = [...host.querySelectorAll("select")];
  const pick = (menu: number, option: string) => {
    const select = menus[menu] as HTMLSelectElement;
    select.value = option;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const values = (menu: number) => [...(menus[menu]?.options ?? [])].map((o) => o.value);
  return { changes, menus, pick, values };
}

it("the saving throw of a spell is picked from the six abilities and what a success does", () => {
  const { menus, values, pick, changes } = mount("dc", {
    dcType: { index: "wis" },
    dcSuccess: "half",
  });
  expect(menus.map((m) => m.value)).toContain("wis");
  const ability = menus.findIndex((m) => m.value === "wis");
  const success = menus.findIndex((m) => m.value === "half");
  expect(values(ability)).toEqual(["str", "dex", "con", "int", "wis", "cha"]);
  expect(values(success)).toEqual(["", "none", "half", "other"]);
  pick(ability, "dex");
  expect(changes.at(-1)).toEqual({ dcType: { index: "dex" }, dcSuccess: "half" });
});

it("an ability not picked yet is shown as missing, so Strength can be picked", () => {
  const { menus, values, pick, changes } = mount("dc", { dcSuccess: "half" });
  const ability = menus.findIndex((m) => [...m.options].some((o) => o.value === "str"));
  expect(menus[ability]?.value).toBe("");
  expect(values(ability)[0]).toBe("");
  pick(ability, "str");
  expect(changes.at(-1)).toEqual({ dcType: { index: "str" }, dcSuccess: "half" });
});

it("a word typed before the menu was there is kept", () => {
  const { menus, values } = mount("dc", { dcType: { index: "wisdom" } });
  const ability = menus.findIndex((m) => m.value === "wisdom");
  expect(values(ability)).toContain("wisdom");
});

it("the area of a spell is picked among its shapes", () => {
  const { values } = mount("areaOfEffect", { type: "cone", size: 15 });
  expect(values(0)).toEqual(["", "cone", "cube", "cylinder", "emanation", "line", "sphere"]);
});
