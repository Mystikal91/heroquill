import { describe, expect, it } from "vitest";
import items51 from "../../data/srd51/items.json";
import items52 from "../../data/srd52/items.json";

type Item = { id: string; data: { weapon?: { proficiency: string[] } } };
const kinds = (items: unknown) =>
  new Map(
    (items as Item[]).flatMap((e) =>
      e.data.weapon ? [[e.id.split("/")[1] ?? "", e.data.weapon.proficiency] as const] : [],
    ),
  );

describe("the proficiency with one kind of weapon", () => {
  it("is known to the weapons of 2024 by the names of 2014", () => {
    // A pack written for 2014 gives them (`weapon:battleaxes`), and a 2024 character can take it.
    const [old, now] = [kinds(items51.entries), kinds(items52.entries)];
    const renamed: Record<string, string> = {
      "crossbow-light": "light-crossbow",
      "crossbow-heavy": "heavy-crossbow",
      "crossbow-hand": "hand-crossbow",
    };
    expect(old.size).toBeGreaterThan(30);
    // The net is not a weapon in 2024.
    for (const [slug, keys] of old)
      if (slug !== "net") expect(now.get(renamed[slug] ?? slug), slug).toEqual(keys);
  });
});
