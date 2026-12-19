// @vitest-environment happy-dom
import { h, render } from "preact";
import { describe, expect, it } from "vitest";
import { selectedEntry } from "../../app/studio";
import { type FieldType, field } from "../../homebrew/catalog/fields";
import { FieldControl, ManyBox } from "./Controls";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const DAMAGE: FieldType = {
  type: "object",
  fields: [
    field("dice", { type: "dice" }, { required: true }),
    field("type", { type: "text" }, { required: true }),
  ],
};

describe("optional object control", () => {
  it("opens without writing an empty object, writes once a field changes, and resets on remove or entry switch", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    selectedEntry.value = "hb:item/axe";

    const changes: unknown[] = [];
    const mount = (value: unknown) => {
      render(
        h(FieldControl as never, {
          label: "Two-handed damage",
          type: DAMAGE,
          value,
          optional: true,
          onChange: (next: unknown) => changes.push(next),
        }),
        host,
      );
    };

    try {
      mount(undefined);
      await tick();

      // Clicking "Add" reveals the fields without emitting an empty `{}` into the entry.
      const add = host.querySelector<HTMLButtonElement>("button");
      expect(add).not.toBeNull();
      add?.click();
      await tick();
      expect(changes).toEqual([]);
      const input = host.querySelector<HTMLInputElement>("input");
      expect(input).not.toBeNull();

      // Typing into a field writes the object to the entry.
      if (input) {
        input.value = "1d8";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      await tick();
      expect(changes).toEqual([{ dice: "1d8" }]);

      // Removing closes the section and clears the value.
      mount({ dice: "1d8" });
      await tick();
      host.querySelector<HTMLButtonElement>("button.studio-drop")?.click();
      await tick();
      expect(changes.at(-1)).toBeUndefined();

      // Opening the section on one entry does not leave it open on another entry.
      mount(undefined);
      await tick();
      host.querySelector<HTMLButtonElement>("button")?.click();
      await tick();
      expect(host.querySelector("fieldset")).not.toBeNull();

      selectedEntry.value = "hb:item/sword";
      mount(undefined);
      await tick();
      expect(host.querySelector("fieldset")).toBeNull();
    } finally {
      selectedEntry.value = undefined;
      render(null, host);
      host.remove();
    }
  });
});

describe("a list of ticks", () => {
  it("keeps what is ticked though the list does not offer it, when another one changes", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const changes: string[][] = [];
    render(
      h(ManyBox as never, {
        label: "Classes",
        value: ["old:class/wizard"],
        options: [{ id: "new:class/wizard", label: "Wizard" }],
        onChange: (v: string[]) => changes.push(v),
      }),
      host,
    );
    await tick();
    const boxes = [...host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    // The offered one first (not ticked), then the one the list did not know (ticked).
    expect(boxes.map((b) => b.checked)).toEqual([false, true]);
    boxes[0]?.click();
    await tick();
    expect(changes.at(-1)).toEqual(["new:class/wizard", "old:class/wizard"]);
    render(null, host);
  });
});
