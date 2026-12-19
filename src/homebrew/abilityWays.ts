import type { Effect, Entry } from "../data/schema";

type Index = ReadonlyMap<string, Entry>;

/** Whether the effects hold an ability increase of the 2024 rules, also behind a requirement. */
export const hasAbilityIncrease = (effects: readonly Effect[]): boolean =>
  effects.some(
    (e) => e.type === "abilityIncrease" || (e.type === "when" && hasAbilityIncrease(e.effects)),
  );

/** Whether the effects are one way of taking an ability increase: +2 and +1, or +1 to three abilities. */
function isWay(effects: readonly Effect[]): boolean {
  const raised = effects.flatMap((e) =>
    e.type === "abilityBonus" && e.value === 1 && !e.max ? [e.ability] : [],
  );
  if (effects.length === 3) return new Set(raised).size === 3;
  const picks = effects.flatMap((e) =>
    e.type === "choice" && e.grants === "abilityBonus" ? [`${e.choose}x${e.value ?? 1}`] : [],
  );
  if (picks.length !== effects.length) return false;
  return ["1x1 1x2", "3x1"].includes(picks.sort().join(" "));
}

/**
 * Whether a trait is only a support of an ability increase: a way of taking it, or the choice between the ways
 * ("Strength, Dexterity, Constitution" in Aurora). The backgrounds of the 2024 SRD and of Aurora are made with them,
 * and there are as many with one name as there are groups of abilities.
 */
export function isAbilityWay(entry: Entry | undefined, index: Index): boolean {
  if (entry?.kind !== "trait") return false;
  if (isWay(entry.effects)) return true;
  const [only, ...more] = entry.effects;
  return (
    more.length === 0 &&
    only?.type === "choice" &&
    only.grants === "trait" &&
    only.from.length > 0 &&
    only.from.every((id) => isWay(index.get(id)?.effects ?? []))
  );
}

/**
 * The options of a menu of the Studio without those supports: the `abilityIncrease` effect says the same with boxes to
 * tick. The ones the person wrote in the open pack stay.
 */
export function withoutAbilityWays<T extends { id: string }>(
  options: T[],
  index: Index,
  ownPack: string | undefined,
): T[] {
  return options.filter(
    (o) => o.id.split(":")[0] === ownPack || !isAbilityWay(index.get(o.id), index),
  );
}
