import type { Effect, Entry } from "../data/schema";
import { offeredIn } from "./rulesets";

/**
 * The languages of a 2024 character (Player's Handbook 2024, step 2, and SRD 5.2.1): every character knows Common
 * and two languages of the Standard Languages table, whatever the species. The SRD 5.2.1 species give none, so the
 * rule is an entry of its own, as the house rule's feat is, and its choice is stored under `srd52:rule/languages/standard`.
 */
export const ORIGIN_LANGUAGES_SOURCE = "srd52:rule/languages";

/** Whether some effect, also inside a `when`, gives a language or a choice of one. */
function speaks(effects: readonly Effect[]): boolean {
  return effects.some(
    (e) =>
      (e.type === "proficiency" && e.category === "language") ||
      (e.type === "choice" && e.grants === "language") ||
      (e.type === "when" && speaks(e.effects)),
  );
}

/**
 * The entry of the rule, for a 2024 character, or undefined when it does not apply. A species or sub-species that
 * gives languages of its own keeps them in place of the rule: the 2024 races of an Aurora book already write it
 * (Common and two Standard languages), and a 2014 race taken by a 2024 character comes with its own.
 */
export function originLanguagesEntry(
  ruleset: string,
  index: ReadonlyMap<string, Entry>,
  people: readonly Entry[],
): Entry | undefined {
  if (ruleset !== "srd52") return undefined;
  if (people.some((e) => speaks(e.effects))) return undefined;
  // The table of the 2024 rules, not the Standard languages of a setting book (Dragonlance's Kenderspeak, Ravnica's
  // Loxodon): those come with a species or are given by the DM. A pack entry written for 2024 counts.
  const standard = new Set<string>();
  for (const e of index.values())
    if (
      e.kind === "language" &&
      e.data.type === "standard" &&
      offeredIn(e, ruleset) &&
      (e.id.startsWith(`${ruleset}:`) || e.data.ruleset === ruleset)
    )
      standard.add((e.id.split("/")[1] ?? e.id).replace(/-\d+$/, ""));
  standard.delete("common");
  return {
    id: ORIGIN_LANGUAGES_SOURCE,
    kind: "option",
    effects: [
      { type: "proficiency", category: "language", target: "common" },
      { type: "choice", id: "standard", choose: 2, grants: "language", from: [...standard] },
    ],
    data: {},
  };
}
