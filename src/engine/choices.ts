import type { Ability, CreatureSize, Effect, Entry, ProficiencyCategory } from "../data/schema";
import type { PackIndex } from "./derive";
import type { OptionNeed } from "./optionNeeds";
import { evaluateRequirements } from "./requirements";
import {
  inEdition,
  localizeSpells,
  offeredIn,
  onSpellList,
  repeatsSrd52Spell,
  writtenForOther,
} from "./rulesets";
import { type Warning, warn } from "./warnings";

type ChoiceEffect = Extract<Effect, { type: "choice" }>;

/** A choice offered by species, class, background or a trait, with the current picks applied. */
export interface PendingChoice {
  /** Key under which the picks are stored in `Character.selections`. */
  key: string;
  /** The entry that offers the choice. */
  source: string;
  id: string;
  grants: ChoiceGrant;
  choose: number;
  /** For an `increaseWay` choice: the abilities the increase is among. */
  among?: Ability[];
  /** Ability bonus per pick, for `abilityBonus` choices. */
  value?: number;
  options: string[];
  /** A choice of spells to cast as rituals. */
  ritual?: boolean;
  /** A choice of spells that are among those the class's table says it knows. */
  countsAsKnown?: boolean;
  /**
   * A choice of spells that only adds a way to cast them (at will, once without a slot, as a ritual), so a spell the
   * character has already is a fair pick: Spell Mastery, Signature Spells, the 2014 Magic Initiate.
   */
  addsCasting?: boolean;
  /** For a choice of features: what each option asks for, when it asks for something. */
  needs?: Record<string, OptionNeed>;
  /** Picks that are valid options, at most `choose` of them. */
  selected: string[];
  remaining: number;
}

/** What a choice gives; `increaseWay` is the way of taking an `abilityIncrease`, which no pack writes as a choice. */
export type ChoiceGrant = ChoiceEffect["grants"] | "increaseWay";

/** The ways of taking an `abilityIncrease`: +2 and +1, or +1 to three abilities. They are kept in the selections. */
export const INCREASE_WAYS = ["2-1", "1-1-1"] as const;

/** An effect with the entry it comes from, so the sheet can say where a number comes from. */
export interface SourcedEffect {
  effect: Effect;
  source: string;
}

export interface Collected {
  /** Every effect in force: direct ones, those of expanded traits and those of chosen options. */
  effects: Effect[];
  /** The same effects, each with the entry that gave it. */
  sourced: SourcedEffect[];
  choices: PendingChoice[];
  /** Every entry the walk met and every flag that was set. */
  seen: ReadonlySet<string>;
}

interface Input {
  index: PackIndex;
  selections: Record<string, string[]>;
  warnings: Warning[];
  /** The level that counts for what an entry gives; without it a trait that comes at a level is given at once. */
  levelOf?: (source: string) => number;
  /** The character's edition: an open choice lists only the feats of that edition's SRD and of added packs. */
  ruleset?: string;
  /**
   * Proficiencies the character has outside the entries walked (`weapon:martial-weapons`): those of a class taken as
   * a second one, which derive adds afterwards. A choice of weapon masteries counts them.
   */
  proficientIn?: readonly string[];
}

/** The id without the number that makes it unique within its pack. */
export const withoutNumber = (id: string) => id.replace(/-\d+$/, "");

/** An id without the pack that holds it: the same content imported twice has two packs. */
const withoutPack = (id: string) => withoutNumber(id.slice(id.indexOf(":") + 1));

/**
 * The only option that has the id of `picked` apart from the number and the pack, if there is
 * just one: a choice made on a pack that was imported again is found in the new one.
 */
function renumbered(picked: string, options: string[]): string | undefined {
  const same = options.filter((o) => withoutPack(o) === withoutPack(picked));
  if (same.length === 1) return same[0];
  // What older imports wrote in Aurora's way: `skill:animalhandling`, `tool:vehicles-land`,
  // `tool:set-proficiency-dice-set`.
  const [category, word = ""] = picked.replace(":set-proficiency-", ":").split(":");
  const bare = (slug: string) => slug.replace(/-/g, "");
  const turned = word.split("-").reverse().join("-");
  if (category !== "skill" && category !== "tool") return undefined;
  return options.find((o) => {
    const [kind, slug = ""] = o.split(":");
    return kind === category && (bare(slug) === bare(word) || slug === turned);
  });
}

/**
 * The options of a choice: what it lists, or every feat when a feat choice lists none, or every
 * spell of the level it names when a spell choice has a `spellLevel` and lists none (the cantrips
 * of the Pact of the Tome come from the list of any class), or every language a person can learn
 * when a language choice lists none.
 */
function optionsOf(
  index: PackIndex,
  choice: ChoiceEffect,
  ruleset?: string,
  picks: readonly string[] = [],
): string[] {
  // Of what a book has in both editions, the version of the character's; one picked before stays. A list written
  // out (the spells of a class that a 2024 feat of Aurora offers) loses only the other edition's version: its
  // 2014 SRD spells are there for a 2024 character too, who gets their 2024 twins.
  const otherEdition = (e: Entry | undefined) =>
    ruleset !== undefined && writtenForOther(e, ruleset) && !picks.includes(e?.id ?? "");
  const offered = (e: Entry) => !ruleset || offeredIn(e, ruleset) || picks.includes(e.id);
  if (choice.from.length > 0) {
    const listed = choice.from.filter((id) => !otherEdition(index.get(id)));
    if (choice.grants !== "feat" || !choice.featCategory) return listed;
    // The feats of the category that a pack adds (the styles of a book), after the ones the choice lists.
    // A style the book prints and the SRD has too (Archery) is not offered twice.
    const sameName = new Set(listed.map(withoutPack));
    const more = [...index.values()]
      .filter(
        (e) =>
          e.kind === "feat" &&
          e.data.category === choice.featCategory &&
          !e.data.variantOf &&
          !listed.includes(e.id) &&
          !sameName.has(withoutPack(e.id)) &&
          offered(e),
      )
      .map((e) => e.id);
    return [...listed, ...more];
  }
  // A version of a feat that something else gives (Magic Initiate (Wizard) of the Sage) is not offered on its own.
  if (choice.grants === "feat")
    return [...index.values()]
      .filter((e) => e.kind === "feat" && !e.data.variantOf && offered(e))
      .map((e) => e.id);
  if (
    choice.grants === "spell" &&
    (choice.spellLevel !== undefined || choice.spellUpTo !== undefined)
  ) {
    // A feature of a book names the 2014 class: a 2024 character picks from the 2024 one's list.
    const spellClass =
      choice.spellClass && ruleset === "srd52"
        ? inEdition(choice.spellClass, ruleset, index)
        : choice.spellClass;
    const found = [...index.values()].filter((e) => {
      if (e.kind !== "spell" || !offered(e)) return false;
      const level = typeof e.data.level === "number" ? e.data.level : 0;
      if (choice.spellLevel !== undefined && level !== choice.spellLevel) return false;
      if (choice.spellUpTo !== undefined && level > choice.spellUpTo) return false;
      if (choice.ritual && e.data.ritual !== true) return false;
      return !spellClass || onSpellList(e, spellClass, index, picks.includes(e.id));
    });
    const ids = new Set(found.map((e) => e.id));
    return found.filter((e) => picks.includes(e.id) || !repeatsSrd52Spell(e, ids)).map((e) => e.id);
  }
  // A language "of your choice": every one a person can learn, of the app and of the packs loaded. The secret
  // languages (Druidic, Thieves' Cant) and the monsters' ones of a book are not; a language without a type is.
  if (choice.grants === "language")
    return [
      ...new Set(
        [...index.values()]
          .filter(
            (e) =>
              e.kind === "language" &&
              offered(e) &&
              !OUT_OF_REACH_LANGUAGES.has(String(e.data.type ?? "")),
          )
          // The slug a grant of the language names: a second language of one name in a pack is
          // numbered (`minotaur-2`), the proficiency is the name's.
          .map((e) => (e.id.split("/")[1] ?? e.id).replace(/-\d+$/, "")),
      ),
    ];
  return choice.from;
}

/** The types of language that a choice "of your choice" does not offer (see `optionsOf`). */
const OUT_OF_REACH_LANGUAGES = new Set(["secret", "monster"]);

/** The effect that picking `option` of a choice results in. */
function grantEffect(choice: ChoiceEffect, option: string): Effect {
  switch (choice.grants) {
    case "proficiency": {
      const [category, target] = option.split(":") as [ProficiencyCategory, string];
      return { type: "proficiency", category, target };
    }
    case "language":
      return { type: "proficiency", category: "language", target: option };
    case "abilityBonus":
      return { type: "abilityBonus", ability: option as Ability, value: choice.value ?? 1 };
    case "spell":
      return {
        type: "grantSpell",
        spell: option,
        ...(choice.free && { free: true }),
        ...(choice.rest && { rest: choice.rest }),
        ...(choice.atWill && { atWill: true }),
      };
    case "trait":
    case "feat":
      return { type: "trait", id: option };
    case "expertise":
      // The Studio writes the options of expertise as it does a proficiency's (`skill:stealth`).
      return { type: "expertise", skill: bareSkill(option) };
    case "mastery":
      return { type: "weaponMastery", item: option };
    case "size":
      return { type: "size", size: option as CreatureSize };
    case "spellAbility":
      return { type: "spellAbility", ability: option as Ability };
  }
}

/**
 * Whether a choice of spells only adds a way to cast them (see `PendingChoice.addsCasting`). Signature Spells is the
 * one that gives the cast back on a short rest. In 2024 a spell that a feat or a book gives is always prepared, and
 * the slots cast it too; in 2014 it is mostly cast once a day, or as a ritual, unless it is among the spells known.
 */
function addsCasting(choice: ChoiceEffect, ruleset: string | undefined): boolean {
  if (choice.grants !== "spell") return false;
  if (choice.atWill || choice.rest === "short") return true;
  return ruleset !== "srd52" && !choice.countsAsKnown;
}

/** Walks without an end come only from requirements that contradict one another; a chain is settled long before. */
const MAX_PASSES = 16;

/**
 * Walks the effects of the given entries. Traits are followed into their own effects (each
 * once), and choices are resolved against the character's selections, so a picked option
 * contributes its effect exactly like a fixed one.
 */
export function collectEffects(entries: Entry[], input: Input, alsoHeld: string[] = []): Collected {
  // Effects behind a requirement (`when`) depend on what is held, and what is held depends on
  // the effects that apply (a trait, a flag). Walk again with what the last walk found until it
  // stops changing; a walk that met no requirement is final at once.
  let held = new Set([...entries.map((e) => e.id), ...alsoHeld]);
  for (let pass = 1; ; pass++) {
    const warnings: Warning[] = [];
    const walk = walkEffects(entries, { ...input, warnings }, held);
    const next = new Set([...alsoHeld, ...walk.seen]);
    const settled =
      !walk.gated ||
      pass >= MAX_PASSES ||
      (next.size === held.size && [...next].every((id) => held.has(id)));
    if (settled) {
      input.warnings.push(...warnings);
      return walk;
    }
    held = next;
  }
}

function walkEffects(
  entries: Entry[],
  { index, selections, warnings, levelOf, ruleset, proficientIn }: Input,
  held: ReadonlySet<string>,
): Collected & { seen: Set<string>; gated: boolean } {
  const effects: Effect[] = [];
  const sourced: SourcedEffect[] = [];
  const choices: PendingChoice[] = [];
  const expanded = new Set<string>();
  const seen = new Set<string>(entries.map((e) => e.id));
  let gated = false;

  const expandTrait = (id: string) => {
    if (expanded.has(id)) return;
    expanded.add(id);
    seen.add(id);
    const trait = index.get(id);
    if (!trait) {
      warn(warnings, "unknownEntry", { id });
      return;
    }
    for (const effect of trait.effects) apply(effect, trait.id);
  };

  // The abilities that the ability increases of an entry have taken: "+2 to one and +1 to
  // another" means another, so a later increase of the same entry cannot pick the same one.
  const taken = new Map<string, Set<string>>();

  // A choice of weapon masteries or of expertise is resolved last, when every proficiency is known: the 2024 rules
  // give the mastery of a kind of weapon the character is proficient with, and both editions double the bonus of
  // a skill (or the rogue's thieves' tools) the character is proficient in. Neither grants a proficiency, so
  // waiting changes nothing else. They keep their order, so a second expertise sees what the first took.
  const deferred: [ChoiceEffect, string][] = [];
  let late = false;

  // `group` says which increases exclude each other: those of one entry, or the picks of one `abilityIncrease`.
  const resolve = (choice: ChoiceEffect, source: string, group = source) => {
    if ((choice.grants === "mastery" || choice.grants === "expertise") && !late) {
      deferred.push([choice, source]);
      return;
    }
    const key = `${source}/${choice.id}`;
    const selected: string[] = [];
    const used = choice.grants === "abilityBonus" ? taken.get(group) : undefined;
    const picks = selections[key] ?? [];
    const all = optionsOf(index, choice, ruleset, picks).filter((o) => !used?.has(o));
    // A language of your choice is not one the character already speaks (the human's Common): those
    // are not offered, though a pick made before stays.
    const spoken =
      choice.grants === "language" && choice.from.length === 0
        ? new Set(
            effects.flatMap((e) =>
              e.type === "proficiency" && e.category === "language" ? [e.target] : [],
            ),
          )
        : undefined;
    // A weapon the character is not proficient with is not offered for a mastery, though a pick made before stays.
    const trained =
      choice.grants === "mastery" ? weaponProficiencies(effects, proficientIn) : undefined;
    // Expertise is offered only for a skill or tool the character is proficient in and has no expertise in yet.
    const skilled =
      choice.grants === "expertise" ? skillProficiencies(sourced, proficientIn) : undefined;
    const options = all.filter(
      (o) =>
        picks.includes(o) ||
        ((!spoken || !spoken.has(o)) &&
          (!trained || proficientWith(index.get(o), trained)) &&
          (!skilled ||
            (skilled.proficient.has(bareSkill(o)) && !skilled.expert.has(bareSkill(o))))),
    );
    for (const picked of picks) {
      // An entry that was numbered differently when the pack was imported again (`charisma-2`
      // became `charisma-11`) is the one option of the choice with the same name.
      const option = options.includes(picked) ? picked : renumbered(picked, options);
      // An ability that an earlier increase took is left unpicked, without a warning: the
      // earlier one was changed to it after this one was made.
      if (!option && used?.has(picked)) continue;
      if (!option) warn(warnings, "invalidChoice", { source, option: picked });
      else if (selected.includes(option)) continue;
      else if (selected.length >= choice.choose) warn(warnings, "tooManyChoices", { source });
      else selected.push(option);
    }
    choices.push({
      key,
      source,
      id: choice.id,
      grants: choice.grants,
      choose: choice.choose,
      ...(choice.value !== undefined && { value: choice.value }),
      ...(choice.ritual && { ritual: true }),
      ...(choice.countsAsKnown && { countsAsKnown: true }),
      ...(addsCasting(choice, ruleset) && { addsCasting: true }),
      options,
      selected,
      remaining: choice.choose - selected.length,
    });
    if (choice.grants === "abilityBonus") taken.set(group, new Set([...(used ?? []), ...selected]));
    for (const option of selected) apply(grantEffect(choice, option), source);
  };

  // How many ability increases each entry has had so far, so that a second one has picks of its own. Those that do
  // not apply (a requirement not met, too few abilities) count too: the picks of the others must not move.
  const increases = new Map<string, number>();
  const countIncrease = (source: string): number => {
    const n = (increases.get(source) ?? 0) + 1;
    increases.set(source, n);
    return n;
  };
  const countUnmet = (list: readonly Effect[], source: string) => {
    for (const e of list) {
      if (e.type === "abilityIncrease") countIncrease(source);
      else if (e.type === "when") countUnmet(e.effects, source);
    }
  };

  /** The choice of how to take an ability increase, then the picks that way asks for. */
  const increase = (written: readonly Ability[], source: string) => {
    const among = [...new Set(written)];
    const n = countIncrease(source);
    if (among.length < 3) return;
    // Not `ability-increase`: the 2024 SRD backgrounds, and the copies of them, have a choice of that name.
    const id = n === 1 ? "increase-way" : `increase-way-${n}`;
    const key = `${source}/${id}`;
    const options: string[] = [...INCREASE_WAYS];
    const picks = selections[key] ?? [];
    for (const option of picks)
      if (!options.includes(option)) warn(warnings, "invalidChoice", { source, option });
    const way = picks.find((p) => options.includes(p));
    choices.push({
      key,
      source,
      id,
      grants: "increaseWay",
      choose: 1,
      among,
      options,
      selected: way ? [way] : [],
      remaining: way ? 0 : 1,
    });
    const pick = (name: string, choose: number, value: number) =>
      resolve(
        {
          type: "choice",
          id: `${id}-${name}`,
          choose,
          grants: "abilityBonus",
          from: among,
          value,
        },
        source,
        key,
      );
    if (way === "2-1") {
      pick("plus-2", 1, 2);
      pick("plus-1", 1, 1);
    } else if (way === "1-1-1") {
      // Three abilities leave nothing to pick.
      if (among.length === 3)
        for (const ability of among) apply({ type: "abilityBonus", ability, value: 1 }, source);
      else pick("plus-1-each", 3, 1);
    }
  };

  const apply = (written: Effect, source: string) => {
    // A book wrote the spells of the 2014 SRD: a 2024 character takes the 2024 spell of the same name.
    const effect = ruleset === "srd52" ? localizeSpells(written, index) : written;
    if (effect.type === "choice") return resolve(effect, source);
    if (effect.type === "abilityIncrease") {
      // A rule of 2024: in 2014 the species raises the abilities, and a background never does.
      if (ruleset !== "srd51") increase(effect.abilities, source);
      return;
    }
    if (effect.type === "flag") {
      seen.add(effect.id);
      return;
    }
    if (effect.type === "when") {
      gated = true;
      if (evaluateRequirements(effect.requires, (word) => held.has(word)))
        for (const inner of effect.effects) apply(inner, source);
      else countUnmet(effect.effects, source);
      return;
    }
    // A trait that comes at a level is not there before it (Fey Step of the season, at the 3rd).
    if (effect.type === "trait" && effect.minLevel !== undefined && levelOf)
      if (levelOf(source) < effect.minLevel) return;
    effects.push(effect);
    sourced.push({ effect, source });
    if (effect.type === "trait") expandTrait(effect.id);
  };

  for (const entry of entries) for (const effect of entry.effects) apply(effect, entry.id);
  late = true;
  for (const [choice, source] of deferred) resolve(choice, source);
  return { effects, sourced, choices, seen, gated };
}

/**
 * The skills that a "proficiency, or expertise if you have it" (`orExpertise`: the 2024 Keen Mind and Observant)
 * doubles: those the character is proficient in from anything else, whatever the order the effects come in, or from
 * an effect of this kind of another entry (two copies of one ring are one source). `more` are the proficiencies of a second class, as keys (`skill:stealth`).
 */
export function doubledSkills(
  sourced: readonly SourcedEffect[],
  more: readonly string[] = [],
): Set<string> {
  const skills = sourced.flatMap(({ effect: e, source }) =>
    e.type === "proficiency" && e.category === "skill" ? [{ ...e, source }] : [],
  );
  const had = new Set([
    ...more.filter((k) => k.startsWith("skill:")).map(bareSkill),
    ...skills.filter((e) => !e.orExpertise).map((e) => e.target),
  ]);
  const givers = new Map<string, Set<string>>();
  for (const { target, orExpertise, source } of skills)
    if (orExpertise) givers.set(target, (givers.get(target) ?? new Set()).add(source));
  return new Set(
    [...givers].flatMap(([skill, from]) => (had.has(skill) || from.size > 1 ? [skill] : [])),
  );
}

/** A skill or tool as expertise names it: `stealth`, also when written as a proficiency (`skill:stealth`). */
const bareSkill = (option: string) => option.replace(/^(?:skill|tool):/, "");

/**
 * The skills and tools the character is proficient in, and those they already have expertise in. `more` are the
 * proficiencies of a second class (`tool:thieves-tools` of a rogue taken by multiclassing).
 */
function skillProficiencies(
  sourced: readonly SourcedEffect[],
  more: readonly string[] = [],
): {
  proficient: Set<string>;
  expert: Set<string>;
} {
  const proficient = new Set<string>(more.filter((k) => /^(?:skill|tool):/.test(k)).map(bareSkill));
  const expert = doubledSkills(sourced, more);
  for (const { effect: e } of sourced) {
    if (e.type === "proficiency" && (e.category === "skill" || e.category === "tool"))
      proficient.add(e.target);
    else if (e.type === "expertise") expert.add(e.skill);
  }
  return { proficient, expert };
}

/** The weapon proficiencies among some effects, as the keys items write (`weapon:martial-weapons`). */
function weaponProficiencies(
  effects: readonly Effect[],
  more: readonly string[] = [],
): Set<string> {
  return new Set([
    ...effects.flatMap((e) =>
      e.type === "proficiency" && e.category === "weapon" ? [`weapon:${e.target}`] : [],
    ),
    ...more.filter((k) => k.startsWith("weapon:")),
  ]);
}

/** Whether a weapon is one of a kind the character is proficient with; an item that names none is. */
function proficientWith(entry: Entry | undefined, held: ReadonlySet<string>): boolean {
  const keys = (entry?.data as { weapon?: { proficiency?: unknown } } | undefined)?.weapon
    ?.proficiency;
  if (!Array.isArray(keys) || keys.length === 0) return true;
  return keys.some((k) => typeof k === "string" && held.has(k));
}
