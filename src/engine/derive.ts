import { classData, subclassData } from "../data/progression";
import {
  ABILITIES,
  type Ability,
  type Effect,
  type Entry,
  PROFICIENCY_CATEGORIES,
  type Pack,
  type ProficiencyCategory,
  type Sense,
} from "../data/schema";
import { abilityModifier } from "./abilities";
import { inBeastShape, withBeastChecks } from "./beastForm";
import type { Character, ExtraDefense } from "./character";
import { type ChecksResult, deriveChecks, halfBonus } from "./checks";
import { type PendingChoice, type SourcedEffect, collectEffects } from "./choices";
import { customResources } from "./custom";
import { handReductions } from "./damageReduction";
import { type EquipmentResult, deriveEquipment, proficiencyKeys } from "./equipment";
import {
  exhaustedHitPoints,
  exhaustedSpeed,
  exhaustionId,
  exhaustionLevel,
  exhaustionModifiers,
} from "./exhaustion";
import { type FeatureValue, deriveFeatureValues } from "./featureValues";
import { type HouseRules, NO_HOUSE_RULES, exhaustionRuleset, houseFeatEntry } from "./houseRules";
import { type AppliedModifier, appliedModifiers, total } from "./modifiers";
import { type Movement, deriveMovement, deriveSenses } from "./movement";
import { type CasterInput, casterKind, slotPools, unmetPrerequisites } from "./multiclass";
import { type OptionNeed, checkNeeds, needsOf } from "./optionNeeds";
import { originLanguagesEntry } from "./originLanguages";
import { OVERRIDE, numberOverride } from "./overrides";
import { type ClassFact, type ClassResource, type ExtraDamage, classResources } from "./resources";
import { inRuleset, ownedBy, subclassOf } from "./rulesets";
import { type FeatureSource, featureSources } from "./sources";
import type { SpellBonus, SpellHealing } from "./spellRolls";
import { type SpellLists, deriveSpellLists } from "./spells";
import { type Spend, deriveSpends } from "./spends";
import { subclassDataOn } from "./subclass";
import { withSubclassCasting } from "./subclassCasting";
import { countedBy, deriveFreeSpells, deriveUses, withFeatureSettings } from "./uses";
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

function lookup(index: PackIndex, id: string, warnings: Warning[]): Entry | undefined {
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

function defensesOf(effects: Effect[], byHand?: ExtraDefense[]): DerivedSheet["defenses"] {
  const found: DerivedSheet["defenses"] = { resistance: [], immunity: [], vulnerability: [] };
  for (const e of effects) {
    if (e.type === "defense" && !found[e.kind].includes(e.damage)) found[e.kind].push(e.damage);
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

function overrideNumber(character: Character, key: string): number | undefined {
  const value = character.overrides[key];
  return typeof value === "number" ? value : undefined;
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
  const sheet = beast
    ? withBeastChecks(deriveForm(inBeastShape(character, beast), index, rules), beast)
    : deriveForm(character, index, rules);
  return withFeatureSettings(sheet, character.featureSettings, index);
}

function deriveForm(character: Character, index: PackIndex, rules: HouseRules): DerivedSheet {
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

  // The features a class has reached, and its subclass's, add their effects and offer their
  // choices (a fighting style) like species and background do. A choice whose size grows with
  // the class (invocations, metamagic) takes its size from the class table.
  const reached: Entry[] = [];
  for (const { cl, entry } of classEntries) {
    if (!entry) continue;
    const ids: string[] = [];
    for (const l of classData(entry).levels) if (l.level <= cl.level) ids.push(...l.features);
    const sub = cl.subclassId ? index.get(cl.subclassId) : undefined;
    if (sub && subclassOf(sub, cl.classId))
      for (const l of subclassDataOn(sub, cl.classId).levels)
        if (l.level <= cl.level) ids.push(...l.features);
    const row = classData(entry).levels.find((l) => l.level === cl.level);
    for (const id of ids) {
      const feature = index.get(id);
      if (feature) reached.push(sizeChoices(feature, row?.classSpecific));
    }
  }
  /**
   * The level that counts for what an entry gives: its class's, or the whole character's. A feature of the 2024 SRD
   * names only its subclass: the class is the subclass's (Land's Aid grows with the Druid level, not the total).
   */
  const levelOf = (source: string) => {
    const data = index.get(source)?.data;
    const owner =
      data?.class ??
      (typeof data?.subclass === "string" ? index.get(data.subclass)?.parent : undefined);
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
  const activeSpells = (character.play.activeSpells ?? []).flatMap((id) => {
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
      ...reached,
    ],
    {
      index,
      selections: character.selections,
      warnings,
      levelOf,
      ruleset: character.ruleset,
      // The weapons a second class brings count for the masteries it offers (added to the sheet below).
      proficientIn: others.flatMap(({ entry }) =>
        entry ? classData(entry).multiclassing.proficiencies : [],
      ),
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
  const proficiencyBonus =
    overrideNumber(character, "proficiencyBonus") ?? proficiencyBonusForLevel(level);

  // Ability Score Improvements: +2 to one ability or +1 to two different ones, per slot.
  const asiAvailable = classEntries.reduce((sum, { cl, entry }) => {
    const row = entry && classData(entry).levels.find((l) => l.level === cl.level);
    return sum + (row?.abilityScoreImprovements ?? 0);
  }, 0);
  // Feats take their improvements first; the rest of the slots are ability increases.
  if (character.asi.length + featIds.length > asiAvailable)
    warn(warnings, "asiTooMany", { available: asiAvailable });
  let asiUsed = Math.min(featIds.length, asiAvailable);
  character.asi.slice(0, Math.max(0, asiAvailable - featIds.length)).forEach((slot, i) => {
    if (new Set(slot).size !== slot.length) {
      warn(warnings, "asiInvalid", { slot: i + 1 });
      return;
    }
    asiUsed += 1;
    for (const ability of slot) {
      effects.push({ type: "abilityBonus", ability, value: slot.length === 1 ? 2 : 1 });
    }
  });

  // Abilities
  const abilities = {} as Record<Ability, AbilityResult>;
  /** The highest an ability may go: 20, or what a feature raises it to (a barbarian's 24). */
  const limits = {} as Record<Ability, number>;
  for (const ability of ABILITIES) {
    const base = character.abilityBase[ability];
    const bonuses = effects.flatMap((e) =>
      e.type === "abilityBonus" && e.ability === ability ? [e] : [],
    );
    // A bonus without a maximum (an ability score increase) adds in full: a score above 20 is warned about.
    // A bonus with one ("to a maximum of 20", a barbarian's 24) does not take the score past it, nor
    // lowers a score already higher. The higher maximums come first: a barbarian's Con 16 is 20 with
    // Primal Champion, and a belt's "+2, to a maximum of 20" adds nothing to that.
    const uncapped = bonuses.reduce((sum, e) => (e.max === undefined ? sum + e.value : sum), base);
    let raised = uncapped;
    for (const e of bonuses
      .filter((b) => b.max !== undefined)
      .sort((a, b) => (b.max ?? 0) - (a.max ?? 0)))
      raised = Math.max(raised, Math.min(raised + e.value, e.max ?? 20));
    const bonus = raised - base;
    const override = overrideNumber(character, `ability.${ability}`);
    const overridden = override !== undefined;
    const floor = effects.reduce(
      (most, e) =>
        e.type === "abilityFloor" && e.ability === ability ? Math.max(most, e.value) : most,
      0,
    );
    const score = override ?? Math.max(raised, floor);
    // A score an item sets (a belt of giant strength's 29) is allowed, like a raised maximum.
    limits[ability] = bonuses.reduce((most, e) => Math.max(most, e.max ?? 20), Math.max(20, floor));
    // Too high also when the increases alone pass 20 before a raised maximum hides it.
    if (!overridden && (score > limits[ability] || uncapped > Math.max(20, floor)))
      warn(warnings, "abilityTooHigh", { ability, score });
    abilities[ability] = {
      base,
      bonus: overridden ? bonus : score - base,
      score,
      modifier: abilityModifier(score),
      overridden,
    };
  }

  // A feat may ask for minimum ability scores. Its other prerequisites (a level, a feature: the 2024 Grappler asks
  // for the 4th level) are written in the same list and are the picker's to check (`needsOf`), not warned about here.
  for (const entry of chosen) {
    if (entry.kind !== "feat") continue;
    const listed = entry.data.prerequisites;
    const needs = (Array.isArray(listed) ? listed : []).filter(
      (n): n is { ability: Ability; minimum: number } =>
        typeof n?.minimum === "number" && ABILITIES.includes(n?.ability),
    );
    for (const need of needs) {
      if (abilities[need.ability].score < need.minimum)
        warn(warnings, "featPrerequisite", {
          feat: entry.id,
          ability: need.ability,
          minimum: need.minimum,
        });
    }
  }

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

  // Hit points, features, spellcasting
  const conMod = abilities.con.modifier;
  let hp = 0;
  const hitDice: Record<string, number> = {};
  const features: string[] = [];
  const casters: SpellcastingResult[] = [];
  const casterInputs: CasterInput[] = [];
  const resources: ClassResource[] = customResources(character.custom ?? []);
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
        casterInputs.push({ kind, level: cl.level, ownSlots: castRow.spellSlots });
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
          added: sourced.flatMap(({ effect }) =>
            effect.type === "spellList" &&
            (!effect.classes || effect.classes.some((c) => ownedBy(c, cl.classId)))
              ? [{ spells: effect.spells, fromClasses: effect.fromClasses ?? [] }]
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
  const hpOverride = overrideNumber(character, "hp.max");
  // Several casting classes share their slots; each class keeps its own spell lists.
  const pools = slotPools(casterInputs);
  // The slots a sorcerer made from sorcery points count with the others until a long rest.
  const created = character.play.createdSlots;
  const slots = created ? pools.slots.map((n, i) => n + (created[i] ?? 0)) : pools.slots;
  for (const caster of casters) if (caster.reserve === undefined) caster.spellSlots = slots;
  const spellcasting = casters[0];
  const alwaysPrepared = casters.flatMap((c) => c.lists.alwaysPrepared);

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

  // Proficiencies and traits
  const proficiencies = Object.fromEntries(
    PROFICIENCY_CATEGORIES.map((c) => [c, [] as string[]]),
  ) as Record<ProficiencyCategory, string[]>;
  const traits: string[] = [];
  // A feat that a species, background or class gives (or lets you pick) is listed as a feat.
  const givenFeats: string[] = [];
  for (const effect of effects) {
    if (effect.type === "proficiency") {
      const list = proficiencies[effect.category];
      if (!list.includes(effect.target)) list.push(effect.target);
    } else if (effect.type === "trait") {
      if (index.get(effect.id)?.kind === "feat") {
        if (!givenFeats.includes(effect.id)) givenFeats.push(effect.id);
      } else if (!traits.includes(effect.id)) traits.push(effect.id);
    }
  }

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
    martialArts: extraDamage.find((e) => e.kind === "martialArts")?.dice,
    featIds: [
      ...new Set([...chosen.filter((e) => e.kind === "feat").map((e) => e.id), ...givenFeats]),
    ],
  });

  // Expertise doubles the proficiency bonus of skills the character is proficient in.
  const expertise = new Set<string>();
  for (const effect of effects) {
    if (effect.type !== "expertise") continue;
    const isSkill = index.has(`${character.ruleset}:skill/${effect.skill}`);
    if (isSkill && !held.has(`skill:${effect.skill}`))
      warn(warnings, "expertiseNeedsProficiency", {
        skill: `${character.ruleset}:skill/${effect.skill}`,
      });
    else if (isSkill) expertise.add(effect.skill);
  }
  const halves = effects.flatMap((e) =>
    e.type === "halfProficiency"
      ? [{ round: e.round, ...(e.abilities && { abilities: e.abilities }) }]
      : [],
  );

  // What an option asks of the character (an invocation: a level, a pact, a cantrip): each option
  // of a choice says whether it is met, and one that is picked without it is warned about.
  const heldNow = new Set<string>([
    ...heldIds,
    ...reached.map((e) => e.id),
    ...traits,
    ...character.classes.flatMap((cl) => [cl.classId, cl.subclassId ?? ""]),
    ...Object.values(character.choices),
    ...Object.values(character.spells).flatMap((l) => [...l.cantrips, ...l.known, ...l.prepared]),
    ...alwaysPrepared,
    ...sourced.flatMap(({ effect }) => (effect.type === "grantSpell" ? [effect.spell] : [])),
  ]);
  const scores = Object.fromEntries(Object.entries(abilities).map(([id, a]) => [id, a.score]));
  for (const choice of choices) {
    if (choice.grants !== "trait" && choice.grants !== "feat") continue;
    // A feat is asked for the level of the character, a feature of a class for the level in it.
    const state = {
      level: choice.grants === "feat" ? level : levelOf(choice.source),
      held: heldNow,
      scores,
    };
    const needs: Record<string, OptionNeed> = {};
    for (const option of choice.options) {
      const expression = needsOf(index.get(option));
      if (expression)
        needs[option] = { expression, met: checkNeeds(expression, state, (w) => index.has(w)).met };
    }
    if (Object.keys(needs).length > 0) choice.needs = needs;
    for (const id of choice.selected) {
      const need = needs[id];
      if (!need || need.met) continue;
      for (const word of checkNeeds(need.expression, state, (w) => index.has(w)).missing) {
        if ("level" in word) {
          warn(warnings, "optionLevel", { option: id, level: word.level });
        } else if ("ability" in word) {
          // A score a feat asks for is warned about as `featPrerequisite`.
        } else {
          const isSpell = index.get(word.id)?.kind === "spell";
          warn(warnings, isSpell ? "optionSpell" : "optionFeature", {
            option: id,
            ...(isSpell ? { spell: word.id } : { feature: word.id }),
          });
        }
      }
    }
  }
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
    saveBonus: total(appliedModifiers(sourced, "save", saveState)),
    skillBonus: (slug) =>
      total(
        // A bonus to a skill can read an ability modifier (the Thaumaturge and the Magician: Wisdom, at least +1).
        appliedModifiers(sourced, "skill", saveState).filter((m) => !m.skill || m.skill === slug),
      ),
  });
  const baseSpeed = chosen.find((e) => e.kind === "species")?.data.speed;
  const state = {
    armor: equipment.armor,
    levelOf,
    abilityModifier: (a: Ability) => abilities[a].modifier,
    proficiencyBonus,
  };
  const speedMods = appliedModifiers(sourced, "speed", state);
  const initiativeMods = appliedModifiers(sourced, "initiative", state);
  const hpMods = appliedModifiers(sourced, "hpPerLevel", state);
  const hpFlat = appliedModifiers(sourced, "hp", state);
  // A bonus to the spell attack and the save DC of items and features, unless forced in Free edit.
  const spellAttackMods = appliedModifiers(sourced, "spellAttack", state);
  const spellDcMods = appliedModifiers(sourced, "spellDc", state);
  // A bonus to every skill is told on the sheet; one for a single skill is only in its number.
  const skillMods = appliedModifiers(sourced, "skill", state).filter((m) => !m.skill);
  const saveMods = appliedModifiers(sourced, "save", saveState);
  for (const caster of casters) {
    if (numberOverride(character.overrides, OVERRIDE.spellAttack) === undefined)
      caster.attackBonus += total(spellAttackMods);
    if (numberOverride(character.overrides, OVERRIDE.spellSaveDc) === undefined)
      caster.saveDc += total(spellDcMods);
  }
  // A multiplier of the speed (Haste) comes after the bonuses.
  const speedFactor = Math.max(
    1,
    ...sourced.flatMap(({ effect }) => (effect.type === "speedMultiplier" ? [effect.value] : [])),
  );
  const plainSpeed =
    overrideNumber(character, "speed") ??
    (typeof baseSpeed === "number" ? (baseSpeed + total(speedMods)) * speedFactor : undefined);
  // The 2014 exhaustion halves the speed and then takes it away; the 2024 one is a modifier that cannot go under 0.
  const speed =
    plainSpeed === undefined ? undefined : exhaustedSpeed(tiredBy, exhaustion, plainSpeed);
  const movement =
    speed === undefined ? {} : deriveMovement(sourced, state, speed, total(speedMods), speedFactor);
  const senses = deriveSenses(sourced, state);
  // A feature of a class counts that class's levels; a trait of the species counts all of them.
  const hpBonus = hpMods.reduce((sum, m) => {
    const owner = index.get(m.source)?.data.class;
    const levels = owner
      ? (character.classes.find((cl) => ownedBy(owner, cl.classId))?.level ?? 0)
      : level;
    return sum + m.value * levels;
  }, 0);

  // Where each bonus comes from, once, for the sheet to show.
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
  for (const m of [
    ...speedMods,
    ...initiativeMods,
    ...hpMods,
    ...hpFlat,
    ...spellAttackMods,
    ...spellDcMods,
    ...skillMods,
    ...saveMods,
  ])
    note(m);
  for (const attack of [...equipment.attacks, ...(equipment.unarmed ? [equipment.unarmed] : [])])
    for (const m of attack.modifiers ?? []) note(m);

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
      const owner = index.get(source)?.data.class;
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
  resources.push(
    ...deriveUses(sourced, valueState, reserveRecharge).filter(
      (r) => r.kind !== "feature" || !r.entry || !countedBy(fromTable, r.entry),
    ),
    ...deriveFreeSpells(sourced, levelOf),
  );

  return {
    ...equipment,
    ...checks,
    martialSaveDc:
      overrideNumber(character, OVERRIDE.martialSaveDc) ??
      8 + proficiencyBonus + Math.max(abilities.str.modifier, abilities.dex.modifier),
    initiative:
      overrideNumber(character, "initiative") ??
      abilities.dex.modifier + halfBonus(halves, "dex", proficiencyBonus) + total(initiativeMods),
    bonuses,
    ...(speed !== undefined && { speed }),
    ...(size !== undefined && { size }),
    movement,
    senses,
    level,
    proficiencyBonus,
    abilities,
    hitPoints: {
      max: hpOverride ?? exhaustedHitPoints(tiredBy, exhaustion, hp + hpBonus + total(hpFlat)),
      overridden: hpOverride !== undefined,
      hitDice,
    },
    proficiencies,
    traits,
    defenses: defensesOf(effects, character.extraDefenses),
    damageReductions: [...equipment.damageReductions, ...handReductions(character.extraDefenses)],
    features: [...new Set(features)],
    featureSources: featureSources(index, character, sourced),
    conditionImmunities: [
      ...new Set(
        effects.flatMap((e) =>
          e.type === "conditionImmunity" ? [`${character.ruleset}:condition/${e.condition}`] : [],
        ),
      ),
    ],
    critRange: Math.min(20, ...effects.flatMap((e) => (e.type === "critRange" ? [e.min] : []))),
    attacksPerAction: Math.max(
      1,
      ...sourced.flatMap(({ effect, source }) =>
        effect.type === "extraAttack" &&
        (effect.minLevel === undefined || levelOf(source) >= effect.minLevel)
          ? [effect.attacks]
          : [],
      ),
    ),
    rollDice: sourced.flatMap(({ effect, source }) =>
      effect.type === "rollDie"
        ? [{ die: effect.die, on: effect.on, source, ...(effect.once && { once: true }) }]
        : [],
    ),
    checkBoosts: sourced.flatMap(({ effect, source }) =>
      effect.type === "checkBoost"
        ? [{ feature: source, dice: effect.dice, spends: effect.spends }]
        : [],
    ),
    selfHeals: Object.fromEntries(
      sourced.flatMap(({ effect, source }) =>
        effect.type === "selfHeal"
          ? [
              [
                source,
                {
                  ...((effect.martialArts
                    ? extraDamage.find((e) => e.kind === "martialArts")?.dice
                    : effect.dice) && {
                    dice: effect.martialArts
                      ? extraDamage.find((e) => e.kind === "martialArts")?.dice
                      : effect.dice,
                  }),
                  bonus:
                    (effect.perLevel ?? 0) * levelOf(source) +
                    (effect.plus ? abilities[effect.plus].modifier : 0),
                  ...(effect.minimum !== undefined && { minimum: effect.minimum }),
                },
              ],
            ]
          : [],
      ),
    ),
    proficientSkillFloor: Math.max(
      0,
      ...effects.flatMap((e) => (e.type === "d20Floor" ? [e.value] : [])),
    ),
    featureValues: deriveFeatureValues(sourced, valueState),
    attunement: { used: attuned, max: attunementMax },
    spends: deriveSpends(sourced, resources, (entry) => {
      const owner = index.get(entry)?.data.class;
      return character.classes.find((cl) => ownedBy(owner, cl.classId))?.classId;
    }),
    ...(spellcasting && { spellcasting }),
    spellcasters: casters,
    resources,
    hiddenFeatures: [],
    superseded: {},
    facts,
    extraDamage: [
      ...extraDamage,
      ...sourced.flatMap(({ effect, source }) => {
        if (effect.type !== "extraDamage") return [];
        const step = effect.steps
          .filter((x) => levelOf(source) >= x.minLevel)
          .sort((a, b) => b.minLevel - a.minLevel)[0];
        return step
          ? [
              {
                kind: "feature" as const,
                entry: source,
                dice: step.dice,
                damageType: effect.damageType,
                note: effect.note,
              },
            ]
          : [];
      }),
    ],
    spellSlots: slots,
    ...(pools.pact && { pactSlots: pools.pact }),
    choices,
    grantedSpells: [
      ...new Set(
        sourced.flatMap(({ effect, source }) =>
          effect.type === "grantSpell" &&
          (effect.minLevel === undefined || levelOf(source) >= effect.minLevel)
            ? [effect.spell]
            : [],
        ),
      ),
    ],
    grantedCasting: grantedCastingOf(sourced, levelOf, abilities, proficiencyBonus, {
      attack: total(spellAttackMods),
      dc: total(spellDcMods),
    }),
    held: [...heldNow],
    weaponMasteries: [
      ...new Set(
        sourced.flatMap(({ effect }) => (effect.type === "weaponMastery" ? [effect.item] : [])),
      ),
    ],
    atWillSpells: [
      ...new Set(
        sourced.flatMap(({ effect, source }) =>
          effect.type === "grantSpell" &&
          effect.atWill &&
          (effect.minLevel === undefined || levelOf(source) >= effect.minLevel)
            ? [effect.spell]
            : [],
        ),
      ),
    ],
    spellHealing: sourced.reduce<SpellHealing>(
      (sum, { effect }) =>
        effect.type === "spellHealing"
          ? {
              plusSlotLevel: sum.plusSlotLevel + (effect.plusSlotLevel ?? 0),
              maxDice: sum.maxDice || effect.maxDice === true,
              selfPlusSlotLevel: sum.selfPlusSlotLevel + (effect.selfPlusSlotLevel ?? 0),
            }
          : sum,
      { plusSlotLevel: 0, maxDice: false, selfPlusSlotLevel: 0 },
    ),
    spellDamage: sourced.flatMap(({ effect }) =>
      effect.type === "spellDamage"
        ? [
            {
              value: abilities[effect.plus].modifier,
              once: effect.once === true,
              ...(effect.spell && { spell: effect.spell }),
              ...(effect.school && { school: effect.school }),
              ...(effect.damageType && { damageType: effect.damageType }),
            },
          ]
        : [],
    ),
    feats: withoutOpenedFeats(
      [...new Set([...chosen.filter((e) => e.kind === "feat").map((e) => e.id), ...givenFeats])],
      index,
      sourced,
    ),
    asi: { available: asiAvailable, used: asiUsed },
    warnings,
  };
}
