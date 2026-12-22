import type { Effect } from "../../data/schema";
import { HEAVY_ARMOR_SPEED, QUIET_ARMOR } from "../../engine/equipment";
import { type Context, FEATURE_TYPES, type Source, isAsiOffer } from "./registry";
import { type MappedRules, type Rule, heldName, readRules, tail } from "./ruleParsing";
import { EXPERTISE_ID, proficiencyOf, skillOf } from "./ruleProficiencies";
import { freeCast, spellIdOf, spellLevelOf, spellListEffects } from "./ruleSpells";
import { description } from "./xml";
import { slugify } from "./xml";

/** The flags of Aurora's own program that double what a character can carry ("you count as one size larger" does). */
const DOUBLED_CAPACITY = new Set([
  "ID_INTERNAL_GRANTS_WEIGHT_CAPACITY_COUNTS_AS_LARGER",
  "ID_INTERNAL_GRANTS_WEIGHT_CAPACITY_DOUBLED",
]);

/** Proficiency in a skill, or expertise for who has it already (the 2024 Keen Mind and Observant). */
const SKILL_OR_DOUBLE = /^ID_INTERNAL_GRANTS_PROFICIENCY_SKILL_OR_DOUBLE_(.+)$/;

/**
 * What a flag of Aurora's program does, for those the program works out by itself: a book only names them, so as
 * plain flags they would be lost without a word (`corpus.flags.test.ts` lists the flags that nothing reads).
 */
export function programFlag(aid: string): Effect | undefined {
  if (DOUBLED_CAPACITY.has(aid)) return { type: "carryingCapacity", value: 2 };
  if (aid === "ID_INTERNAL_GRANTS_INITIATIVE_ADVANTAGE")
    return { type: "rollAdvantage", on: "initiative" };
  if (aid === "ID_INTERNAL_GRANTS_IGNORE_STEALTH_DISADVANTAGE")
    return { type: "flag", id: QUIET_ARMOR };
  if (aid === "ID_INTERNAL_GRANT_ARMOR_IGNORE_STRENGTH_REQUIREMENT")
    return { type: "flag", id: HEAVY_ARMOR_SPEED };
  const skill = skillOf(aid.match(SKILL_OR_DOUBLE)?.[1] ?? "");
  return skill
    ? { type: "proficiency", category: "skill", target: skill, orExpertise: true }
    : undefined;
}

/** "Advantage on Initiative rolls and Wisdom (Perception) checks.", in either order and with nothing after it. */
const ALSO_ON_SKILL =
  /advantage on (?:initiative rolls and (?:on )?\w+ \(([a-z ]+)\) checks|\w+ \(([a-z ]+)\) checks and (?:on )?initiative rolls)\./i;
/** The arcane armor of an Infiltrator: an advantage that the disadvantage of the armor cancels. */
const DAMPENED =
  /advantage on Dexterity \(Stealth\) checks\. If the armor normally imposes disadvantage on such checks/i;

/**
 * Aurora has flags for initiative and for noisy armor only; the advantage on a skill that comes in the same sentence
 * of the description is read from there.
 */
function withSkillAdvantage(known: Effect, source: Source): Effect[] {
  const text = description(source.el);
  if (known.type === "rollAdvantage") {
    const m = text.match(ALSO_ON_SKILL);
    const skill = skillOf((m?.[1] ?? m?.[2] ?? "").toUpperCase().replace(/ /g, "_"));
    return skill ? [known, { type: "rollAdvantage", on: "skill", skill }] : [known];
  }
  if (known.type === "flag" && known.id === QUIET_ARMOR && DAMPENED.test(text))
    return [{ type: "rollAdvantage", on: "skill", skill: "stealth" }];
  return [known];
}

/** A `<grant>`: what it gives goes into `mapped`. */
export function mapGrant(
  ctx: Context,
  source: Source,
  rule: Rule,
  mapped: MappedRules,
  live: boolean | undefined,
): void {
  // What holds only while something is worn (`equipped`): the app can say it of a resistance with heavy armor
  // (the Forge Domain's); anything else is left out, not given always.
  const equipped = (rule.attrs.getAttribute("equipped") ?? "").replace(/\s/g, "");
  if (equipped && !(rule.type === "Condition" && equipped === "[armor:heavy]")) {
    mapped.unsupported += 1;
  } else if (rule.type === "Proficiency") {
    const p = proficiencyOf(ctx, rule.id);
    const expertise = rule.id.match(EXPERTISE_ID);
    if (p) mapped.effects.push({ type: "proficiency", ...p });
    else if (expertise?.[1])
      mapped.effects.push({
        type: "expertise",
        skill: skillOf(expertise[1]) ?? slugify(expertise[1].replace(/_/g, " ")),
      });
    else mapped.unsupported += 1;
  } else if (rule.type === "Language") {
    // By the language's name, as the choices list it: not every id starts with ID_LANGUAGE_
    // (ID_WOTC_PHB_LANGUAGE_THIEVES_CANT, ID_MM_LANGUAGE_AQUAN).
    const language = ctx.byAid.get(rule.id);
    const slug = language
      ? slugify(language.name) || slugify(language.aid)
      : tail(rule.id, "ID_LANGUAGE_");
    if (slug) mapped.effects.push({ type: "proficiency", category: "language", target: slug });
  } else if (rule.type === "Size") {
    mapped.size = tail(rule.id, "ID_SIZE_");
  } else if (rule.type === "Vision") {
    const trait = `srd51:trait/${tail(rule.id, "ID_VISION_")}`;
    // A vision the rules of the app do not have (lesser darkvision, blindsight) is a sense
    // with a range, which the `...:range` stat of the same element gives.
    const sense = tail(rule.id, "ID_VISION_")?.replace(/^(?:lesser|superior)-?/, "");
    const ranged = readRules(source.el).some(
      (r) => r.tag === "stat" && r.name.toLowerCase() === `${sense}:range`,
    );
    if (ctx.options.index.has(trait)) mapped.effects.push({ type: "trait", id: trait });
    else if (ranged) {
      // The stat gives the sense.
    } else if (rule.id === "ID_VISION_SUPERIORDARKVISION")
      // Its 120 feet are in Aurora's own definition of it, which the files of a book do not have.
      mapped.effects.push({ type: "sense", sense: "darkvision", range: 120 });
    else mapped.unsupported += 1;
  } else if (rule.type === "Spell") {
    const spell = spellIdOf(ctx, rule.id);
    // A spell that comes at a level (the legacy of a tiefling) counts from that level.
    if (spell)
      mapped.effects.push({
        type: "grantSpell",
        spell,
        ...(rule.level !== undefined && { minLevel: rule.level }),
        ...(freeCast(source, rule, spellLevelOf(ctx, rule.id, spell)) && { free: true }),
      });
    else mapped.unsupported += 1;
  } else if (rule.type === "Dragonmark") {
    // A mark sets the flags that its own rules name, which the race tests for.
    const mark = ctx.byAid.get(rule.id);
    if (mark && live)
      for (const flag of readRules(mark.el))
        if (flag.tag === "grant" && flag.type === "Grants")
          mapped.effects.push({ type: "flag", id: heldName(ctx, flag.id) });
  } else if (rule.type === "Condition") {
    const m = rule.id.match(
      /^ID_INTERNAL_CONDITION_DAMAGE_(RESISTANCE|IMMUNITY|VULNERABILITY|VULNERAILITY)_([A-Z_]+)$/,
    );
    if (m?.[1] && m[2])
      mapped.effects.push({
        type: "defense",
        kind:
          m[1] === "RESISTANCE" ? "resistance" : m[1] === "IMMUNITY" ? "immunity" : "vulnerability",
        damage: slugify(m[2].replace(/_/g, " ")),
        ...(equipped && { when: "heavyArmor" }),
      });
    else mapped.unsupported += 1;
  } else if (rule.type === "Feat") {
    // A feat that comes with the race, background or class.
    const feat = ctx.byAid.get(rule.id)?.id;
    if (feat) mapped.effects.push({ type: "trait", id: feat });
    else mapped.unsupported += 1;
  } else if (FEATURE_TYPES.has(rule.type)) {
    const target = ctx.byAid.get(rule.id);
    if (target) mapped.grants.push({ source: target, level: rule.level });
  } else if (rule.type === "Ability Score Improvement") {
    // The increases of a 2024 background: a trait that offers the ways of taking them.
    const target = ctx.byAid.get(rule.id);
    if (target && isAsiOffer(target)) mapped.grants.push({ source: target, level: rule.level });
    else mapped.unsupported += 1;
  } else if (rule.type === "Grants") {
    const known = programFlag(rule.id);
    if (known) mapped.effects.push(...withSkillAdvantage(known, source));
    else if (live) {
      mapped.effects.push({ type: "flag", id: heldName(ctx, rule.id) });
      // The spells a Grants element adds to a list (the Genie's kind) come with it.
      const target = ctx.byAid.get(rule.id);
      if (target) mapped.effects.push(...spellListEffects(ctx, target));
    }
  } else {
    mapped.unsupported += 1;
  }
}
