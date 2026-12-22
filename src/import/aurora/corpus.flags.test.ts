// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { DIR, available, readElements } from "./corpusSuite";
import { programFlag } from "./ruleGrants";

/**
 * The flags that Aurora's program works out by itself: the books only name them (`grant type="Grants"`), so the
 * importer keeps them as flags that no rule asks for and what they do is lost without being counted anywhere.
 * Each one must be read by `programFlag` or be here, with the reason. A new one in the books fails the test.
 */
const NOT_READ: [flag: RegExp, why: string][] = [
  [/_GRANTS_INITIATIVE_ADVANTAGE$/, "to do: the app has no effect for an advantage on initiative"],
  [
    /_GRANTS_IGNORE_STEALTH_DISADVANTAGE$/,
    "to do: the app has no effect for it (mithral armor, the Armorer's Infiltrator)",
  ],
  [/_GRANTS_STEALTH_DISADVANTAGE$/, "read from the setters of the armor"],
  [/_GRANTS_PROFICIENCY_SKILL_[A-Z]+_DOUBLE$/, "the inner half of SKILL_OR_DOUBLE, which is read"],
  [/_GRANTS_WEAPON_MASTERY_FEATURE$/, "the classes of the SRD have their mastery choices"],
  [/_GRANTS_ABILITY_SCORE_MAXIMUM_OVER_20$/, "a setting of Aurora's program"],
  [
    /_(?:GRANTS_RITUAL_CASTER|RITUAL_CASTING)$/,
    "ritual casting: the class says it, the feat in its text",
  ],
  [/_MULTICLASS_SPELLCASTING_SLOTS_\w+$/, "read from the spellcasting of the class"],
  [/_GRANT_RACE_\w+$/, "names the species, which the entry is"],
];

describe.skipIf(!available)("the flags of Aurora's program", () => {
  it("are read, or known not to be", () => {
    const text = readElements(DIR).join("\n");
    const asked = new Set<string>();
    // What a rule or an element asks to be held.
    for (const m of text.matchAll(
      /requirements="([^"]*)"|<requirements>([^<]*)<|equipped="([^"]*)"/g,
    ))
      for (const id of (m[1] ?? m[2] ?? m[3] ?? "").match(/ID_\w+/g) ?? []) asked.add(id);
    const granted = new Set<string>();
    for (const m of text.matchAll(/<grant\b[^>]*>/g)) {
      const id = m[0].match(/\bid="(ID_INTERNAL_\w+)"/)?.[1];
      if (id && /\btype="Grants"/.test(m[0])) granted.add(id);
    }
    expect(granted.size).toBeGreaterThan(50);
    const lost = [...granted].filter(
      (id) => !asked.has(id) && !programFlag(id) && !NOT_READ.some(([known]) => known.test(id)),
    );
    expect(lost.sort()).toEqual([]);
    // What is no longer in the books, or is read by now, leaves the list.
    const idle = NOT_READ.filter(
      ([known]) => ![...granted].some((id) => known.test(id) && !programFlag(id)),
    );
    expect(idle.map(([known]) => String(known))).toEqual([]);
  });
});
