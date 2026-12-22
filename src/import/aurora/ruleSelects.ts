import { ABILITIES, type Ability } from "../../data/schema";
import { type Context, FEATURE_TYPES, type Source, isAsiOffer, ofType } from "./registry";
import {
  type MappedRules,
  type Rule,
  abilityFromWord,
  castingAbilityOf,
  readRules,
  selectMatches,
} from "./ruleParsing";
import {
  ALL_SKILLS,
  allLanguages,
  classSkills,
  groupedProficiencies,
  proficiencyOf,
  skillExpertise,
  taggedProficiencies,
  weaponsByCategory,
} from "./ruleProficiencies";
import { bookSchoolOf, freeCast, selectLevel, spellChoices } from "./ruleSpells";

/**
 * The abilities a select offers when its options only name the ability to cast with (they hold no rules: the spells
 * are the selecting element's). Undefined for any other select.
 */
function castingAbilityChoice(ctx: Context, rule: Rule): Ability[] | undefined {
  const options = ofType(ctx, rule.type).filter((s) => selectMatches(rule.supports, s));
  // An option that also gives something (the free cast once a day of Strixhaven Initiate, as its sheet's usage) stays
  // a trait to pick, as before.
  const abilities = options.map((s) =>
    readRules(s.el).length === 0 &&
    !s.el.querySelector(":scope > sheet[usage], :scope > sheet [usage]")
      ? castingAbilityOf(s)
      : undefined,
  );
  if (abilities.length === 0 || abilities.some((a) => a === undefined)) return undefined;
  return [...new Set(abilities as Ability[])];
}

/**
 * A spell picked from the list of the casting that this very feature gives (the Artificer's cantrips): the tables of
 * the class or the subclass count it. It keeps its number among the choices, so the others keep theirs.
 */
const ofOwnCasting = (source: Source, rule: Rule): boolean =>
  (source.type === "Class Feature" || source.type === "Archetype Feature") &&
  rule.supports.includes("$(spellcasting:list)") &&
  Array.from(source.el.querySelectorAll(":scope > spellcasting")).some(
    (casting) => casting.getAttribute("extend") !== "true",
  );

/** A `<select>`: a choice of the sheet, or an offer of elements, goes into `mapped`. */
export function mapSelect(
  ctx: Context,
  source: Source,
  rule: Rule,
  mapped: MappedRules,
  classSlug: string | undefined,
  nextChoiceId: (extra?: "extra") => string,
): void {
  if (rule.type === "Language") {
    mapped.effects.push({
      type: "choice",
      id: nextChoiceId(),
      choose: rule.number,
      grants: "language",
      from: allLanguages(ctx),
    });
  } else if (rule.type === "Proficiency" && skillExpertise(rule.supports)) {
    // Expertise, not a proficiency: "Skill Expertise" (the 2024 rogue, bard, ranger, Skill Expert) or a list of
    // the internal expertise elements (the 2024 wizard's Scholar). The engine offers only skills the
    // character is proficient in.
    mapped.effects.push({
      type: "choice",
      id: nextChoiceId(),
      choose: rule.number,
      grants: "expertise",
      from: skillExpertise(rule.supports) as string[],
    });
  } else if (rule.type === "Proficiency" && weaponsByCategory(ctx, rule.supports)?.length) {
    // Older imports did not make this choice: a number of its own.
    mapped.effects.push({
      type: "choice",
      id: nextChoiceId("extra"),
      choose: rule.number,
      grants: "proficiency",
      from: weaponsByCategory(ctx, rule.supports) as string[],
    });
  } else if (rule.type === "Proficiency") {
    const listed = rule.supports.split(/\s*[,|]+\s*/).filter((t) => t.startsWith("ID_"));
    const from =
      listed.length > 0
        ? listed
            .map((aid) => proficiencyOf(ctx, aid))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
            .map((p) => `${p.category}:${p.target}`)
        : (groupedProficiencies(rule.supports) ??
          classSkills(ctx, source, rule.supports) ??
          (/skill/i.test(rule.supports)
            ? ALL_SKILLS.map((s) => `skill:${s}`)
            : taggedProficiencies(ctx, rule.supports)));
    if (from.length > 0)
      mapped.effects.push({
        type: "choice",
        id: nextChoiceId(),
        choose: rule.number,
        grants: "proficiency",
        from,
      });
    else mapped.unsupported += 1;
  } else if (bookSchoolOf(rule)) {
    // Free spells of a school for the spellbook, more at the levels that bring new slots: the class list does it.
    mapped.effects.push({
      type: "spellbookSchool",
      school: bookSchoolOf(rule) as string,
      count: rule.number,
      ...(rule.level !== undefined && { level: rule.level }),
    });
  } else if (rule.type === "Spell") {
    // The class whose list it is: the one being read, or the one the select names.
    const list = classSlug?.replace(/-/g, " ") ?? rule.attrs.getAttribute("spellcasting") ?? "";
    const own = ofOwnCasting(source, rule);
    const noList = !list && rule.supports.includes("$(spellcasting:list)");
    const from = own || noList ? [] : (spellChoices(ctx, rule.supports, list) ?? []);
    // Spells that are not in these files, only in the app: alone they may be too few to pick from.
    const listed = rule.supports.match(/\bID_[A-Z0-9_]+/g) ?? [];
    const extra = listed.length > 0 && !listed.some((aid) => ctx.byAid.get(aid)?.id);
    // It takes its number among the choices, as it did when it was offered, so the others keep theirs.
    if ((own || noList) && rule.level === undefined && !rule.supports.includes(":slots)"))
      nextChoiceId();
    if (own) {
      // The tables of the casting count it.
    } else if (from.length >= (extra ? rule.number : 1) && rule.level === undefined)
      mapped.effects.push({
        type: "choice",
        id: nextChoiceId(extra ? "extra" : undefined),
        choose: rule.number,
        grants: "spell",
        from,
        ...(freeCast(source, rule, selectLevel(rule.supports)) && { free: true }),
      });
    else if (rule.level === undefined) mapped.unsupported += 1;
  } else if (rule.type === "Feat" && !rule.optional) {
    // "One feat of your choice": every feat, or the ones the select asks for.
    const listed = rule.supports
      ? ofType(ctx, "Feat")
          .filter((s) => s.id && selectMatches(rule.supports, s))
          .map((s) => s.id as string)
      : [];
    if (!rule.supports || listed.length > 0)
      mapped.effects.push({
        type: "choice",
        id: nextChoiceId(),
        choose: rule.number,
        grants: "feat",
        from: listed,
      });
    else mapped.unsupported += 1;
  } else if (
    rule.type === "Ability Score Improvement" &&
    (/Custom Ability Score Improvement Option/i.test(rule.supports) ||
      ofType(ctx, rule.type).some((s) => isAsiOffer(s) && selectMatches(rule.supports, s)))
  ) {
    // "+2 and +1, or +1 three times": two entries to choose from, each with its own picks.
    const list = ofType(ctx, rule.type).filter(
      (s) => isAsiOffer(s) && selectMatches(rule.supports, s),
    );
    mapped.offers.push({ rule, options: list });
  } else if (rule.type === "Ability Score Improvement") {
    // The 2014 books name each ability (`ID_PHB_FEAT_ASI_STRENGTH`); the 2024 ones an internal +1 of a feat
    // (`ID_INTERNAL_ABILITY_SCORE_IMPROVEMENT_FEAT_STRENGTH`), or all six by their tag.
    const abilities = [
      ...rule.supports.matchAll(/(?:ASI|ABILITY_SCORE_IMPROVEMENT_FEAT)_([A-Z]+)/g),
    ]
      .map((m) => abilityFromWord(m[1] ?? ""))
      .filter((a): a is Ability => Boolean(a));
    // Tasha's customised origins: "one ability score of your choice increases by 2"; a 2024 feat's "one of your
    // choice increases by 1". Two of them (the 2024 Ability Score Improvement feat) may also be one ability by 2,
    // which a choice cannot say: that is left out, as before.
    const custom =
      rule.supports.match(/Custom Ability Score Increase\s*(\d+)/i) ??
      (/^Feat Ability Score Increase$/i.test(rule.supports.trim()) && rule.number === 1
        ? ["", "1"]
        : null);
    // The increases a 2024 background offers say how much in their ids (`..._CONSTITUTION_INCREASE_2`).
    const named = rule.supports.match(/_INCREASE_(\d+)\b/);
    if (abilities.length > 0 || custom)
      mapped.effects.push({
        type: "choice",
        id: nextChoiceId(),
        choose: rule.number,
        grants: "abilityBonus",
        from: abilities.length > 0 ? abilities : [...ABILITIES],
        value: custom ? Number(custom[1]) : named ? Number(named[1]) : 1,
      });
    else if (/^(?:Ability Score Improvement\s*,\s*Class|Feat)$/i.test(rule.supports.trim())) {
      // The increase of a class at its levels, or a feat in its place: the app offers them itself.
    } else mapped.unsupported += 1;
  } else if (FEATURE_TYPES.has(rule.type) && castingAbilityChoice(ctx, rule)) {
    // "Intelligence, Wisdom or Charisma" as elements with nothing but their words: the ability the spells of this
    // element are cast with, a choice of the element itself, so it goes with them. It stays an offer, in its place
    // among the others, so the offers after it keep their numbers (and the picks saved with them).
    const list = ofType(ctx, rule.type).filter((s) => selectMatches(rule.supports, s));
    mapped.offers.push({ rule, options: list, castWith: castingAbilityChoice(ctx, rule) });
  } else if (rule.type === "Background Feature" && rule.optional) {
    // "Variant Feature", `optional="true"`: the person may leave it empty. The optional features it
    // would list are already in the optional rules of the build screen (`data.backgroundFeature`),
    // so a choice here would stay to be made forever and show the same thing twice.
  } else if (
    FEATURE_TYPES.has(rule.type) ||
    rule.type === "Archetype" ||
    rule.type === "Sub Race"
  ) {
    // A feature that stands in for one background's own is an option of it, not something to pick here.
    const list = ofType(ctx, rule.type).filter(
      (s) => s.pickedAs !== "option" && selectMatches(rule.supports, s),
    );
    mapped.offers.push({ rule, options: list });
  } else if (rule.type === "List") {
    // Personality tables of a background: read by the background importer.
  } else if (!rule.optional) {
    mapped.unsupported += 1;
  }
}
