import { type Context, FEATURE_TYPES, type RuleKind, type Source, ofType } from "./registry";
import { is2024 } from "./repeats";
import { mapGrant } from "./ruleGrants";
import {
  type MappedRules,
  type Rule,
  brokenRules,
  readRules,
  requirementsMet,
  selectMatches,
  translateRequirement,
} from "./ruleParsing";
import { mapSelect } from "./ruleSelects";
import { bookSchoolOf, spellListEffects } from "./ruleSpells";
import { WEAPON_ABILITIES, statReader } from "./ruleStats";
import { dicePoolAid, featureValueOf, spendsOf, usesOf, withoutDoubledUses } from "./ruleUses";

// The reading of `<rules>` is split by theme in the `rule*.ts` files beside this one; the rest of
// the importer takes what it needs of them from here.
export {
  abilityFromWord,
  castingAbilityOf,
  readRules,
  requirementsMet,
  selectMatches,
  translateRequirement,
} from "./ruleParsing";
export { proficiencyOf } from "./ruleProficiencies";
export { SCHOOLS, spellIdOf } from "./ruleSpells";

interface MapOptions {
  /** Ids that count as held when checking requirements (e.g. the class is the starting one). */
  holds?: ReadonlySet<string>;
  /** Skip the rules that depend on a level: the class importer reads those itself. */
  skipLevelled?: boolean;
  /** With `skipLevelled`: the spells that come at a level are given all the same. */
  levelledSpells?: boolean;
  /** The class being described, so `$(spellcasting:list)` knows which list to use. */
  classSlug?: string;
  /** The element is a magic item: its stats (armor class, saves...) are read as bonuses. */
  item?: boolean;
  /**
   * Keep the rules whose requirement is not met right now, wrapped in a `when` that the sheet
   * checks each time (a rule that says "unless you have a sub-race"), and set the flags that
   * `Grants` rules name. Without it a rule whose requirement fails is left out.
   */
  live?: boolean;
  idPrefix: string;
}

/**
 * The tally of one kind of rule: `stat/<name>` for a stat, `grant/<type>` or `select/<type>`
 * otherwise, and the same with `[2024] ` before it for the books of 2024, which the app does not
 * follow yet, so that they do not count among what is left to do.
 */
function ruleKindOf(ctx: Context, source: Source, rule: Rule): RuleKind {
  const name = rule.tag === "stat" ? `stat/${rule.name}` : `${rule.tag}/${rule.type}`;
  const key = is2024(source) ? `[2024] ${name}` : name;
  let kind = ctx.result.ruleKinds[key];
  if (!kind) {
    kind = { applied: 0, silent: 0, unsupported: 0, unmet: 0, examples: [], details: {} };
    ctx.result.ruleKinds[key] = kind;
  }
  return kind;
}

/** Turns an element's rules into the app's effects, and lists what it grants or offers. */
export function mapRules(ctx: Context, source: Source, options: MapOptions): MappedRules {
  const mapped: MappedRules = { effects: [], grants: [], offers: [], unsupported: 0 };
  let choiceCount = 0;
  let extraCount = 0;
  // A choice that older imports did not make has a count of its own (`extra`), so the others keep their numbers.
  const nextChoiceId = (extra?: "extra") =>
    extra ? `${options.idPrefix}-extra-${++extraCount}` : `${options.idPrefix}-${++choiceCount}`;
  const stats = statReader(source, mapped, options.item);

  const mapRule = (rule: Rule): void => {
    if (rule.tag === "stat") stats.read(rule);
    else if (rule.tag === "grant") mapGrant(ctx, source, rule, mapped, options.live);
    else mapSelect(ctx, source, rule, mapped, options.classSlug, nextChoiceId);
  };

  const note = (
    rule: Rule,
    outcome: "applied" | "silent" | "unsupported" | "unmet",
    detail = "",
  ) => {
    const kind = ruleKindOf(ctx, source, rule);
    kind[outcome] += 1;
    if (kind.examples.length < 3 && !kind.examples.includes(source.aid))
      kind.examples.push(source.aid);
    if (outcome === "unsupported" && detail) kind.details[detail] = (kind.details[detail] ?? 0) + 1;
  };

  for (const rule of readRules(source.el)) {
    const met = requirementsMet(rule.requirements, options.holds);
    if (!met && !options.live) {
      note(rule, "unmet");
      continue;
    }
    const levelledSpell = options.levelledSpells && rule.tag === "grant" && rule.type === "Spell";
    if (
      options.skipLevelled &&
      rule.level !== undefined &&
      !levelledSpell &&
      !bookSchoolOf(rule) &&
      featureValueOf(rule) === undefined
    ) {
      // A list of features to pick from at a level (the maneuvers of the 7th): offered all the same, behind its level.
      // It takes no choice id, so the ids of the other choices stay as they were.
      if (rule.tag === "select" && FEATURE_TYPES.has(rule.type))
        mapped.offers.push({
          rule,
          options: ofType(ctx, rule.type).filter((s) => selectMatches(rule.supports, s)),
        });
      continue;
    }
    const gated = options.live && rule.requirements.trim() !== "";
    const effectsFrom = mapped.effects.length;
    const grantsFrom = mapped.grants.length;
    const offersFrom = mapped.offers.length;
    const unsupportedFrom = mapped.unsupported;
    const [speed, size] = [mapped.speed, mapped.size];
    mapRule(rule);
    if (mapped.unsupported > unsupportedFrom)
      note(rule, "unsupported", rule.tag === "select" ? rule.supports : rule.id || rule.value);
    else if (
      mapped.effects.length > effectsFrom ||
      mapped.grants.length > grantsFrom ||
      mapped.offers.length > offersFrom ||
      mapped.speed !== speed ||
      mapped.size !== size
    )
      note(rule, "applied");
    else note(rule, "silent");
    if (!gated) continue;
    if (!met) {
      // Speed and size are plain numbers of the entry: a rule that fails for now does not set them.
      mapped.speed = speed;
      mapped.size = size;
    }
    // The rule holds only while its requirement does, which is checked with the sheet.
    const requires = translateRequirement(ctx, rule.requirements);
    const inner = mapped.effects.splice(effectsFrom);
    const before = mapped.effects[effectsFrom - 1];
    if (inner.length === 0) {
      // nothing to wrap
    } else if (before?.type === "when" && before.requires === requires) {
      before.effects.push(...inner); // one `when` for the rules in a row that ask the same
    } else mapped.effects.push({ type: "when", requires, effects: inner });
    for (const grant of mapped.grants.slice(grantsFrom)) grant.requires = requires;
  }
  mapped.unsupported += brokenRules(source.el);
  mapped.effects.push(...spellListEffects(ctx, source));
  // Aurora only describes these in words (or in a stat that feeds the text), so they are known by id.
  const weaponAbility = WEAPON_ABILITIES[source.aid];
  if (weaponAbility) mapped.effects.push(weaponAbility);
  stats.finish();
  if (!options.item)
    mapped.effects.push(
      ...withoutDoubledUses(mapped.effects, usesOf(source.el)),
      ...spendsOf(source.el, () => {
        const aid = dicePoolAid(source.el);
        return aid ? ctx.byAid.get(aid)?.id : undefined;
      }),
    );
  ctx.result.unsupportedRules += mapped.unsupported;
  if (mapped.unsupported > 0)
    ctx.result.unsupportedBy[source.aid] =
      (ctx.result.unsupportedBy[source.aid] ?? 0) + mapped.unsupported;
  return mapped;
}
