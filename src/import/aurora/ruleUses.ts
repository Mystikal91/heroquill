import type { Effect, FeatureTerm, SpendPool } from "../../data/schema";
import { type Rule, abilityFromWord, readRules } from "./ruleParsing";
import { slugify } from "./xml";

/** The last words of a stat that is a number (or text) a feature shows: `breath weapon:dc`. */
const FEATURE_VALUE_NAME =
  /(?::|^.+ )(?:dc|usages?|hp|temp hp|temporary hp|damage|damage type|range|distance|value|amount|creatures|creature-count|count|dice count|dice|num die|lift|plane|cantrip|objects|charges|attack)$/;

/** Names whose value is a word (a damage type, a plane), not a number. */
const TEXT_VALUE_NAME = /(?:damage type|plane|cantrip)$/;

/**
 * What a stat that a feature shows is made of: a number, the proficiency bonus, the level (in a
 * class), the modifier or score of an ability, or text for a damage type. Nothing for a stat
 * that the sheet works out by itself or that depends on more than that.
 */
export function featureValueOf(rule: Rule): FeatureTerm | undefined {
  const name = rule.name.toLowerCase();
  if (rule.tag !== "stat" || !FEATURE_VALUE_NAME.test(name) || name.startsWith("spellcasting:"))
    return undefined;
  // A value that depends on what is worn or on a variant of an item is not one number.
  if (rule.attrs.hasAttribute("equipped") || rule.attrs.hasAttribute("alt")) return undefined;
  const value = rule.value.trim();
  return (
    termOfWord(value) ??
    (TEXT_VALUE_NAME.test(name) && /^[A-Za-z ]+$/.test(value) ? { text: value } : undefined)
  );
}

/** A number, the proficiency bonus, a level, or the modifier or score of an ability. */
function termOfWord(value: string): FeatureTerm | undefined {
  if (/^-?\d+$/.test(value)) return Number(value);
  const word = value.toLowerCase();
  if (word === "proficiency") return { of: "proficiency" };
  if (word === "level") return { of: "level" };
  const level = word.match(/^level:([a-z ]+)$/);
  if (level?.[1]) return { classLevel: slugify(level[1]) };
  const ability = word.match(/^([a-z]+):(modifier|score)$/);
  const which = abilityFromWord(ability?.[1] ?? "");
  if (ability && which) return ability[2] === "score" ? { score: which } : { mod: which };
  return undefined;
}

/** What the `usage` of a sheet says: how many times (a number or a stat's name) and the rest ("day" is a long rest). */
const USAGE_TEXT =
  /^(\d+|\{\{\s*([^{}]+?)\s*\}\})\s*\/\s*(long rest|short rest|long or short rest|short or long rest|day)\.?$/i;

/**
 * The limited uses a feature says it has between rests: `1/Long Rest`, or a count that a stat of
 * the element gives (`{{divine sense:count}}/Long Rest`: 1 plus the Charisma modifier). The name of
 * a shared pool (`Ki`), a kind of action or a use per turn is not a count of the feature and gives
 * nothing, and neither does a count that changes with the level (the stats add up there, and the
 * sheet cannot tell a step from a total): the person sets those in the sheet.
 */
export function usesOf(el: Element): Effect[] {
  const sheet = el.querySelector(":scope > sheet");
  const text = [sheet, ...(sheet?.querySelectorAll("[usage]") ?? [])]
    .map((node) => node?.getAttribute("usage"))
    .find(Boolean);
  const found = text?.trim().match(USAGE_TEXT);
  if (!found) return [];
  // "Long or short rest" comes back on the short one.
  const rest = /short|\bor\b/i.test(found[3] ?? "") ? "short" : "long";
  const effect = (term: FeatureTerm): Effect => ({ type: "uses", term, recharge: rest });
  if (found[2] === undefined) return [effect(Number(found[1]))];
  const name = found[2].toLowerCase();
  const stats = readRules(el).filter((r) => r.tag === "stat" && r.name.toLowerCase() === name);
  if (stats.length > 0) {
    if (stats.some((r) => r.level !== undefined || r.attrs.hasAttribute("alt"))) return [];
    const terms = stats.map((r) => termOfWord(r.value.trim()));
    return terms.every((t) => t !== undefined) ? terms.map((t) => effect(t as FeatureTerm)) : [];
  }
  // `{{proficiency}}` and `{{wisdom:modifier}}` name the value itself.
  const term = termOfWord(name);
  return term === undefined ? [] : [effect(term)];
}

/** The pools of the class that Aurora names in a `usage`, as the kind of resource the app has for them. */
const SPEND_POOL_NAMES: Record<string, SpendPool> = {
  ki: "ki",
  "channel divinity": "channelDivinity",
  "sorcery point": "sorceryPoints",
  "sorcery points": "sorceryPoints",
  "wild shape": "wildShape",
  "bardic inspiration": "bardicInspiration",
};

/**
 * The pool a feature takes points from, when its `usage` is the name of one the class has
 * (`<sheet usage="Ki">`): the feature then spends from that counter. Aurora does not say how many,
 * and the text is not read for it, so it takes one; the person can change that. A pool the app does
 * not have (Superiority Die, Channel Arcana) gives nothing.
 */
export function spendsOf(el: Element): Effect[] {
  const sheet = el.querySelector(":scope > sheet");
  const text = [sheet, ...(sheet?.querySelectorAll("[usage]") ?? [])]
    .map((node) => node?.getAttribute("usage"))
    .find(Boolean);
  const pool = text ? SPEND_POOL_NAMES[text.trim().toLowerCase()] : undefined;
  return pool ? [{ type: "spends", pool }] : [];
}

/**
 * A trait that gives a spell to cast once between rests often says it in a `usage` too (`1/Long Rest`).
 * The spell already has its own counter (`deriveFreeSpells`), so the feature's would count the same use
 * twice. When the usage is one use and the element has a free spell or a free spell choice, the counter of
 * the spell stays, with the rest the usage names, and the feature's own is dropped. Any other count (two
 * uses, the proficiency bonus) is not about the spell alone and is kept.
 */
export function withoutDoubledUses(effects: Effect[], uses: Effect[]): Effect[] {
  const [only] = uses;
  if (uses.length !== 1 || only?.type !== "uses" || only.term !== 1) return uses;
  const free: ({ rest?: "short" | "long" | undefined } & Effect)[] = [];
  const collect = (list: Effect[]) => {
    for (const e of list) {
      if (e.type === "when") collect(e.effects);
      else if ((e.type === "grantSpell" || e.type === "choice") && e.free === true) free.push(e);
    }
  };
  collect(effects);
  if (free.length === 0) return uses;
  for (const e of free) if (only.recharge === "short") e.rest = "short";
  return [];
}
