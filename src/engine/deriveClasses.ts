import { classData, subclassData } from "../data/progression";
import type { Ability, Effect, Entry } from "../data/schema";
import type { Character } from "./character";
import type { SourcedEffect } from "./choices";
import type { AbilityResult, PackIndex, SpellcastingResult } from "./derive";
import type { HouseRules } from "./houseRules";
import { type CasterInput, casterKind, slotPools, unmetPrerequisites } from "./multiclass";
import { OVERRIDE, numberOverride } from "./overrides";
import { type ClassFact, type ClassResource, type ExtraDamage, classResources } from "./resources";
import { ownedBy, subclassOf } from "./rulesets";
import { deriveSpellLists } from "./spells";
import { subclassDataOn, subclassReached } from "./subclass";
import { withSubclassCasting } from "./subclassCasting";
import { type Warning, warn } from "./warnings";

/** A class the character has, with its entry (undefined when its pack is gone). */
export interface ClassEntry {
  cl: Character["classes"][number];
  entry: Entry | undefined;
}

/** An entry by its id, warning when the packs do not have it. */
export function lookup(index: PackIndex, id: string, warnings: Warning[]): Entry | undefined {
  const entry = index.get(id);
  if (!entry) warn(warnings, "unknownEntry", { id });
  return entry;
}

/** A feature that offers more picks as the class grows takes the number from the class table. */
function sizeChoices(feature: Entry, table: Record<string, unknown> | undefined): Entry {
  if (!feature.effects.some((e) => e.type === "choice" && e.chooseBy)) return feature;
  const effects = feature.effects.flatMap((e) => {
    if (e.type !== "choice" || !e.chooseBy) return [e];
    const size = table?.[e.chooseBy];
    return typeof size === "number" && size > 0 ? [{ ...e, choose: size }] : [];
  });
  return { ...feature, effects };
}

/** An effect without the choices it offers, also those behind a requirement. */
function withoutChoices(effects: readonly Effect[]): Effect[] {
  return effects.flatMap((e): Effect[] => {
    if (e.type === "choice" || e.type === "abilityIncrease") return [];
    if (e.type === "when") return [{ ...e, effects: withoutChoices(e.effects) }];
    return [e];
  });
}

/**
 * The features the classes and their subclasses have reached: they add their effects and offer their choices (a
 * fighting style) like species and background do. A choice whose size grows with the class (invocations,
 * metamagic) takes its size from the class table. A table that names the same feature again at a later level (the
 * 2024 Expertise and Metamagic) does not offer its choices twice.
 */
export function reachedFeatures(index: PackIndex, classEntries: readonly ClassEntry[]): Entry[] {
  const reached: Entry[] = [];
  const offered = new Set<string>();
  for (const { cl, entry } of classEntries) {
    if (!entry) continue;
    const ids: string[] = [];
    for (const l of classData(entry).levels) if (l.level <= cl.level) ids.push(...l.features);
    const sub = cl.subclassId ? index.get(cl.subclassId) : undefined;
    if (sub && subclassOf(sub, cl.classId)) {
      const rows = subclassDataOn(sub, cl.classId).levels;
      // What the subclass gives by itself, besides its features (the Genie's kind), from its first level.
      const from = Math.min(...rows.map((l) => l.level));
      if (sub.effects.length > 0 && subclassReached(sub, cl.classId, cl.level))
        if (rows.length === 0 || cl.level >= from) reached.push(sub);
      for (const l of rows) if (l.level <= cl.level) ids.push(...l.features);
    }
    const row = classData(entry).levels.find((l) => l.level === cl.level);
    for (const id of ids) {
      const feature = index.get(id);
      if (!feature) continue;
      const sized = sizeChoices(feature, row?.classSpecific);
      reached.push(offered.has(id) ? { ...sized, effects: withoutChoices(sized.effects) } : sized);
      if (sized.effects.length === feature.effects.length) offered.add(id);
    }
  }
  return reached;
}

export interface ClassesResult {
  /** The hit points the levels give, before the bonuses of features and exhaustion. */
  hp: number;
  hitDice: Record<string, number>;
  /** The feature ids of the classes and subclasses at their levels, in order, with repeats. */
  features: string[];
  /**
   * Every spellcasting class, in the order the character took them, with the shared slots set (a class without
   * slots, which spends a reserve, keeps its own).
   */
  casters: SpellcastingResult[];
  /** The spell slots of levels 1..9 shared by the casting classes, with the ones a sorcerer made. */
  slots: number[];
  pact?: { level: number; count: number };
  resources: ClassResource[];
  facts: ClassFact[];
  extraDamage: ExtraDamage[];
}

interface ClassesInput {
  character: Character;
  index: PackIndex;
  classEntries: readonly ClassEntry[];
  abilities: Record<Ability, AbilityResult>;
  proficiencyBonus: number;
  sourced: readonly SourcedEffect[];
  /** How many of the spells a class knows are picked in choices of its features. */
  knownElsewhere: (classId: string) => number;
  rules: HouseRules;
  warnings: Warning[];
}

/**
 * What the classes give level by level: hit points and hit dice, features, the counters and numbers of the class
 * table, and spellcasting (also a subclass's, as the Eldritch Knight's), with the slots that several casting classes
 * share. Warns about a subclass that is missing or of another class, about the spell picks (`deriveSpellLists`) and,
 * unless a house rule frees it, about multiclassing minimums.
 */
export function deriveClasses(input: ClassesInput): ClassesResult {
  const { character, index, classEntries, abilities, proficiencyBonus, sourced, rules, warnings } =
    input;
  const conMod = abilities.con.modifier;
  let hp = 0;
  const hitDice: Record<string, number> = {};
  const features: string[] = [];
  const casters: SpellcastingResult[] = [];
  const casterInputs: CasterInput[] = [];
  const resources: ClassResource[] = [];
  const facts: ClassFact[] = [];
  const extraDamage: ExtraDamage[] = [];
  classEntries.forEach(({ cl, entry }, position) => {
    if (!entry) return;
    const data = classData(entry);
    hitDice[`d${data.hitDie}`] = (hitDice[`d${data.hitDie}`] ?? 0) + cl.level;
    for (let lvl = 1; lvl <= cl.level; lvl++) {
      const first = position === 0 && lvl === 1;
      // The house rule gives the highest of the die at every level, as the 1st level does.
      const roll =
        first || rules.maxHitPoints
          ? data.hitDie
          : (cl.hpRolls?.[lvl - 1] ?? Math.floor(data.hitDie / 2) + 1);
      hp += Math.max(1, roll + conMod);
    }

    for (const l of data.levels) if (l.level <= cl.level) features.push(...l.features);
    const classBits = classResources({
      classId: cl.classId,
      level: cl.level,
      data,
      modifier: (a) => abilities[a].modifier,
      proficiencyBonus,
      ruleset: character.ruleset,
    });
    resources.push(...classBits.resources);
    facts.push(...classBits.facts);
    extraDamage.push(...classBits.extras);

    let subEntry: Entry | undefined;
    if (cl.subclassId) {
      const sub = lookup(index, cl.subclassId, warnings);
      subEntry = sub;
      if (sub) {
        if (!subclassOf(sub, cl.classId))
          warn(warnings, "subclassMismatch", { subclass: cl.subclassId, class: cl.classId });
        for (const l of subclassDataOn(sub, cl.classId).levels)
          if (l.level <= cl.level) features.push(...l.features);
      }
    }

    // A class without spellcasting may get it from its subclass (Eldritch Knight).
    const subCasting = subEntry ? subclassData(subEntry).spellcasting : undefined;
    const cast = (subEntry && withSubclassCasting(data, subclassData(subEntry))) || data;
    const castRow = cast.levels.find((l) => l.level === cl.level);
    const slotless = cast.spellcasting?.slots === "none";
    if (
      cast.spellcasting &&
      cl.level >= cast.spellcasting.startsAtLevel &&
      (castRow?.spellSlots || slotless)
    ) {
      const kind = subCasting && cast !== data ? subCasting.kind : casterKind(cl.classId, data);
      // A class with no slots has nothing to add to the slots that classes share.
      if (kind && !slotless && castRow?.spellSlots)
        casterInputs.push({
          kind,
          level: cl.level,
          ownSlots: castRow.spellSlots,
          roundUp: cast.spellcasting.startsAtLevel <= 1,
        });
      const limitKey = cast.spellcasting.limit;
      const limit = limitKey ? castRow?.classSpecific?.[limitKey] : undefined;
      const ability = cast.spellcasting.ability;
      const modifier = abilities[ability].modifier;
      casters.push({
        classId: cl.classId,
        pact: kind === "pact",
        ability,
        saveDc:
          numberOverride(character.overrides, OVERRIDE.spellSaveDc) ??
          8 + proficiencyBonus + modifier,
        attackBonus:
          numberOverride(character.overrides, OVERRIDE.spellAttack) ?? proficiencyBonus + modifier,
        ...(castRow?.cantripsKnown !== undefined && { cantripsKnown: castRow.cantripsKnown }),
        ...(castRow?.spellsKnown !== undefined && { spellsKnown: castRow.spellsKnown }),
        spellSlots: castRow?.spellSlots ?? [0, 0, 0, 0, 0, 0, 0, 0, 0],
        ...(slotless && cast.spellcasting.reserve && { reserve: cast.spellcasting.reserve }),
        ...(slotless && typeof limit === "number" && { spellLimit: limit }),
        lists: deriveSpellLists({
          classId: subCasting && cast !== data ? subCasting.list : cl.classId,
          ownerId: cl.classId,
          ruleset: character.ruleset,
          data: cast,
          level: cl.level,
          abilityModifier: modifier,
          picks: character.spells[cl.classId],
          index,
          subclass: subEntry,
          knownElsewhere: input.knownElsewhere(cl.classId),
          added: sourced.flatMap(({ effect }) =>
            effect.type === "spellList" &&
            (!effect.classes || effect.classes.some((c) => ownedBy(c, cl.classId)))
              ? [
                  {
                    spells: effect.spells,
                    fromClasses: effect.fromClasses ?? [],
                    ...(effect.noCantrips && { noCantrips: true }),
                  },
                ]
              : [],
          ),
          ...(subCasting && cast !== data && subCasting.schools && { schools: subCasting.schools }),
          bookSchools: sourced.flatMap(({ effect }) =>
            effect.type === "spellbookSchool" && (effect.level ?? 1) <= cl.level
              ? [{ school: effect.school, count: effect.count }]
              : [],
          ),
          warnings,
        }),
      });
    }
  });
  // Several casting classes share their slots; each class keeps its own spell lists.
  const pools = slotPools(casterInputs);
  // The slots a sorcerer made from sorcery points count with the others until a long rest.
  const created = character.play.createdSlots;
  const slots = created ? pools.slots.map((n, i) => n + (created[i] ?? 0)) : pools.slots;
  for (const caster of casters) if (caster.reserve === undefined) caster.spellSlots = slots;

  // Multiclassing asks for a minimum in the key abilities of every class involved.
  if (classEntries.length > 1 && !rules.freeMulticlass) {
    for (const { cl, entry } of classEntries) {
      if (!entry) continue;
      for (const need of unmetPrerequisites(classData(entry), (a) => abilities[a].score))
        warn(warnings, "multiclassPrerequisite", {
          class: cl.classId,
          ability: need.ability,
          minimum: need.minimum,
        });
    }
  }

  return {
    hp,
    hitDice,
    features,
    casters,
    slots,
    ...(pools.pact && { pact: pools.pact }),
    resources,
    facts,
    extraDamage,
  };
}
