import { classData } from "../data/progression";
import {
  type Ability,
  type Effect,
  type Entry,
  PROFICIENCY_CATEGORIES,
  type Pack,
  type ProficiencyCategory,
  type Sense,
} from "../data/schema";
import { type BeastBase, beastBase, inBeastShape, withBeastChecks } from "./beastForm";
import type { Character, ExtraDefense } from "./character";
import { type ChecksResult, deriveChecks, halfBonus } from "./checks";
import { type PendingChoice, type SourcedEffect, collectEffects, doubledSkills } from "./choices";
import { customResources } from "./custom";
import { handReductions } from "./damageReduction";
import { applyScoreImprovements, deriveAbilities, warnFeatPrerequisites } from "./deriveAbilities";
import { deriveClasses, lookup, reachedFeatures } from "./deriveClasses";
import { effectResults } from "./deriveEffects";
import { type EquipmentResult, allAttacks, deriveEquipment, proficiencyKeys } from "./equipment";
import {
  exhaustedHitPoints,
  exhaustedSpeed,
  exhaustionId,
  exhaustionLevel,
  exhaustionModifiers,
} from "./exhaustion";
import { type FeatureValue, deriveFeatureValues } from "./featureValues";
import { type HouseRules, NO_HOUSE_RULES, exhaustionRuleset, houseFeatEntry } from "./houseRules";
import {
  type AppliedModifier,
  type ModifierState,
  appliedModifiers,
  holds,
  total,
} from "./modifiers";
import { type Movement, deriveMovement, deriveSenses } from "./movement";
import { markOptionNeeds } from "./optionNeeds";
import { originLanguagesEntry } from "./originLanguages";
import { OVERRIDE, forcedNumber, numberOverride } from "./overrides";
import { activeSpellsOf } from "./play";
import type { ClassFact, ClassResource, ExtraDamage } from "./resources";
import { inRuleset, ownedBy, spellFor2024 } from "./rulesets";
import { type FeatureSource, featureSources } from "./sources";
import type { SpellBonus, SpellHealing } from "./spellRolls";
import type { SpellLists } from "./spells";
import { type Spend, deriveSpends } from "./spends";
import {
  countedBy,
  deriveFreeSpells,
  deriveUses,
  resourcesWithSettings,
  withFeatureSettings,
} from "./uses";
import { type Warning, warn } from "./warnings";
import { wordEntry } from "./words";

export type PackIndex = Map<string, Entry>;

export function indexPacks(...packs: Pack[]): PackIndex {
  const index: PackIndex = new Map();
  for (const pack of packs) for (const entry of pack.entries) index.set(entry.id, entry);
  return index;
}

export interface AbilityResult {
  base: number;
  bonus: number;
  score: number;
  modifier: number;
  overridden: boolean;
}

export interface SpellcastingResult {
  classId: string;
  /** Pact Magic: slots come back on a short rest. */
  pact: boolean;
  ability: Ability;
  saveDc: number;
  attackBonus: number;
  cantripsKnown?: number;
  spellsKnown?: number;
  /** Slots for spell levels 1..9. */
  spellSlots: number[];
  /** A class that casts without slots: the reserve its spells take points from. */
  reserve?: string;
  /** For such a class: the most points a single spell can take at this level (absent: no limit). */
  spellLimit?: number;
  /** What the class may pick and what is picked. */
  lists: SpellLists;
}

/**
 * The casting of the granted spells whose entry names an ability (`spellAbility`): 8 + proficiency + the modifier
 * for the DC, proficiency + the modifier to hit, plus the bonuses of items and features. A spell given by two such
 * entries takes the better ability.
 */
function grantedCastingOf(
  sourced: readonly SourcedEffect[],
  levelOf: (source: string) => number,
  abilities: Record<Ability, AbilityResult>,
  proficiencyBonus: number,
  bonus: { attack: number; dc: number },
): GrantedCasting[] {
  const abilityOf = new Map<string, Ability>();
  // An ability a pack wrote wrong in a choice (`intelligence`) is left out rather than breaking the sheet.
  for (const { effect, source } of sourced)
    if (effect.type === "spellAbility" && effect.ability in abilities && !abilityOf.has(source))
      abilityOf.set(source, effect.ability);
  const found = new Map<string, GrantedCasting>();
  for (const { effect, source } of sourced) {
    if (effect.type !== "grantSpell") continue;
    if (effect.minLevel !== undefined && levelOf(source) < effect.minLevel) continue;
    const ability = abilityOf.get(source);
    if (!ability) continue;
    const modifier = abilities[ability].modifier;
    const before = found.get(effect.spell);
    if (before && abilities[before.ability].modifier >= modifier) continue;
    found.set(effect.spell, {
      spell: effect.spell,
      source,
      ability,
      saveDc: 8 + proficiencyBonus + modifier + bonus.dc,
      attackBonus: proficiencyBonus + modifier + bonus.attack,
    });
  }
  return [...found.values()];
}

/**
 * The feats less those that a version of them stands for: Magic Initiate, taken with Versatile, is listed as the
 * Magic Initiate (Cleric) picked for it, not twice.
 */
function withoutOpenedFeats(
  feats: string[],
  index: PackIndex,
  sourced: readonly SourcedEffect[],
): string[] {
  // Only a version that the feat's own choice gave stands for it: a Sage's Magic Initiate (Wizard) does not hide
  // the Magic Initiate that Versatile gave while its list is still to pick.
  const opened = new Set(
    sourced.flatMap(({ effect, source }) =>
      effect.type === "trait" && index.get(effect.id)?.data.variantOf === source ? [source] : [],
    ),
  );
  return feats.filter((id) => !opened.has(id));
}

/** How one granted spell is cast: the ability of the entry that gives it, and the numbers that come of it. */
export interface GrantedCasting {
  spell: string;
  /** The entry that gives the spell and names the ability. */
  source: string;
  ability: Ability;
  saveDc: number;
  attackBonus: number;
}

export interface DerivedSheet extends EquipmentResult, ChecksResult {
  /** Total character level (0 while no class is chosen). */
  level: number;
  proficiencyBonus: number;
  initiative: number;
  /** The save DC of martial features (maneuvers): 8 + proficiency + Strength or Dexterity, the better. */
  martialSaveDc: number;
  /**
   * The bonuses that features and choices give right now, with where each comes from: armor
   * class, speed, initiative, hit points per level, and attack and damage rolls.
   */
  bonuses: AppliedModifier[];
  /** Walking speed in feet; undefined while no species is chosen. */
  speed?: number;
  /** The walking speed before the bonuses: the species', a beast's, or a better one that a trait gives. */
  baseSpeed?: number;
  /** The creature size (`medium`, `small`): the one the person chose, else the species' own; undefined while there is none. */
  size?: string;
  /** Climbing, swimming, flying and burrowing speeds; none while no species is chosen. */
  movement: Movement;
  /** Senses with their range in feet (darkvision, blindsight...). */
  senses: Partial<Record<Sense, number>>;
  abilities: Record<Ability, AbilityResult>;
  hitPoints: { max: number; overridden: boolean; hitDice: Record<string, number> };
  proficiencies: Record<ProficiencyCategory, string[]>;
  traits: string[];
  /** Damage types the character resists, is immune to or is vulnerable to. */
  defenses: Record<"resistance" | "immunity" | "vulnerability", string[]>;
  /** Class and subclass features unlocked at the current levels. */
  features: string[];
  /** Where each feature and trait comes from, to name it next to the text. */
  featureSources: Record<string, FeatureSource>;
  /** The numbers features show (a save DC, dice, a range), by the entry that gives them. */
  featureValues: Record<string, FeatureValue[]>;
  /** What the features that use a pool of the class take from it, by the entry that is used. */
  spends: Record<string, Spend>;
  /** The items the character is attuned to (the equipped ones that ask for it) and how many it may be. */
  attunement: { used: number; max: number };
  /** Conditions the character cannot suffer (ids of the condition entries). */
  conditionImmunities: string[];
  /** The lowest die that is a critical hit with weapon attacks (20, or less with Improved Critical). */
  critRange: number;
  /** Initiative is rolled with advantage (Feral Instinct); in a beast's shape not by what is worn. */
  initiativeAdvantage: boolean;
  /** How many attacks the Attack action makes: 1, or the most an Extra Attack of the character gives (they do not add up). */
  attacksPerAction: number;
  /** The features that add a die to a failed ability check by using up a use of another: the feature, the dice and the entry whose use is spent. */
  checkBoosts: { feature: string; dice: string; spends: string }[];
  /** Dice rolled and added to some rolls while an effect holds (Bless): the die, the rolls and where it comes from. */
  rollDice: { die: number; on: ("check" | "attack" | "save")[]; source: string; once?: boolean }[];
  /** What a feature heals the character for when used (Second Wind: 1d10 + fighter level), by entry; the bonus already counts the levels. */
  selfHeals: Record<string, { dice?: string; bonus: number; minimum?: number }>;
  /** A die lower than this counts as this on checks with a skill the character is proficient in (0: none). */
  proficientSkillFloor: number;
  /** The first spellcasting class: the one whose numbers the sheet headlines. */
  spellcasting?: SpellcastingResult;
  /** Every spellcasting class, in the order the character took them. */
  spellcasters: SpellcastingResult[];
  /** Spell slots of levels 1..9 shared by all spellcasting classes. */
  spellSlots: number[];
  /** Limited-use class features (rages, ki, channel divinity...) and their recovery. */
  resources: ClassResource[];
  /** Features, traits and feats the person hid from the sheet (their effects still apply). */
  hiddenFeatures: string[];
  /** Entries a better step of the same feature replaces, as `replaced id -> id that replaces it`. */
  superseded: Record<string, string>;
  /** Class numbers worth showing during play: sneak attack dice, rage damage and the like. */
  facts: ClassFact[];
  /** Damage the classes add to attacks: sneak attack, rage, smite... */
  extraDamage: ExtraDamage[];
  /** Pact Magic slots kept apart when a warlock multiclasses; they return on a short rest. */
  pactSlots?: { level: number; count: number };
  /** Choices offered by the current picks (species, class, background, traits), with their state. */
  choices: PendingChoice[];
  /** Spells granted outright or by a choice (e.g. a High Elf cantrip). */
  grantedSpells: string[];
  /**
   * The granted spells of 2024 that the character's slots cast too, so picking them again in a class would be
   * wasted: not those cast at will. None in 2014, where a spell given so is mostly cast once a day.
   */
  lastingSpells: string[];
  /**
   * The ability, save DC and attack bonus of granted spells whose entry names their ability (`spellAbility`: the
   * one picked for Magic Initiate or an elven lineage), one for each spell; the bonuses to spell attacks and DCs
   * of items and features are in.
   */
  grantedCasting: GrantedCasting[];
  /** The granted spells that can be cast as often as wanted without a slot (an invocation): cantrips in all but their level. */
  atWillSpells: string[];
  /** The weapons (items) whose mastery property the character can use. */
  weaponMasteries: string[];
  /** Ids of what the character has (features, traits, spells, class, subclass, flags): what a requirement checks. */
  held: string[];
  /** What features add to the damage that spells roll (Agonizing Blast: the Charisma modifier), see `spellRolls`. */
  spellDamage: SpellBonus[];
  /** What features do to the healing of spells (Disciple of Life, Supreme Healing, Blessed Healer). */
  spellHealing: SpellHealing;
  /** Feats the character took. */
  feats: string[];
  /** Ability Score Improvements available from class levels and how many are taken. */
  asi: { available: number; used: number };
  /** Problems found while deriving. Never blocking: the sheet is still produced. */
  warnings: Warning[];
}

const MAX_LEVEL = 20;

export const proficiencyBonusForLevel = (level: number) => Math.ceil(Math.max(level, 1) / 4) + 1;

/**
 * Where each bonus comes from, once, for the sheet to show: the features in the armor class, the modifiers given,
 * then those of the attacks.
 */
function shownBonuses(equipment: EquipmentResult, modifiers: AppliedModifier[]): AppliedModifier[] {
  const bonuses: AppliedModifier[] = [];
  const seen = new Set<string>();
  const note = (m: AppliedModifier) => {
    const key = `${m.target}|${m.source}|${m.value}`;
    if (seen.has(key)) return;
    seen.add(key);
    bonuses.push(m);
  };
  for (const part of equipment.armorClass.parts)
    if (part.source === "feature" && part.feature)
      note({ target: "ac", value: part.value, source: part.feature });
  for (const m of modifiers) note(m);
  for (const attack of allAttacks(equipment)) for (const m of attack.modifiers ?? []) note(m);
  return bonuses;
}

function defensesOf(
  effects: Effect[],
  state: ModifierState,
  byHand?: ExtraDefense[],
): DerivedSheet["defenses"] {
  const found: DerivedSheet["defenses"] = { resistance: [], immunity: [], vulnerability: [] };
  for (const e of effects) {
    if (e.type === "defense" && holds(e.when, state) && !found[e.kind].includes(e.damage))
      found[e.kind].push(e.damage);
  }
  for (const d of byHand ?? []) {
    if (d.kind !== "reduction" && d.damage && !found[d.kind].includes(d.damage))
      found[d.kind].push(d.damage);
  }
  return found;
}

/** Whether the packs hold a feat of the edition, worked out once for each index and edition. */
const featsIn = new WeakMap<PackIndex, Map<string, boolean>>();
function hasFeats(index: PackIndex, ruleset: string): boolean {
  let known = featsIn.get(index);
  if (!known) {
    known = new Map();
    featsIn.set(index, known);
  }
  let found = known.get(ruleset);
  if (found === undefined) {
    found = [...index.values()].some((e) => e.kind === "feat" && inRuleset(e.id, ruleset));
    known.set(ruleset, found);
  }
  return found;
}

/**
 * The sheet of a character. In the shape of a beast (Wild Shape), once the beast is known, the
 * game statistics are the beast's and its skills and saves count where they are better.
 * The house rules that are on change what the book would give (see `HouseRules`).
 */
export function deriveSheet(
  character: Character,
  index: PackIndex,
  rules: HouseRules = NO_HOUSE_RULES,
): DerivedSheet {
  const shape = character.play.wildShape;
  const beast = shape ? index.get(shape.monster) : undefined;
  const own = deriveForm(character, index, rules);
  const formed = beast
    ? withBeastChecks(
        deriveForm(inBeastShape(character, beast), index, rules, beastBase(beast)),
        beast,
      )
    : undefined;
  const sheet = formed
    ? {
        ...formed,
        // The druid's own hit points and hit dice: the beast's Constitution does not count in them. In 2024 the druid
        // keeps them; in 2014 they wait under those of the beast.
        hitPoints: own.hitPoints,
        // How often a feature can be used and how many spells are prepared were settled in the druid's own shape: the
        // scores of the beast, or an item that has merged into it, do not change them for the time of the form.
        resources: resourcesWithSettings(
          own.resources,
          character.featureSettings,
          new Set([...own.traits, ...own.feats, ...own.features]),
        ),
        spends: own.spends,
        spellcasters: formed.spellcasters.map((caster, i) => ({
          ...caster,
          lists: own.spellcasters[i]?.lists ?? caster.lists,
        })),
        // What classes, feats and options ask of the scores is asked of the druid's own too.
        warnings: own.warnings,
        choices: own.choices,
      }
    : own;
  return withFeatureSettings(sheet, character.featureSettings, index);
}

/** The proficiencies a class lets choose to who takes it as a second one, as an entry with only those choices. */
function multiclassChoices(entry: Entry | undefined): Entry[] {
  const offered = entry ? classData(entry).multiclassing.proficiencyChoices : undefined;
  if (!entry || !offered || offered.length === 0) return [];
  return [
    {
      ...entry,
      effects: offered.map(({ choose, from }, i) => ({
        type: "choice",
        id: `multiclass-${i + 1}`,
        choose,
        grants: "proficiency",
        from,
      })),
    },
  ];
}

function deriveForm(
  character: Character,
  index: PackIndex,
  rules: HouseRules,
  /** In the shape of a beast: its armor class and speed. */
  shape?: BeastBase,
): DerivedSheet {
  const warnings: Warning[] = [];

  // Species, subspecies, background and the starting class contribute their effects;
  // other classes only contribute their multiclass proficiencies.
  const featIds = character.feats ?? [];
  // An option whose pack is gone is left out quietly: it is a switch, not something chosen.
  const options = (character.options ?? []).filter((id) => index.has(id));
  const chosen = [...Object.values(character.choices), ...featIds, ...options]
    .filter((id): id is string => Boolean(id))
    .flatMap((id) => lookup(index, id, warnings) ?? []);
  const classEntries = character.classes.map((cl) => ({
    cl,
    entry: lookup(index, cl.classId, warnings),
  }));
  const [starting, ...others] = classEntries;
  const reached = reachedFeatures(index, classEntries);
  const forced = (key: string) => forcedNumber(character.overrides, key);
  /**
   * The class that gives an entry, if a class does. A feature of the 2024 SRD names only its subclass: the class is
   * the subclass's (Land's Aid grows with the Druid level, not the total).
   */
  const ownerOf = (source: string): unknown => {
    const entry = index.get(source);
    const data = entry?.data;
    // What a subclass gives counts the levels of the class it was taken with, which may not be the one it names.
    const sub = entry?.kind === "subclass" ? source : data?.subclass;
    const taken = character.classes.find((cl) => sub !== undefined && cl.subclassId === sub);
    return (
      taken?.classId ??
      data?.class ??
      (typeof data?.subclass === "string" ? index.get(data.subclass)?.parent : undefined)
    );
  };
  /** The level that counts for what an entry gives: its class's, or the whole character's. */
  const levelOf = (source: string) => {
    const owner = ownerOf(source);
    return owner
      ? (character.classes.find((cl) => ownedBy(owner, cl.classId))?.level ?? 0)
      : character.classes.reduce((sum, cl) => sum + cl.level, 0);
  };
  // What the character has equipped adds its effects, like a ring that grants a resistance.
  const wornWithEffects = character.inventory
    .filter((i) => i.equipped)
    .flatMap((i) =>
      [i.itemId, i.enchantment].flatMap((id) => {
        const entry = id ? index.get(id) : undefined;
        return entry && entry.effects.length > 0 ? [entry] : [];
      }),
    );
  // A spell the person has turned on adds its effects while it lasts (Mage Armor's armor class).
  const activeSpells = activeSpellsOf(character, index).flatMap((id) => {
    const entry = index.get(id);
    return entry && entry.effects.length > 0 ? [entry] : [];
  });
  // What the person added by hand is an entry of its own while it lasts, named by its id (see `customEffects`).
  const customEntries: Entry[] = (character.play.customEffects ?? [])
    .filter((e) => !e.off)
    .map((e) => ({
      id: `custom:effect/${e.id}`,
      kind: "option",
      effects: e.effects,
      data: {},
    }));
  // A variant of a species (a half-elf of another descent) carries the species' effects itself.
  const standsIn = chosen.some((e) => e.kind === "subspecies" && e.data.replacesSpecies === true);
  const contributing = [
    ...(standsIn ? chosen.filter((e) => e.kind !== "species") : chosen),
    // The house rule's feat of the 1st level: a choice of any feat, once the character has a class.
    // Not without a feat to pick: the 2014 SRD has none until a pack brings some.
    ...(rules.levelOneFeat && character.classes.length > 0 && hasFeats(index, character.ruleset)
      ? [houseFeatEntry]
      : []),
    // The 2024 rules: Common and two Standard languages, unless the species gives languages of its own.
    ...[
      originLanguagesEntry(
        character.ruleset,
        index,
        chosen.filter((e) => e.kind === "species" || e.kind === "subspecies"),
      ),
    ].filter((e): e is Entry => e !== undefined),
  ];
  const proficientIn = others.flatMap(({ entry }) =>
    entry ? classData(entry).multiclassing.proficiencies : [],
  );
  const {
    effects,
    sourced: collected,
    choices,
    seen: heldIds,
  } = collectEffects(
    [
      ...contributing,
      ...wornWithEffects,
      ...activeSpells,
      ...customEntries,
      ...(starting?.entry ? [starting.entry] : []),
      ...others.flatMap(({ entry }) => multiclassChoices(entry)),
      ...reached,
    ],
    {
      index,
      selections: character.selections,
      warnings,
      levelOf,
      ruleset: character.ruleset,
      // The weapons a second class brings count for the masteries it offers (added to the sheet below).
      proficientIn,
    },
    [
      ...character.classes.flatMap((cl) => [cl.classId, cl.subclassId ?? ""]),
      ...Object.values(character.choices),
      // Aurora's `[level:ranger:6]`: the level reached in a class, by the class's name.
      ...character.classes.flatMap((cl) =>
        Array.from(
          { length: Math.min(cl.level, MAX_LEVEL) },
          (_, n) => `[level:${cl.classId.split("/")[1] ?? ""}:${n + 1}]`,
        ),
      ),
      // `[level:5]`: the level of the character (what a species offers at the 5th).
      ...Array.from(
        {
          length: Math.min(
            character.classes.reduce((sum, cl) => sum + cl.level, 0),
            MAX_LEVEL,
          ),
        },
        (_, n) => `[level:${n + 1}]`,
      ),
    ].filter((id): id is string => Boolean(id)),
  );
  // The levels of exhaustion lower the numbers like any modifier, from the condition (so the sheet says where they come from).
  const exhaustion = exhaustionLevel(character.play);
  // The house rule can give a 2014 character the 2024 exhaustion.
  const tiredBy = exhaustionRuleset(character.ruleset, rules);
  const sourced = [
    ...collected,
    ...exhaustionModifiers(tiredBy, exhaustion).map((effect) => ({
      effect,
      source: exhaustionId(character.ruleset),
    })),
  ];
  // In the shape of a beast, what is worn merges into it and the body is not that of the species: the first counts for
  // nothing (ability scores, armor class, movement, senses, defenses, proficiencies, bonuses to saves, checks and spells), the second
  // not in the walking speed and the armor class of its own. A supernatural gift, which Aurora keeps among the items, is
  // not worn; and what the character also has from elsewhere (a trait of the species) stays.
  const givenBy = (entries: readonly Entry[]) => {
    const ids = new Set<string>();
    const add = (id: string) => {
      if (ids.has(id) || index.get(id)?.kind === "feat") return;
      ids.add(id);
      for (const effect of index.get(id)?.effects ?? [])
        if (effect.type === "trait") add(effect.id);
      for (const c of choices)
        if (c.source === id && c.grants === "trait") for (const pick of c.selected) add(pick);
    };
    for (const e of entries) add(e.id);
    return ids;
  };
  const ofBody = new Set<Effect["type"]>(["speedMultiplier", "unarmoredDefense"]);
  const worn = givenBy(
    shape ? wornWithEffects.filter((e) => e.data.category !== "supernatural-gifts") : [],
  );
  if (worn.size > 0) for (const id of givenBy(contributing)) worn.delete(id);
  const merged = new Set(sourced.flatMap((s) => (worn.has(s.source) ? [s.effect] : [])));
  const body = givenBy(
    shape ? chosen.filter((e) => e.kind === "species" || e.kind === "subspecies") : [],
  );
  const lasting = sourced.filter(
    ({ effect, source }) =>
      !worn.has(source) &&
      !(
        body.has(source) &&
        (ofBody.has(effect.type) || (effect.type === "modifier" && effect.target === "speed"))
      ),
  );
  for (const { entry } of others) {
    if (!entry) continue;
    for (const key of classData(entry).multiclassing.proficiencies) {
      const [category, target] = key.split(":") as [ProficiencyCategory, string];
      effects.push({ type: "proficiency", category, target });
    }
  }

  // Levels
  const level = character.classes.reduce((sum, cl) => sum + cl.level, 0);
  if (level > MAX_LEVEL) warn(warnings, "levelTooHigh", { level, max: MAX_LEVEL });
  const proficiencyBonus = forced("proficiencyBonus") ?? proficiencyBonusForLevel(level);

  // Abilities: the improvements of the class levels (feats take theirs first), then the scores.
  const asi = applyScoreImprovements(character, classEntries, featIds, effects, warnings);
  // A score that a book raised (the tomes and manuals) is the reader's own: such an item asks for no attunement, while
  // every worn one that raises a score does.
  const learned = new Set<Effect>(
    wornWithEffects.flatMap((e) =>
      e.data.attunement === false ? e.effects.filter((f) => f.type === "abilityBonus") : [],
    ),
  );
  const abilities = deriveAbilities(
    character,
    effects.filter((e) => !merged.has(e) || learned.has(e)),
    warnings,
  );
  warnFeatPrerequisites(chosen, abilities, heldIds, warnings);

  // A character can attune to three items at once, more with some features.
  const attunementMax = Math.max(
    3,
    ...effects.flatMap((e) => (e.type === "attunementMax" ? [e.value] : [])),
  );
  const attuned = character.inventory.filter(
    (i) =>
      i.equipped &&
      (index.get(i.itemId)?.data.attunement === true ||
        (i.enchantment !== undefined && index.get(i.enchantment)?.data.attunement === true)),
  ).length;
  if (attuned > attunementMax)
    warn(warnings, "attunementTooMany", { count: attuned, max: attunementMax });

  // Hit points, features, spellcasting: what the classes give level by level.
  const classes = deriveClasses({
    character,
    index,
    classEntries,
    abilities,
    proficiencyBonus,
    sourced,
    knownElsewhere: (classId) =>
      choices
        .filter((c) => c.countsAsKnown && ownedBy(ownerOf(c.source), classId))
        .reduce((sum, c) => sum + c.choose, 0),
    rules,
    warnings,
  });
  const { hitDice, features, casters, facts, slots } = classes;
  const resources: ClassResource[] = [
    ...customResources(character.custom ?? []),
    ...classes.resources,
  ];
  const hpOverride = forced("hp.max");
  const spellcasting = casters[0];
  const alwaysPrepared = casters.flatMap((c) => c.lists.alwaysPrepared);
  const martialArts = classes.extraDamage.find((e) => e.kind === "martialArts")?.dice;

  // Proficiencies and traits
  const proficiencies = Object.fromEntries(
    PROFICIENCY_CATEGORIES.map((c) => [c, [] as string[]]),
  ) as Record<ProficiencyCategory, string[]>;
  const traits: string[] = [];
  // A feat that a species, background or class gives (or lets you pick) is listed as a feat.
  const givenFeats: string[] = [];
  for (const effect of effects) {
    if (merged.has(effect)) continue;
    if (effect.type === "proficiency") {
      const list = proficiencies[effect.category];
      if (!list.includes(effect.target)) list.push(effect.target);
    } else if (effect.type === "trait") {
      if (index.get(effect.id)?.kind === "feat") {
        if (!givenFeats.includes(effect.id)) givenFeats.push(effect.id);
      } else if (!traits.includes(effect.id)) traits.push(effect.id);
    }
  }
  /** The feats picked and those given, once each. */
  const featsTaken = [
    ...new Set([...chosen.filter((e) => e.kind === "feat").map((e) => e.id), ...givenFeats]),
  ];

  const held = proficiencyKeys(proficiencies);
  // The size: the one picked where the species lets you pick, else the species' own.
  const speciesSize = chosen.find((e) => e.kind === "species")?.data.size;
  const size =
    effects.flatMap((e) => (e.type === "size" ? [e.size] : []))[0] ??
    (typeof speciesSize === "string" ? speciesSize : undefined);
  const equipment = deriveEquipment({
    character,
    index,
    abilities,
    size,
    held,
    seen: heldIds,
    proficiencyBonus,
    sourced,
    levelOf,
    warnings,
    alwaysPrepared,
    spellAbilities: casters.map((c) => c.ability),
    martialArts,
    featIds: featsTaken,
    ...(shape && { shape: { ...shape, sourced: lasting } }),
  });

  // Expertise doubles the proficiency bonus of skills the character is proficient in.
  const expertise = doubledSkills(lasting, proficientIn);
  for (const effect of effects) {
    if (effect.type !== "expertise" || merged.has(effect)) continue;
    const isSkill = index.has(`${character.ruleset}:skill/${effect.skill}`);
    if (isSkill && !held.has(`skill:${effect.skill}`))
      warn(warnings, "expertiseNeedsProficiency", {
        skill: `${character.ruleset}:skill/${effect.skill}`,
      });
    else if (isSkill) expertise.add(effect.skill);
  }
  const halves = effects.flatMap((e) =>
    e.type === "halfProficiency" && !merged.has(e)
      ? [
          {
            round: e.round,
            ...(e.abilities && { abilities: e.abilities }),
            ...(e.skillsOnly && { skillsOnly: true }),
          },
        ]
      : [],
  );

  // What the character holds, for what an option asks (an invocation: a level, a pact, a cantrip).
  const heldNow = new Set<string>([
    ...heldIds,
    ...reached.map((e) => e.id),
    ...traits,
    ...character.classes.flatMap((cl) => [cl.classId, cl.subclassId ?? ""]),
    ...Object.values(character.choices),
    ...Object.values(character.spells)
      .flatMap((l) => [...l.cantrips, ...l.known, ...l.prepared])
      // A 2014 spell picked by a 2024 character is the 2024 one too.
      .flatMap((id) => (character.ruleset === "srd52" ? [id, spellFor2024(id, index)] : [id])),
    ...alwaysPrepared,
    ...sourced.flatMap(({ effect }) => (effect.type === "grantSpell" ? [effect.spell] : [])),
  ]);
  const scores = Object.fromEntries(Object.entries(abilities).map(([id, a]) => [id, a.score]));
  markOptionNeeds(choices, index, { level, held: heldNow, scores }, levelOf, warnings);
  // What a bonus to saving throws can read: the modifiers and the proficiency bonus (an aura adds Charisma).
  const saveState = {
    armor: equipment.armor,
    levelOf,
    proficiencyBonus,
    abilityModifier: (a: Ability) => abilities[a].modifier,
  };
  const checks = deriveChecks({
    index,
    ruleset: character.ruleset,
    abilities,
    held,
    proficiencyBonus,
    expertise,
    halves,
    overrides: character.overrides,
    saveBonus: total(appliedModifiers(lasting, "save", saveState)),
    skillBonus: (slug) =>
      total(
        // A bonus to a skill can read an ability modifier (the Thaumaturge and the Magician: Wisdom, at least +1).
        appliedModifiers(lasting, "skill", saveState).filter((m) => !m.skill || m.skill === slug),
      ),
    skillModes: (slug) => [
      ...lasting.flatMap(({ effect: e }) =>
        e.type === "rollAdvantage" && e.on === "skill" && (!e.skill || e.skill === slug)
          ? ["advantage" as const]
          : [],
      ),
      ...(slug === "stealth" && equipment.armorClass.stealthDisadvantage
        ? ["disadvantage" as const]
        : []),
    ],
  });
  const speciesSpeed = chosen.find((e) => e.kind === "species")?.data.speed;
  // A speed that takes the place of a lower one (the Mark of Passage's 35), but not of a beast's.
  const baseSpeed =
    shape?.walk ??
    (typeof speciesSpeed === "number"
      ? Math.max(
          speciesSpeed,
          ...lasting.flatMap(({ effect }) => (effect.type === "baseSpeed" ? [effect.value] : [])),
        )
      : undefined);
  const state = {
    armor: equipment.armor,
    levelOf,
    abilityModifier: (a: Ability) => abilities[a].modifier,
    proficiencyBonus,
  };
  const speedMods = appliedModifiers(lasting, "speed", state);
  // Armor the character is not strong enough for slows them (not a 2014 dwarf, see `HEAVY_ARMOR_SPEED`).
  const { tooHeavy } = equipment.armorClass;
  if (tooHeavy) speedMods.push({ target: "speed", value: -10, source: tooHeavy });
  const initiativeMods = appliedModifiers(lasting, "initiative", state);
  const hpMods = appliedModifiers(sourced, "hpPerLevel", state);
  const hpFlat = appliedModifiers(sourced, "hp", state);
  // A bonus to the spell attack and the save DC of items and features, unless forced in Free edit.
  const spellAttackMods = appliedModifiers(lasting, "spellAttack", state);
  const spellDcMods = appliedModifiers(lasting, "spellDc", state);
  // A bonus to every skill is told on the sheet; one for a single skill is only in its number.
  const skillMods = appliedModifiers(lasting, "skill", state).filter((m) => !m.skill);
  const saveMods = appliedModifiers(lasting, "save", saveState);
  for (const caster of casters) {
    if (numberOverride(character.overrides, OVERRIDE.spellAttack) === undefined)
      caster.attackBonus += total(spellAttackMods);
    if (numberOverride(character.overrides, OVERRIDE.spellSaveDc) === undefined)
      caster.saveDc += total(spellDcMods);
  }
  // A multiplier of the speed (Haste) comes after the bonuses.
  const speedFactor = Math.max(
    1,
    ...lasting.flatMap(({ effect }) => (effect.type === "speedMultiplier" ? [effect.value] : [])),
  );
  const plainSpeed =
    forced("speed") ??
    (typeof baseSpeed === "number" ? (baseSpeed + total(speedMods)) * speedFactor : undefined);
  // The 2014 exhaustion halves the speed and then takes it away; the 2024 one is a modifier that cannot go under 0.
  const speed =
    plainSpeed === undefined ? undefined : exhaustedSpeed(tiredBy, exhaustion, plainSpeed);
  const movement =
    speed === undefined
      ? {}
      : deriveMovement(lasting, state, speed, total(speedMods), speedFactor, (feet) =>
          exhaustedSpeed(tiredBy, exhaustion, feet),
        );
  const senses = deriveSenses(lasting, state);
  // A feature of a class counts that class's levels; a trait of the species counts all of them.
  const hpBonus = hpMods.reduce((sum, m) => sum + m.value * levelOf(m.source), 0);

  const bonuses = shownBonuses(equipment, [
    ...speedMods,
    ...initiativeMods,
    ...hpMods,
    ...hpFlat,
    ...spellAttackMods,
    ...spellDcMods,
    ...skillMods,
    ...saveMods,
  ]);

  const valueState = {
    levelOf,
    level: character.classes.reduce((sum, cl) => sum + cl.level, 0),
    proficiencyBonus,
    ability: (a: Ability) => abilities[a],
    classLevel: (slug: string) =>
      character.classes
        .filter((cl) => cl.classId.split("/")[1] === slug)
        .reduce((sum, cl) => sum + cl.level, 0),
    tableValue: (source: string, key: string) => {
      const owner = ownerOf(source);
      const cl = character.classes.find((c) => ownedBy(owner, c.classId));
      const entry = cl && index.get(cl.classId);
      if (!cl || !entry) return 0;
      const value = classData(entry).levels.find((l) => l.level === cl.level)?.classSpecific?.[key];
      return typeof value === "number" ? value : 0;
    },
  };
  // What features and traits say about how often they can be used.
  const reserveRecharge = (reserve: string) => {
    const recharge = wordEntry(index, "reserve", reserve)?.data.recharge;
    return recharge === "short" || recharge === "long" ? recharge : undefined;
  };
  // A feature the class table already counts (Lay on Hands, Rage) gets no second counter from its own uses.
  const fromTable = [...resources];
  const freeSpells = deriveFreeSpells(sourced, levelOf);
  // An arcanum that was picked is counted by its spell: the counter of the class table is for one still to pick.
  const picked = (r: ClassResource) =>
    r.kind === "mysticArcanum" &&
    freeSpells.some(
      (f) =>
        f.entry !== undefined &&
        f.spell !== undefined &&
        countedBy([r], f.entry) &&
        index.get(f.spell)?.data.level === r.level,
    );
  resources.splice(0, resources.length, ...resources.filter((r) => !picked(r)));
  resources.push(
    ...deriveUses(sourced, valueState, reserveRecharge).filter(
      (r) => r.kind !== "feature" || !r.entry || !countedBy(fromTable, r.entry),
    ),
    ...freeSpells,
  );

  const { featureDamage, ...fromEffects } = effectResults({
    effects,
    sourced,
    lasting,
    levelOf,
    abilities,
    martialArts,
    ruleset: character.ruleset,
  });
  const featureValues = deriveFeatureValues(sourced, valueState);
  const feats = withoutOpenedFeats(featsTaken, index, sourced);
  // A die whose size is a value of the feature it spends (Psi-Bolstered Knack: d6, then up to d12).
  const checkBoosts = fromEffects.checkBoosts.map(({ size, ...boost }) => {
    const sides = size && featureValues[boost.spends]?.find((v) => v.name === size)?.value;
    return sides && /^\d+$/.test(sides)
      ? { ...boost, dice: boost.dice.replace(/d\d+/, `d${sides}`) }
      : boost;
  });

  return {
    ...equipment,
    ...checks,
    ...fromEffects,
    checkBoosts,
    martialSaveDc:
      forced(OVERRIDE.martialSaveDc) ??
      8 + proficiencyBonus + Math.max(abilities.str.modifier, abilities.dex.modifier),
    initiative:
      forced("initiative") ??
      abilities.dex.modifier +
        halfBonus(
          halves.filter((h) => !h.skillsOnly),
          "dex",
          proficiencyBonus,
        ) +
        total(initiativeMods),
    bonuses,
    ...(speed !== undefined && { speed }),
    ...(typeof baseSpeed === "number" && { baseSpeed }),
    ...(size !== undefined && { size }),
    movement,
    senses,
    level,
    proficiencyBonus,
    abilities,
    hitPoints: {
      max:
        hpOverride ?? exhaustedHitPoints(tiredBy, exhaustion, classes.hp + hpBonus + total(hpFlat)),
      overridden: hpOverride !== undefined,
      hitDice,
    },
    proficiencies,
    traits,
    defenses: defensesOf(
      lasting.map((s) => s.effect),
      state,
      character.extraDefenses,
    ),
    damageReductions: [...equipment.damageReductions, ...handReductions(character.extraDefenses)],
    features: [...new Set(features)],
    featureSources: featureSources(index, character, sourced),
    featureValues,
    attunement: { used: attuned, max: attunementMax },
    // From the counters as the person set them: a pool they gave uses to, or took away.
    spends: deriveSpends(
      sourced,
      resourcesWithSettings(
        resources,
        character.featureSettings,
        new Set([...traits, ...feats, ...features]),
      ),
      (entry) => {
        const owner = ownerOf(entry);
        return character.classes.find((cl) => ownedBy(owner, cl.classId))?.classId;
      },
    ),
    ...(spellcasting && { spellcasting }),
    spellcasters: casters,
    resources,
    hiddenFeatures: [],
    superseded: {},
    facts,
    extraDamage: [...classes.extraDamage, ...featureDamage],
    spellSlots: slots,
    ...(classes.pact && { pactSlots: classes.pact }),
    choices,
    grantedCasting: grantedCastingOf(sourced, levelOf, abilities, proficiencyBonus, {
      attack: total(spellAttackMods),
      dc: total(spellDcMods),
    }),
    held: [...heldNow],
    feats,
    asi,
    warnings,
  };
}
