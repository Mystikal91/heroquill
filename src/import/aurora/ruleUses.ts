import type { Effect, FeatureTerm, SpendPool } from "../../data/schema";
import { type Rule, abilityFromWord, readRules } from "./ruleParsing";
import { slugify } from "./xml";

type EntryId = `${string}:${string}/${string}`;

/** The last words of a stat that is a number (or text) a feature shows: `breath weapon:dc`. */
const FEATURE_VALUE_NAME =
  /(?::|^.+ )(?:dc|usages?|hp|temp hp|temporary hp|damage|damage type|range|distance|value|amount|creatures|creature-count|count|dice count|dice|dice size|dice:size|die:size|num die|lift|plane|cantrip|objects|charges|attack)$/;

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
  // The size of a die that a later feature makes bigger (the Battle Master's d8, d10 with Improved
  // Combat Superiority): the values of a feature add up only within it, so it would stay a d8.
  if (DIE_SIZE.test(name) && grownElsewhere(rule.attrs, name)) return undefined;
  const value = rule.value.trim();
  return (
    termOfWord(value) ??
    (TEXT_VALUE_NAME.test(name) && /^[A-Za-z ]+$/.test(value) ? { text: value } : undefined)
  );
}

/** The name of the size of a die (`psionic power:dice size`, `superiority dice:size`). */
const DIE_SIZE = /\bdic?e[: ]size$/;

/** Whether another element of the same file has a stat of this name. */
function grownElsewhere(stat: Element, name: string): boolean {
  const own = stat.closest("element");
  return Array.from(stat.ownerDocument.getElementsByTagName("stat")).some(
    (s) => s.closest("element") !== own && (s.getAttribute("name") ?? "").toLowerCase() === name,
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

/**
 * What the `usage` of a sheet says: how many times (a number or a stat's name), for a pool of dice
 * the size of the die after a `d` (`{{psionic power:dice amount}}d{{psionic power:dice size}}`, read
 * as the number of dice), and the rest ("day" is a long rest).
 */
const USAGE_TEXT =
  /^(\d+|\{\{\s*([^{}]+?)\s*\}\})(?:\s*d\s*(?:\d+|\{\{[^{}]+\}\}))?\s*\/\s*(long rest|short rest|long or short rest|short or long rest|day)\.?$/i;

/** The stats that count what the class itself counts (rages, Wild Shape, Channel Divinity...), by the first part of their name. */
const CLASS_COUNTERS = new Set([
  "rage",
  "barbarian rage",
  "wild shape",
  "bardic inspiration",
  "channel divinity",
  "ki",
  "focus",
  "focus points",
  "sorcery points",
]);

/** The sheet's text says that a short rest gives one use back (the 2024 Soulknife and Psi Warrior: one die). */
const SHORT_REGAIN_TEXT = /\bregain (?:1|one) expended [^.]*?\bwhen you finish a short rest\b/i;

/** The `usage` of the sheet of an element, or of a part of it, in pieces (`5 Focus Points — 1/Long Rest`). */
function usageParts(el: Element): string[] {
  const sheet = el.querySelector(":scope > sheet");
  const text = [sheet, ...(sheet?.querySelectorAll("[usage]") ?? [])]
    .map((node) => node?.getAttribute("usage"))
    .find(Boolean);
  return (text ?? "")
    .split("—")
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * The limited uses a feature says it has between rests: `1/Long Rest`, a count that a stat of the
 * element gives (`{{divine sense:count}}/Long Rest`: 1 plus the Charisma modifier), or the number of
 * dice of a pool (`4d6/Long Rest`: four dice to spend). The name of a shared pool (`Ki`), a kind of
 * action or a use per turn is not a count of the feature and gives nothing: the person sets those in
 * the sheet. A count that changes with the level becomes steps (see `countTerms`).
 */
export function usesOf(el: Element): Effect[] {
  const found = usageParts(el)
    .map((part) => part.match(USAGE_TEXT))
    .find(Boolean);
  if (!found) return [];
  // "Long or short rest" comes back on the short one.
  const rest = /short|\bor\b/i.test(found[3] ?? "") ? "short" : "long";
  const description = el.querySelector(":scope > sheet > description")?.textContent ?? "";
  const shortRegain = rest === "long" && SHORT_REGAIN_TEXT.test(description);
  const effect = (
    term: FeatureTerm,
    minLevel?: number,
    min?: number,
    levelIn?: string,
  ): Effect => ({
    type: "uses",
    term,
    recharge: rest,
    ...(minLevel !== undefined && { minLevel }),
    ...(minLevel !== undefined && levelIn && { levelIn }),
    ...(min !== undefined && { min }),
    ...(shortRegain && { shortRegain: 1 }),
  });
  if (found[2] === undefined) return [effect(Number(found[1]))];
  const name = found[2].toLowerCase();
  // A subclass that restates a counter of the class (the Moon druid's `{{wild shape:uses}}`) would count it twice.
  if (CLASS_COUNTERS.has((name.split(":")[0] ?? "").replace(/-/g, " ").trim())) return [];
  const count = countTerms(el, name);
  return count
    ? count.terms.map(({ term, minLevel }) => effect(term, minLevel, count.min, count.levelIn))
    : [];
}

type CountTerms = {
  terms: { term: FeatureTerm; minLevel?: number }[];
  min?: number;
  levelIn?: string;
};

/**
 * The terms of a count that the stats of an element named `name` give, as Aurora adds them up:
 * stats without a kind of `bonus` add up, and of those with the same `bonus` only the highest counts.
 * Those that come at a level become steps that hold the whole of what comes with the levels at that
 * level (the engine adds the last step reached to the terms without a level): the 2014 Battle Master's
 * 4 dice, +1 at the 7th and +1 at the 15th give 4 and the steps 1 and 2; the 2024 one's 4, 5 at the
 * 7th and 6 at the 15th, all of the bonus `base`, give the steps 4, 5 and 6. A stat whose value is the
 * name of other stats of the element stands for those (the Soulknife of Tasha's: twice the
 * proficiency bonus). A number and a term of the same `bonus` are the term with that number as the
 * least (`min`). Nothing when a term cannot be read or a term that is not a number comes with a
 * level, or with a variant (`alt`).
 */
function countTerms(el: Element, name: string): CountTerms | undefined {
  const all = readRules(el).filter((r) => r.tag === "stat");
  const named = (n: string) => all.filter((r) => r.name.toLowerCase() === n);
  const stats = named(name);
  // `{{proficiency}}` and `{{wisdom:modifier}}` name the value itself.
  if (stats.length === 0) {
    const term = termOfWord(name);
    return term === undefined ? undefined : { terms: [{ term }] };
  }
  if (stats.some((r) => r.attrs.hasAttribute("alt"))) return undefined;
  // The level a stat comes at: its `level`, or a requirement of a level in a class (Harness Divine
  // Power: `[level:cleric:6]`). Any other requirement is not a count the sheet can tell. The steps
  // then count the level in that class (`levelIn`), not in the class that gives the feature: no
  // class gives Harness Divine Power (an optional feature), and a cleric 2 / fighter 4 has one use.
  // Steps of two classes, or of a class and of the plain `level`, are not one count.
  const levels = new Map<Rule, number | undefined>();
  const classes = new Set<string>();
  for (const r of stats) {
    const wanted = r.requirements.trim();
    const at = wanted.match(/^\[level:([^:\]]+):(\d+)\]$/);
    if (wanted && !at) return undefined;
    if (at?.[1] && r.level === undefined) classes.add(slugify(at[1]));
    levels.set(r, r.level ?? (at?.[2] ? Number(at[2]) : undefined));
  }
  if (classes.size > 1 || (classes.size === 1 && stats.some((r) => r.level !== undefined)))
    return undefined;
  const [levelIn] = classes;
  const levelOf = (r: Rule) => levels.get(r);
  const termsOf = (r: Rule): FeatureTerm[] | undefined => {
    const word = r.value.trim();
    const term = termOfWord(word);
    if (term !== undefined) return [term];
    const refs = word.toLowerCase() === name ? [] : named(word.toLowerCase());
    const plain = refs.every(
      (s) =>
        s.level === undefined &&
        !s.requirements.trim() &&
        !s.attrs.hasAttribute("bonus") &&
        !s.attrs.hasAttribute("alt"),
    );
    const terms = refs.map((s) => termOfWord(s.value.trim()));
    return refs.length > 0 && plain && terms.every((t) => t !== undefined)
      ? (terms as FeatureTerm[])
      : undefined;
  };
  const plain: FeatureTerm[] = [];
  // Numbers that come at a level, with the kind of bonus they share (none: they add up).
  const stepped: { level: number; value: number; bonus: string | undefined }[] = [];
  const groups = new Map<string, Rule[]>();
  for (const r of stats) {
    const bonus = r.attrs.getAttribute("bonus") ?? undefined;
    if (bonus !== undefined) groups.set(bonus, [...(groups.get(bonus) ?? []), r]);
    else {
      const level = levelOf(r);
      if (level === undefined) {
        const terms = termsOf(r);
        if (!terms) return undefined;
        plain.push(...terms);
        continue;
      }
      const value = termOfWord(r.value.trim());
      if (typeof value !== "number") return undefined;
      stepped.push({ level, value, bonus });
    }
  }
  let min: number | undefined;
  for (const [bonus, members] of groups) {
    const [only] = members;
    if (members.length === 1 && only && levelOf(only) === undefined) {
      const terms = only ? termsOf(only) : undefined;
      if (!terms) return undefined;
      plain.push(...terms);
      continue;
    }
    if (members.every((r) => levelOf(r) === undefined)) {
      // The highest of a number and one term that is not: the term, at least that number (Warding
      // Flare: the Wisdom modifier, at least once).
      const terms = members.map((r) => termOfWord(r.value.trim()));
      const numbers = terms.filter((t): t is number => typeof t === "number");
      const others = terms.filter((t) => typeof t !== "number");
      if (others.length === 0) plain.push(Math.max(...numbers));
      else if (others.length === 1 && others[0] !== undefined && min === undefined) {
        plain.push(others[0]);
        min = Math.max(...numbers);
      } else return undefined;
      continue;
    }
    for (const r of members) {
      const value = termOfWord(r.value.trim());
      if (typeof value !== "number") return undefined;
      stepped.push({ level: levelOf(r) ?? 1, value, bonus });
    }
  }
  // The least applies to the whole count, so only to a count of that one term.
  if (min !== undefined)
    return plain.length === 1 && stepped.length === 0
      ? { terms: plain.map((term) => ({ term })), min }
      : undefined;
  const result: { term: FeatureTerm; minLevel?: number }[] = plain.map((term) => ({ term }));
  const steps = [...new Set(stepped.map((s) => s.level))].sort((a, b) => a - b);
  let last = 0;
  for (const level of steps) {
    const reached = stepped.filter((s) => s.level <= level);
    const best = new Map<string, number>();
    let total = 0;
    for (const s of reached) {
      if (s.bonus === undefined) total += s.value;
      else best.set(s.bonus, Math.max(best.get(s.bonus) ?? Number.NEGATIVE_INFINITY, s.value));
    }
    for (const value of best.values()) total += value;
    if (total !== last) result.push({ term: total, minLevel: level });
    last = total;
  }
  return { terms: result, ...(levelIn && { levelIn }) };
}

/** The pools of the class that Aurora names in a `usage`, as the kind of resource the app has for them. */
const SPEND_POOL_NAMES: Record<string, SpendPool> = {
  ki: "ki",
  "focus point": "focus",
  "focus points": "focus",
  "channel divinity": "channelDivinity",
  "sorcery point": "sorceryPoints",
  "sorcery points": "sorceryPoints",
  "wild shape": "wildShape",
  "bardic inspiration": "bardicInspiration",
};

/**
 * The pool a feature takes points from, when its `usage` is the name of one the class has
 * (`<sheet usage="Ki">`, `usage="3 Focus Points"`): the feature then spends from that counter, as many
 * points as the number before the name says, else one; the person can change that. A range
 * (`1-5 Sorcery Points`) is one point too. A die of a subclass's own pool (`Psionic Energy Die`,
 * `Superiority Die`) is taken from the counter of the feature that holds the dice, when `diePool`
 * names its entry (see `dicePoolAid`). Any other name (Channel Arcana) gives nothing.
 */
export function spendsOf(el: Element, diePool?: () => string | undefined): Effect[] {
  const aid = el.getAttribute("id") ?? "";
  const knack = KNACKS[aid];
  if (knack) {
    const entry = diePool?.() as EntryId | undefined;
    return entry ? [{ type: "checkBoost", dice: "1d6", spends: entry, size: knack }] : [];
  }
  const known = OWN_SPENDS[aid];
  if (known) {
    const entry = known.pool ? undefined : (diePool?.() as EntryId | undefined);
    if (!known.pool && !entry) return [];
    return [
      ...(known.freeOnce ? [{ type: "uses" as const, term: 1, recharge: "long" as const }] : []),
      {
        type: "spends",
        ...(known.pool ? { pool: known.pool } : { entry }),
        own: known.freeOnce ? "first" : "too",
      },
    ];
  }
  for (const part of usageParts(el)) {
    const found = part.toLowerCase().match(/^(?:(\d+)(?:\s*-\s*\d+)?\s+)?(.+)$/);
    const name = found?.[2]?.trim() ?? "";
    const cost = found?.[1] !== undefined && !/-/.test(part) ? Number(found[1]) : 1;
    const costly = cost > 1 && cost <= 9 ? { cost } : {};
    const pool = SPEND_POOL_NAMES[name];
    if (pool) return [{ type: "spends", pool, ...costly }];
    // A Hit Die is the character's own, not a die of a pool.
    if (/^[a-z’' ]*\b(?:die|dice)$/.test(name) && !/\bhit di(?:c?e)$/.test(name)) {
      const entry = diePool?.();
      if (entry) return [{ type: "spends", entry: entry as EntryId, ...costly }];
    }
  }
  return [];
}

/**
 * Features whose own uses count as well as what they spend, which Aurora does not write: Psychic Whispers is
 * free once between long rests and takes a Psionic Energy Die after (`freeOnce`, the die of the file's pool);
 * Harness Divine Power has uses of its own and takes a Channel Divinity each time as well.
 */
const OWN_SPENDS: Record<string, { pool?: SpendPool; freeOnce?: true }> = {
  ID_WOTC_PHB24_ARCHETYPE_FEATURE_ROGUE_SOULKNIFE_PSIONIC_POWER_PSYCHIC_WHISPERS: {
    freeOnce: true,
  },
  ID_WOTC_TCOE_ARCHETYPE_FEATURE_SOULKNIFE_PSIONIC_POWER_PSYCHIC_WHISPERS: { freeOnce: true },
  ID_WOTC_TCOE_CLASS_FEATURE_CLERIC_HARNESS_DIVINE_POWER: { pool: "channelDivinity" },
  ID_WOTC_TCOE_CLASS_FEATURE_PALADIN_HARNESS_DIVINE_POWER: { pool: "channelDivinity" },
};

/**
 * Psi-Bolstered Knack: a failed check with a proficient skill or tool gets a Psionic Energy Die, spent only if
 * the check then succeeds (a `checkBoost` on the file's pool). The value is the name of the pool's die size.
 */
const KNACKS: Record<string, string> = {
  ID_WOTC_PHB24_ARCHETYPE_FEATURE_ROGUE_SOULKNIFE_PSIONIC_POWER_PSI_BOLSTERED_KNACK:
    "rogue:psionic power:dice size",
  ID_WOTC_TCOE_ARCHETYPE_FEATURE_SOULKNIFE_PSIONIC_POWER_PSI_BOLSTERED_KNACK:
    "psionic power:dice:size",
};

/** A `usage` that is a pool of dice (`{{amount}}d{{size}}/Long Rest`, `4d6/Short Rest`). */
const DICE_POOL_TEXT =
  /^(?:\d+|\{\{[^{}]+\}\})\s*d\s*(?:\d+|\{\{[^{}]+\}\})\s*\/\s*(?:long rest|short rest|long or short rest|short or long rest|day)\.?$/i;

/**
 * The Aurora id of the element of the same file whose `usage` is a pool of dice, when there is one
 * and only one besides this element: the Psionic Power of a Soulknife's file, whose dice its powers
 * spend. A file with no pool, or with several (an Unearthed Arcana with many subclasses), gives none.
 */
export function dicePoolAid(el: Element): string | undefined {
  const pools = Array.from(el.ownerDocument.getElementsByTagName("element")).filter(
    (other) => other !== el && usageParts(other).some((part) => DICE_POOL_TEXT.test(part)),
  );
  return pools.length === 1 ? (pools[0]?.getAttribute("id") ?? undefined) : undefined;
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
