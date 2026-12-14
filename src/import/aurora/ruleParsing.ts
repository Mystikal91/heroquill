import { ABILITIES, type Ability, type Effect } from "../../data/schema";
import { evaluateRequirements } from "../../engine/requirements";
import { type Context, type Source, elementTags } from "./registry";
import { clean, slugify } from "./xml";

/** The `<rules>` of an element, as plain data. */
export interface Rule {
  tag: "grant" | "select" | "stat";
  type: string;
  id: string;
  name: string;
  supports: string;
  number: number;
  level: number | undefined;
  value: string;
  requirements: string;
  optional: boolean;
  /** `<item>` children of a list select (personality traits and the like). */
  items: string[];
  attrs: Element;
}

/** A rule whose level or number is not one the app can hold (`level=""`, `number="-1"`): it is left out. */
const isBroken = (rule: Element): boolean =>
  (rule.hasAttribute("level") && !(Number.parseInt(rule.getAttribute("level") ?? "", 10) >= 0)) ||
  Number.parseInt(rule.getAttribute("number") ?? "", 10) < 0;

const ruleElements = (el: Element): Element[] =>
  Array.from(el.querySelector(":scope > rules")?.children ?? []).filter(
    (c) => c.tagName === "grant" || c.tagName === "select" || c.tagName === "stat",
  );

/** How many rules of an element are left out because they are written wrong. */
export const brokenRules = (el: Element): number => ruleElements(el).filter(isBroken).length;

export function readRules(el: Element): Rule[] {
  return ruleElements(el)
    .filter((c) => !isBroken(c))
    .map((c) => ({
      tag: c.tagName as Rule["tag"],
      type: c.getAttribute("type") ?? "",
      id: c.getAttribute("id") ?? "",
      name: c.getAttribute("name") ?? "",
      supports: c.getAttribute("supports") ?? "",
      number: Number.parseInt(c.getAttribute("number") ?? "1", 10) || 1,
      level: c.hasAttribute("level")
        ? Number.parseInt(c.getAttribute("level") ?? "", 10)
        : undefined,
      value: c.getAttribute("value") ?? "",
      requirements: c.getAttribute("requirements") ?? "",
      optional: c.getAttribute("optional") === "true",
      items: Array.from(c.querySelectorAll("item")).map((i) => clean(i.textContent)),
      attrs: c,
    }));
}

/**
 * Whether a rule applies in the plain case: nothing optional is chosen. A requirement written as
 * `!SOMETHING` holds, a bare `SOMETHING` does not, unless it is one of the ids in `holds`.
 * Commas and `&&` mean "and", `||` means "or", brackets group, and `!` negates a word or a whole group:
 * `!(A||B)` holds when neither is held.
 */
export function requirementsMet(
  requirements: string,
  holds: ReadonlySet<string> = new Set(),
): boolean {
  return evaluateRequirements(requirements, (word) => holds.has(word));
}

const ABILITY_BY_NAME: Record<string, Ability> = {
  strength: "str",
  dexterity: "dex",
  constitution: "con",
  intelligence: "int",
  wisdom: "wis",
  charisma: "cha",
};

export const abilityFromWord = (word: string): Ability | undefined =>
  ABILITY_BY_NAME[word.toLowerCase()] ?? ABILITIES.find((a) => a === word.toLowerCase());

/**
 * The ability that an element stands for when a feat or trait lets the person pick the one it casts with: an element
 * named after an ability, its id ending in it, that says so ("Wisdom": "Your spellcasting ability for this feat's
 * spells is Wisdom", the options of the 2024 Magic Initiate and of the elven lineages).
 */
export function castingAbilityOf(source: Source): Ability | undefined {
  const ability = abilityFromWord(source.name);
  if (!ability || !source.aid.endsWith(`_${source.name.toUpperCase()}`)) return undefined;
  return /spellcasting ability/i.test(source.el.textContent ?? "") ? ability : undefined;
}

/** `selectMatches("Fighting Style, Fighter", option)`: does an option fit what a select offers? */
export function selectMatches(expression: string, option: Source): boolean {
  const tags = elementTags(option).map((t) => t.toLowerCase());
  const parts = expression
    .split(/,|&&/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  const has = (alt: string) => alt === option.aid.toLowerCase() || tags.includes(alt);
  return parts.every((part) => {
    // `!TCOE Base` asks for options that do not carry the tag.
    if (part.startsWith("!")) return !has(part.slice(1).trim().toLowerCase());
    // `(Battle Master||PHB24 Battle Master)`: the parentheses only group the alternatives.
    return part
      .replace(/^\((.*)\)$/, "$1")
      .split(/\|\|?/)
      .map((alt) => alt.trim().toLowerCase())
      .some(has);
  });
}

/** The words after the last underscore-separated prefix: `ID_LANGUAGE_COMMON` gives `common`. */
export const tail = (id: string, prefix: string): string =>
  slugify(id.replace(prefix, "").replace(/_/g, " "));

export interface MappedRules {
  effects: Effect[];
  /** Granted elements, with the class level they come at (undefined: right away). */
  grants: { source: Source; level: number | undefined; requires?: string }[];
  /** Selects that offer elements (features, traits, archetypes), with the options they offer. */
  offers: { rule: Rule; options: Source[]; castWith?: Ability[] | undefined }[];
  speed?: number | undefined;
  size?: string | undefined;
  /** Rules that were read but that the app cannot apply. */
  unsupported: number;
}

/**
 * How an Aurora id is known to a `when`: an element is held by the id it has here, anything
 * else (a flag only some `Grants` rule sets) by its own name.
 */
export const heldName = (ctx: Context, aid: string): string => ctx.byAid.get(aid)?.id ?? aid;

/** A requirement with its words renamed to what the app holds. */
export function translateRequirement(ctx: Context, requirements: string): string {
  return requirements.replace(/[A-Za-z][A-Za-z0-9_]*/g, (word) =>
    word.startsWith("ID_") ? heldName(ctx, word) : word,
  );
}
