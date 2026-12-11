// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findBrokenReferences, parsePack } from "../../data/schema";
import { srd51Index, srd51Packs } from "../../test/srd51";
import { loadSrd52Pack } from "../../test/srd52";
import { DIR, available, nameOf, readElements } from "./corpusSuite";
import { parseAurora } from "./index";

/**
 * The creatures of the 2024 and 2025 books (the Monster Manual's companions) are the 2024 SRD's creatures, which the
 * app hands to the importer as a list of ids: the 2014 SRD's creature of the same name has other numbers.
 */
describe.skipIf(!available)("the companions of the 2024 and 2025 books", () => {
  it("are the 2024 SRD's creatures, and the 2014 books' stay the 2014 SRD's", () => {
    const monsters = loadSrd52Pack("monsters");
    const names = JSON.parse(readFileSync("locales/en/srd52/monsters.json", "utf8")) as Record<
      string,
      string
    >;
    const base = nameOf();
    const result = parseAurora(readElements(DIR), {
      packId: "imp1",
      index: srd51Index,
      nameOf: (id) =>
        id.startsWith("srd52:monster/") ? (names[`${id.split("/")[1]}.name`] ?? id) : base(id),
      monsters2024: monsters.entries.map((e) => e.id),
    });
    const twins = Object.entries(result.existing).filter(([, id]) => id.startsWith("srd52:"));
    // Every companion of the Monster Manual (2025) that the 2024 SRD has.
    expect(twins.length).toBeGreaterThanOrEqual(27);
    // The four the 2014 SRD does not have (familiars of the 2024 book) stay entries of the pack, with their uses.
    for (const aid of [
      "ID_WOTC_MM25_COMPANION_PIRANHA",
      "ID_WOTC_MM25_COMPANION_SEAHORSE",
      "ID_WOTC_MM25_COMPANION_VENOMOUS_SNAKE",
    ])
      expect(result.existing[aid]).toBeUndefined();
    expect(result.existing.ID_WOTC_MM25_COMPANION_BADGER).toBe("srd52:monster/badger");
    expect(result.existing.ID_WOTC_PHB_COMPANION_APE).toBe("srd51:monster/ape");
    for (const [aid] of twins) expect(aid).toMatch(/2[45]_|MM25/);
    // What the pack refers to is there: the 2024 SRD's monsters, which the app loads with the 2014 ones.
    const pack = parsePack({
      manifest: { id: "imp1", ruleset: "custom", version: "1", license: "x", attribution: "x" },
      entries: result.entries,
    });
    expect(findBrokenReferences([pack, ...srd51Packs, monsters])).toEqual([]);
  }, 120_000);
});
