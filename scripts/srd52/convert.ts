/**
 * Converts the 2024 5e-database JSON (SRD 5.2.1) into content-pack entries plus English strings.
 *
 * This is the PILOT: it converts the plain kinds (abilities, skills, languages, proficiencies), every
 * feat, and the one class / subclass / background / species the pilot character uses (Fighter,
 * Champion, Soldier, Human). Widen `PILOT` to convert more. Effects are written by hand in
 * `effects.ts`, as for the 5.1 build; a feature with no effect there is text only.
 */
import type { Effect, Entry, ProficiencyCategory } from "../../src/data/schema";
import { cleanData, convertMonsters } from "../srd51/convert";
import { ITEM_EFFECTS_2024, SPELL_EFFECTS_2024, magicItemSlot } from "../srd51/effects";
import {
  ACTIVATION,
  FEATURE_EFFECTS,
  FEAT_EFFECTS,
  FEAT_PICKS,
  FEAT_REQUIRES,
  INVOCATION_EFFECTS,
  REPLACES,
  SUBSPECIES_ACTIVATION,
  SUBSPECIES_EFFECTS,
  SUBSPECIES_TRAIT,
  TRAIT_ACTIVATION,
  TRAIT_EFFECTS,
} from "./effects";

const PACK = "srd52";

// biome-ignore lint/suspicious/noExplicitAny: raw third-party JSON, shaped by the source database
type Raw = any;

export type Strings = Record<string, string>;
export interface Converted {
  entries: Entry[];
  strings: Strings;
}
export interface RawSource {
  abilityScores: Raw[];
  skills: Raw[];
  languages: Raw[];
  proficiencies: Raw[];
  feats: Raw[];
  backgrounds: Raw[];
  species: Raw[];
  subspecies: Raw[];
  magicItems: Raw[];
  monsters: Raw[];
  traits: Raw[];
  classes: Raw[];
  levels: Raw[];
  features: Raw[];
  subclasses: Raw[];
  weaponMastery: Raw[];
  equipment: Raw[];
  weaponProperties: Raw[];
  spells: Raw[];
  magicSchools: Raw[];
  conditions: Raw[];
  alignments: Raw[];
  poisons: Raw[];
}

/** What the pilot converts for the kinds that are big; everything of the small kinds is converted. */
export const PILOT = {
  classes: [
    "fighter",
    "barbarian",
    "monk",
    "rogue",
    "paladin",
    "ranger",
    "bard",
    "cleric",
    "druid",
    "sorcerer",
    "warlock",
    "wizard",
  ],
  subclasses: [
    "champion",
    "path-of-the-berserker",
    "warrior-of-the-open-hand",
    "thief",
    "oath-of-devotion",
    "hunter",
    "college-of-lore",
    "life-domain",
    "circle-of-the-land",
    "draconic-sorcery",
    "fiend-patron",
    "evoker",
  ],
  backgrounds: ["soldier", "acolyte", "criminal", "sage"],
  species: [
    "human",
    "dragonborn",
    "dwarf",
    "elf",
    "gnome",
    "goliath",
    "halfling",
    "orc",
    "tiefling",
  ],
};

type WeaponEntry = { id: string; data: Record<string, unknown> };
const weaponOf = (e: WeaponEntry) =>
  e.data.weapon as { category: string; kind: string; proficiency: string[] };

/**
 * The Weapon Mastery features: how many weapons, whether the class table grows the number (`weapon_mastery`),
 * and which weapons the class offers (the Barbarian only Melee ones, the Rogue those it is proficient with).
 */
const MASTERY_PICKS: Record<
  string,
  {
    choose: number;
    byClassTable: boolean;
    /** The weapons it offers; `classProficiencies` are the indexes the class lists (`simple-weapons`, `rapiers`). */
    from: (e: WeaponEntry, classProficiencies: Set<string>) => boolean;
  }
> = {
  "fighter-weapon-mastery": { choose: 3, byClassTable: true, from: () => true },
  "barbarian-weapon-mastery": {
    choose: 2,
    byClassTable: true,
    from: (e) => weaponOf(e).kind === "melee",
  },
  "paladin-weapon-mastery": {
    choose: 2,
    byClassTable: false,
    from: (e, classProficiencies) =>
      weaponOf(e).proficiency.some((key) => classProficiencies.has(key.replace(/^weapon:/, ""))),
  },
  "ranger-weapon-mastery": {
    choose: 2,
    byClassTable: false,
    from: (e, classProficiencies) =>
      weaponOf(e).proficiency.some((key) => classProficiencies.has(key.replace(/^weapon:/, ""))),
  },
  "rogue-weapon-mastery": {
    choose: 2,
    byClassTable: false,
    from: (e, classProficiencies) =>
      weaponOf(e).proficiency.some((key) => classProficiencies.has(key.replace(/^weapon:/, ""))),
  },
};

/** The proficiency indexes a class lists, for the class a feature slug starts with (`rogue-weapon-mastery`). */
const classProficiencies = (raw: RawSource, featureSlug: string): Set<string> =>
  new Set(
    (raw.classes.find((c) => featureSlug.startsWith(`${c.index}-`))?.proficiencies ?? []).map(
      (p: Raw) => p.index as string,
    ),
  );

const id = (kind: string, slug: string) => `${PACK}:${kind}/${slug}`;
const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The book's paragraphs use a hard wrap and a two-space indent; keep the paragraphs, drop the indent. */
const text = (value: string | undefined | null): string =>
  (value ?? "")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();

const PROFICIENCY_TYPES: Record<string, ProficiencyCategory> = {
  Skills: "skill",
  "Saving Throws": "save",
  Armor: "armor",
  Weapons: "weapon",
  "Artisan's Tools": "tool",
  Tools: "tool",
  "Musical Instruments": "tool",
  Other: "tool",
};

/** proficiency index -> `category:target` */
function proficiencyTable(raw: RawSource): Map<string, string> {
  const table = new Map<string, string>();
  for (const p of raw.proficiencies) {
    const category = PROFICIENCY_TYPES[p.type];
    if (!category) throw new Error(`Unknown proficiency type: ${p.type}`);
    const target = category === "skill" || category === "save" ? p.reference.index : p.index;
    table.set(p.index, `${category}:${target}`);
  }
  return table;
}

function proficiencyEffect(table: Map<string, string>, index: string): Effect {
  const resolved = table.get(index);
  if (!resolved) throw new Error(`Unknown proficiency: ${index}`);
  const [category, target] = resolved.split(":") as [ProficiencyCategory, string];
  return { type: "proficiency", category, target };
}

/** A 5e-database choice of proficiencies as a `choice` effect (options are `category:target`). */
function proficiencyChoice(table: Map<string, string>, choiceId: string, set: Raw): Effect {
  // An option can itself be a pick from a list (the Monk: one artisan's tool or one musical instrument,
  // each a list); those lists are flattened into the one choice.
  const flat = (options: Raw[]): Raw[] =>
    options.flatMap((o) => (o.option_type === "choice" ? flat(o.choice.from.options) : [o]));
  const from = flat(set.from.options as Raw[]).map((o) => {
    const index: string = o.item.index;
    // Skill options of a trait are the skill index itself ("acrobatics"), the others are proficiencies.
    return table.get(index) ?? table.get(`skill-${index}`) ?? `skill:${index}`;
  });
  return { type: "choice", id: choiceId, choose: set.choose, grants: "proficiency", from };
}

/** The classes of the book that give a skill to who multiclasses into them; the Bard a musical instrument too. */
const MULTICLASS_SKILL = new Set(["bard", "ranger", "rogue"]);

/**
 * What a class lets choose to who multiclasses into it: the source does not say it, so it is one pick of each list
 * the class chooses from at level 1 (the skills, then the Bard's instruments), as the book has it.
 */
function multiclassChoices(table: Map<string, string>, c: Raw) {
  if (!MULTICLASS_SKILL.has(c.index)) return {};
  return {
    proficiencyChoices: ((c.proficiency_choices ?? []) as Raw[]).flatMap((set) => {
      const effect = proficiencyChoice(table, "", set);
      return effect.type === "choice" ? [{ choose: 1, from: effect.from }] : [];
    }),
  };
}

function convertAbilities(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const a of raw.abilityScores) {
    entries.push({ id: id("ability", a.index), kind: "ability", effects: [], data: {} });
    strings[`${a.index}.name`] = a.full_name;
    strings[`${a.index}.abbreviation`] = a.name;
    strings[`${a.index}.desc`] = text(a.description);
  }
  return { entries, strings };
}

function convertSkills(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const s of raw.skills) {
    entries.push({
      id: id("skill", s.index),
      kind: "skill",
      effects: [],
      data: { ability: s.ability_score.index },
    });
    strings[`${s.index}.name`] = s.name;
    strings[`${s.index}.desc`] = text(s.description);
  }
  return { entries, strings };
}

const SECRET_LANGUAGES = new Set(["druidic", "thieves-cant"]);

function convertLanguages(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const l of raw.languages) {
    entries.push({
      id: id("language", l.index),
      kind: "language",
      effects: [],
      // Druidic and Thieves' Cant are taught by a class, not chosen (the source has them as a standard and a rare language).
      data: { type: SECRET_LANGUAGES.has(l.index) ? "secret" : l.is_rare ? "exotic" : "standard" },
    });
    strings[`${l.index}.name`] = l.name;
    if (l.note) strings[`${l.index}.note`] = l.note;
  }
  return { entries, strings };
}

function convertProficiencies(raw: RawSource, table: Map<string, string>): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const p of raw.proficiencies) {
    const [category, target] = (table.get(p.index) ?? "").split(":");
    entries.push({
      id: id("proficiency", p.index),
      kind: "proficiency",
      effects: [],
      data: { category, target },
    });
    strings[`${p.index}.name`] = p.name;
  }
  return { entries, strings };
}

/** Feats keep their book category (origin, general, fighting-style, epic-boon) and what they ask for. */
function convertFeats(raw: RawSource, table: Map<string, string>): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  // Skilled: three skills or tools, any combination.
  const skillsAndTools = [...table.values()].filter(
    (v) => v.startsWith("skill:") || v.startsWith("tool:"),
  );
  for (const f of raw.feats) {
    // The way the engine reads what a feat asks for: a list (`level`), as for the 5.1 options.
    const asks: Record<string, unknown>[] = [];
    if (f.prerequisites?.minimum_level)
      asks.push({ type: "level", level: f.prerequisites.minimum_level });
    const effects: Effect[] = [...(FEAT_EFFECTS[f.index] ?? [])];
    if (f.index === "skilled")
      effects.push({
        type: "choice",
        id: "skilled",
        choose: 3,
        grants: "proficiency",
        from: skillsAndTools,
      });
    // Magic Initiate: the person picks the list, which is a feat of its own (see `magicInitiateVariants`).
    if (f.index === "magic-initiate") effects.push(magicInitiateListChoice());
    entries.push({
      id: id("feat", f.index),
      kind: "feat",
      effects,
      data: {
        category: f.type,
        // The feat that is the ability score increase of the level: the build screen has its own steps.
        ...(f.index === "ability-score-improvement" && { builtIn: true }),
        ...(f.prerequisites?.feature_named && { featureNamed: f.prerequisites.feature_named }),
        ...(asks.length ? { prerequisites: asks } : {}),
        ...(FEAT_REQUIRES[f.index] && { requires: FEAT_REQUIRES[f.index]?.requires }),
      },
    });
    strings[`${f.index}.name`] = f.name;
    strings[`${f.index}.desc`] = text(f.description);
    const written = FEAT_REQUIRES[f.index]?.prerequisite;
    if (written) strings[`${f.index}.prerequisite`] = written;
    if (f.index === "magic-initiate") {
      const variants = magicInitiateVariants(text(f.description));
      entries.push(...variants.entries);
      Object.assign(strings, variants.strings);
    }
  }
  return { entries, strings };
}

/** The spell lists Magic Initiate offers. */
const MAGIC_INITIATE_LISTS = ["cleric", "druid", "wizard"] as const;
const LIST_NAMES: Record<string, string> = { cleric: "Cleric", druid: "Druid", wizard: "Wizard" };
const magicInitiateOf = (list: string) => id("feat", `magic-initiate-${list}`);

/** The pick of a list of Magic Initiate, where nothing names one (the feat taken with Versatile, an invocation). */
function magicInitiateListChoice(): Effect {
  return {
    type: "choice",
    id: "spell-list",
    choose: 1,
    grants: "trait",
    from: MAGIC_INITIATE_LISTS.map(magicInitiateOf),
  };
}

/**
 * Magic Initiate of one list, a feat of its own (`variantOf` the feat, so no list of feats offers it alone): two
 * cantrips and one level 1 spell of that list, and the ability they are cast with (Intelligence, Wisdom or
 * Charisma). The level 1 spell is always prepared and is cast once without a slot between long rests (`free`);
 * slots can cast it too. A background that names the list (Sage: Wizard) gives this feat; the feat can be taken
 * again with another list, and each list keeps its picks under its own id.
 */
function magicInitiateVariants(desc: string): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const list of MAGIC_INITIATE_LISTS) {
    const slug = `magic-initiate-${list}`;
    const spellClass = id("class", list);
    entries.push({
      id: magicInitiateOf(list),
      kind: "feat",
      effects: [
        {
          type: "choice",
          id: "cantrips",
          choose: 2,
          grants: "spell",
          from: [],
          spellLevel: 0,
          spellClass,
        },
        {
          type: "choice",
          id: "level-1-spell",
          choose: 1,
          grants: "spell",
          from: [],
          spellLevel: 1,
          spellClass,
          free: true,
        },
        {
          type: "choice",
          id: "spellcasting-ability",
          choose: 1,
          grants: "spellAbility",
          from: ["int", "wis", "cha"],
        },
      ],
      data: { category: "origin", variantOf: id("feat", "magic-initiate") },
    });
    strings[`${slug}.name`] = `Magic Initiate (${LIST_NAMES[list]})`;
    strings[`${slug}.desc`] = desc;
  }
  return { entries, strings };
}

const featIdsOf = (raw: RawSource, category: string) =>
  raw.feats.filter((f: Raw) => f.type === category).map((f: Raw) => id("feat", f.index));

/**
 * The breath weapon of a dragon ancestor, read from the text of its trait: the cone (or the 30-foot line, the
 * person picks each time), a Dexterity save for half, the damage by character level.
 */
function breathWeaponOf(sub: Raw, traits: Raw[]) {
  const trait = traits.find((t) => String(t.index).startsWith("draconic-breath-weapon-"));
  if (!trait) return undefined;
  const d = String(trait.description);
  const first = /takes (\d+d\d+) \w+ damage/.exec(d)?.[1];
  const more = /levels 5 \((\d+d\d+)\), 11 \((\d+d\d+)\), and 17 \((\d+d\d+)\)/.exec(d);
  const cone = /(\d+)-foot Cone/.exec(d)?.[1];
  if (!first || !more || !cone || !sub.damage_type) {
    throw new Error(`The breath weapon of ${sub.index} could not be read`);
  }
  return {
    areaOfEffect: { type: "cone", size: Number(cone) },
    dc: { dcType: { index: "dex" }, successType: "half" },
    damage: [
      {
        damageType: { index: sub.damage_type.index },
        damageAtCharacterLevel: { "1": first, "5": more[1], "11": more[2], "17": more[3] },
      },
    ],
  };
}

/** Species: traits as entries, size and speed as data, a choice of lineage where the species has one. No ability scores, no languages. */
function convertSpecies(raw: RawSource, table: Map<string, string>): [Converted, Converted] {
  const species: Converted = { entries: [], strings: {} };
  const traits: Converted = { entries: [], strings: {} };
  for (const s of raw.species.filter((x: Raw) => PILOT.species.includes(x.index))) {
    const effects: Effect[] = [];
    const parent = SUBSPECIES_TRAIT[s.index];
    for (const ref of s.traits as Raw[]) {
      const trait = raw.traits.find((t: Raw) => t.index === ref.index);
      if (!trait) throw new Error(`Missing trait: ${ref.index}`);
      effects.push({ type: "trait", id: id("trait", trait.index) });
      const traitEffects: Effect[] = [...(TRAIT_EFFECTS[trait.index] ?? [])];
      if (trait.proficiency_choices) {
        traitEffects.push(
          proficiencyChoice(table, `${trait.index}-skill`, trait.proficiency_choices),
        );
      }
      if (trait.index === "versatile") {
        traitEffects.push({
          type: "choice",
          id: "versatile-feat",
          choose: 1,
          grants: "feat",
          from: featIdsOf(raw, "origin"),
          // A pack's origin feat (Musician, which the SRD leaves out) is offered after the SRD ones.
          featCategory: "origin",
        });
      }
      const how = TRAIT_ACTIVATION[trait.index];
      // A trait shared by several species (Darkvision) is one entry.
      if (traits.entries.some((e) => e.id === id("trait", trait.index))) continue;
      traits.entries.push({
        id: id("trait", trait.index),
        kind: "trait",
        effects: traitEffects,
        data: how ? { activation: how } : {},
      });
      traits.strings[`${trait.index}.name`] = trait.name;
      traits.strings[`${trait.index}.desc`] = text(trait.description);
    }
    // A lineage, an ancestor or a legacy: one option each, a trait made of the traits the source lists for it.
    const subs = (raw.subspecies as Raw[]).filter((x) => x.species.index === s.index);
    if (subs.length > 0 && parent) {
      for (const sub of subs) {
        const named = (sub.traits as Raw[]).map((r) => {
          const t = raw.traits.find((x: Raw) => x.index === r.index);
          if (!t) throw new Error(`Missing trait: ${r.index}`);
          return t;
        });
        const effects2 = SUBSPECIES_EFFECTS[sub.index];
        if (!effects2) throw new Error(`No effects written for the option ${sub.index}`);
        const how = SUBSPECIES_ACTIVATION[sub.index];
        const breath = breathWeaponOf(sub, named);
        traits.entries.push({
          id: id("trait", sub.index),
          kind: "trait",
          effects: effects2,
          data: {
            ...(how && { activation: how }),
            ...(breath && { traitSpecific: { breathWeapon: breath } }),
          },
        });
        traits.strings[`${sub.index}.name`] = sub.name;
        traits.strings[`${sub.index}.desc`] = named
          .map((t) => `${t.name}\n${text(t.description)}`)
          .join("\n");
      }
      effects.push({
        type: "choice",
        id: parent,
        choose: 1,
        grants: "trait",
        from: subs.map((x) => id("trait", x.index)),
      });
    }
    // A species has one size, or lets the person pick one (`size_options`: Small or Medium).
    if (s.size_options) {
      effects.push({
        type: "choice",
        id: "size",
        choose: s.size_options.choose,
        grants: "size",
        from: (s.size_options.from.options as Raw[]).map((o) => String(o.size).toLowerCase()),
      });
    }
    species.entries.push({
      id: id("species", s.index),
      kind: "species",
      effects,
      data: { speed: s.speed, ...(s.size && { size: String(s.size).toLowerCase() }) },
    });
    species.strings[`${s.index}.name`] = s.name;
  }
  return [species, traits];
}

/**
 * Backgrounds carry what the 2024 rules give them: two skill proficiencies (plus a tool), an Origin
 * feat, and an increase of the three abilities they list: +2 to one and +1 to another, or +1 to all
 * three. The feat is a `trait` effect that points at the feat (the engine holds it as given). The
 * increase is a choice between two traits made for the background (`<slug>-ability-2-1` with two
 * ability choices, which cannot take the same ability, and `<slug>-ability-1-1-1` with three fixed
 * bonuses), so it reuses what the engine does for choices.
 */
function convertBackgrounds(
  raw: RawSource,
  table: Map<string, string>,
): { backgrounds: Converted; traits: Converted } {
  const entries: Entry[] = [];
  const strings: Strings = {};
  const traits: Converted = { entries: [], strings: {} };
  for (const b of raw.backgrounds.filter((x: Raw) => PILOT.backgrounds.includes(x.index))) {
    const effects: Effect[] = (b.proficiencies as Raw[]).map((p) =>
      proficiencyEffect(table, p.index),
    );
    (b.proficiency_choices ?? []).forEach((set: Raw, i: number) => {
      effects.push(proficiencyChoice(table, `${b.index}-proficiency-${i + 1}`, set));
    });
    const abilities: string[] = (b.ability_scores as Raw[]).map((a) => a.index);
    const split = `${b.index}-ability-2-1`;
    const spread = `${b.index}-ability-1-1-1`;
    traits.entries.push(
      {
        id: id("trait", split),
        kind: "trait",
        effects: [
          {
            type: "choice",
            id: "plus-2",
            choose: 1,
            grants: "abilityBonus",
            from: abilities,
            value: 2,
          },
          {
            type: "choice",
            id: "plus-1",
            choose: 1,
            grants: "abilityBonus",
            from: abilities,
            value: 1,
          },
        ],
        data: {},
      },
      {
        id: id("trait", spread),
        kind: "trait",
        effects: abilities.map((ability) => ({
          type: "abilityBonus" as const,
          ability: ability as "str",
          value: 1,
        })),
        data: {},
      },
    );
    traits.strings[`${split}.name`] = "+2 to one ability, +1 to another";
    traits.strings[`${spread}.name`] = "+1 to each of the three abilities";
    // A feat with a list in brackets, "Magic Initiate (Wizard)", is the feat of that list.
    const list = String(b.feat.note ?? "").toLowerCase();
    if (
      b.feat.index === "magic-initiate" &&
      !(MAGIC_INITIATE_LISTS as readonly string[]).includes(list)
    )
      throw new Error(`The background ${b.index} names no list of Magic Initiate`);
    const feat =
      b.feat.index === "magic-initiate" ? magicInitiateOf(list) : id("feat", b.feat.index);
    effects.push({ type: "trait", id: feat });
    effects.push({
      type: "choice",
      id: "ability-increase",
      choose: 1,
      grants: "trait",
      from: [id("trait", split), id("trait", spread)],
    });
    entries.push({
      id: id("background", b.index),
      kind: "background",
      effects,
      data: {
        abilityScores: (b.ability_scores as Raw[]).map((a) => a.index),
        startingChoices: startingChoices(b.equipment_options),
      },
    });
    strings[`${b.index}.name`] = b.name;
  }
  return { backgrounds: { entries, strings }, traits };
}

/** One feature entry; the effects and the activation are the hand-written ones, by feature slug. */
function featureEntry(slug: string, owner: Raw, level: number): Entry {
  const effects: Effect[] = FEATURE_EFFECTS[slug] ?? [];
  const activation = ACTIVATION[slug];
  return {
    id: id("feature", slug),
    kind: "feature",
    effects,
    data: { ...owner, level, ...(activation ? { activation } : {}) },
  };
}

/** A prerequisite of an option as the engine reads it (`level`, `feature`, `spell`). */
const normalizePrerequisite = (p: Raw): Raw => {
  const last = (url: string) => url.split("/").pop() ?? url;
  if (p.type === "level") return { type: "level", level: p.level };
  if (p.type === "feature") return { type: "feature", feature: id("feature", last(p.feature)) };
  if (p.type === "spell") return { type: "spell", spell: id("spell", last(p.spell)) };
  throw new Error(`Unknown prerequisite: ${p.type}`);
};

/**
 * The invocations the book lets a Warlock take more than once, each time with something else: a different eligible
 * cantrip, or a different Origin feat. Each choice is an option of its own (`Agonizing Blast (Eldritch Blast)`), so
 * taking one twice with another cantrip is two different picks. What makes a cantrip eligible is read from the text
 * of the invocation and the data of the spell: its damage, its range, an attack roll.
 */
const REPEATABLE: Record<string, (spell: Raw) => boolean> = {
  "invocation-agonizing-blast": (s) => Boolean(s.damage),
  "invocation-eldritch-spear": (s) =>
    Boolean(s.damage) && Number.parseInt(String(s.range), 10) >= 10,
  "invocation-repelling-blast": (s) => Boolean(s.damage) && Boolean(s.attack_type),
};

/**
 * The options a feature of a class offers (the Metamagic options of the Sorcerer, the Eldritch Invocations of the
 * Warlock): the features that name it as their `parent`. They are entries of their own with the prerequisites the
 * source gives; the parent gets a choice among them. The Metamagic options are two at the 2nd level and two more at
 * the 10th and the 17th (the text says so, the class table has no column); the invocations come from the table.
 */
function addOptionFeatures(raw: RawSource, classIndex: string, features: Converted) {
  const spells = raw.spells as Raw[];
  for (const parentIndex of new Set(
    (raw.features as Raw[])
      .filter((f) => f.parent && f.class?.index === classIndex && !f.subclass)
      .map((f) => f.parent.index as string),
  )) {
    const options: string[] = [];
    const parentId = id("feature", parentIndex);
    const add = (
      slug: string,
      source: Raw,
      name: string,
      prerequisites: Raw[],
      effects: Effect[],
    ) => {
      const entry = featureEntry(
        slug,
        { class: id("class", classIndex) },
        source.level.index ? Number(String(source.level.index).split("-").pop()) : 1,
      );
      entry.effects = effects;
      entry.parent = parentId;
      if (prerequisites.length) entry.data.prerequisites = prerequisites;
      features.entries.push(entry);
      features.strings[`${slug}.name`] = name;
      features.strings[`${slug}.desc`] = text(source.description);
      options.push(entry.id);
    };
    for (const f of (raw.features as Raw[]).filter((x) => x.parent?.index === parentIndex)) {
      const name = String(f.name).replace(/^(Metamagic|Eldritch Invocation): /, "");
      const prerequisites = ((f.prerequisites ?? []) as Raw[]).map(normalizePrerequisite);
      const eligible = REPEATABLE[f.index];
      if (eligible) {
        // A different cantrip each time: one option for each cantrip of the class list that qualifies.
        for (const s of spells.filter(
          (x) =>
            x.level === 0 &&
            (x.classes as Raw[]).some((c) => c.index === classIndex) &&
            eligible(x),
        )) {
          const effects: Effect[] =
            f.index === "invocation-agonizing-blast"
              ? [{ type: "spellDamage", plus: "cha", spell: id("spell", s.index) }]
              : [];
          add(
            `${f.index}-${s.index}`,
            f,
            `${name} (${s.name})`,
            [...prerequisites, { type: "spell", spell: id("spell", s.index) }],
            effects,
          );
        }
      } else if (f.index === "invocation-lessons-of-the-first-ones") {
        // A different Origin feat each time.
        for (const feat of (raw.feats as Raw[]).filter((x) => x.type === "origin")) {
          // Magic Initiate asks here for its list, so it can be another list than the one a background gave.
          add(`${f.index}-${feat.index}`, f, `${name} (${feat.name})`, prerequisites, [
            feat.index === "magic-initiate"
              ? magicInitiateListChoice()
              : { type: "trait", id: id("feat", feat.index) },
          ]);
        }
      } else {
        add(f.index, f, name, prerequisites, INVOCATION_EFFECTS[f.index] ?? []);
      }
    }
    const parent = features.entries.find((e) => e.id === parentId);
    if (!parent) throw new Error(`The feature ${parentIndex} is not in the class`);
    const pick = (stepId: string, count: number, chooseBy?: string): Effect => ({
      type: "choice",
      id: stepId,
      choose: count,
      grants: "trait",
      from: [...options].sort(),
      ...(chooseBy && { chooseBy }),
    });
    if (parentIndex === "sorcerer-metamagic") {
      parent.effects.push(
        pick("option", 2),
        {
          type: "when",
          requires: "[level:sorcerer:10]",
          effects: [pick("option-10", 2)],
        },
        {
          type: "when",
          requires: "[level:sorcerer:17]",
          effects: [pick("option-17", 2)],
        },
      );
    } else {
      parent.effects.push(pick("option", 1, "eldritchInvocations"));
    }
  }
}

/**
 * The Beast Shapes table in the text of Wild Shape (`Druid Level / Known Forms / Max CR / Fly Speed`, then `2 / 4 / 1/4 / No`)
 * gives the highest Challenge Rating of a form by Druid level: it goes into each level of the class table as
 * `wildShapeMaxCr` and `wildShapeKnownForms`, as the 5.1 data has the Challenge Rating, and whether a form may fly.
 */
function addWildShapeLimits(raw: RawSource, levels: { level: number; classSpecific: unknown }[]) {
  const feature = (raw.features as Raw[]).find((f) => f.index === "druid-wild-shape");
  const steps: { level: number; forms: number; cr: number; fly: boolean }[] = [];
  for (const line of String(feature?.description ?? "").split("\n")) {
    const row = /^(\d+) \/ (\d+) \/ (\d+(?:\/\d+)?) \/ (Yes|No)$/.exec(line.trim());
    if (!row) continue;
    const [num, den] = String(row[3]).split("/").map(Number);
    steps.push({
      level: Number(row[1]),
      forms: Number(row[2]),
      cr: (num as number) / (den ?? 1),
      fly: row[4] === "Yes",
    });
  }
  if (steps.length === 0) throw new Error("The Beast Shapes table of Wild Shape was not found");
  for (const l of levels) {
    const step = [...steps].reverse().find((x) => x.level <= l.level);
    if (step)
      l.classSpecific = {
        ...(l.classSpecific as object),
        wildShapeMaxCr: step.cr,
        wildShapeKnownForms: step.forms,
        // The table has a Fly Speed column and no limit on swimming (the 2014 table limits both).
        wildShapeFly: step.fly,
        wildShapeSwim: true,
      };
  }
}

/** The keys of a class table row in camel case, also inside a value (`sneak_attack.dice_count`), as the 2014 data has them. */
function camelKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelKeys);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase()),
        camelKeys(v),
      ]),
    );
  return value;
}

/** How each caster of the SRD 5.2.1 prepares spells: the number is the class table's (the wizard keeps a spellbook). */
const PREPARATION: Record<string, Record<string, unknown>> = Object.fromEntries([
  ...["bard", "cleric", "druid", "paladin", "ranger", "sorcerer"].map((c) => [
    c,
    { type: "prepared", levelDivisor: 1, fromTable: true },
  ]),
  ["wizard", { type: "spellbook", initial: 6, perLevel: 2, fromTable: true }],
]);
// Pact Magic: the prepared spells are the table's too, of a level up to the slot level (the slots are all of one level).
PREPARATION.warlock = { type: "prepared", levelDivisor: 1, fromTable: true };
const failPreparation = (index: string): never => {
  throw new Error(`No spell preparation rule for class ${index}`);
};

function convertClasses(
  raw: RawSource,
  table: Map<string, string>,
): { classes: Converted; features: Converted } {
  const classes: Converted = { entries: [], strings: {} };
  const features: Converted = { entries: [], strings: {} };
  for (const c of raw.classes.filter((x: Raw) => PILOT.classes.includes(x.index))) {
    const effects: Effect[] = (c.proficiencies as Raw[]).map((p) =>
      proficiencyEffect(table, p.index),
    );
    (c.proficiency_choices ?? []).forEach((set: Raw, i: number) => {
      effects.push(proficiencyChoice(table, `${c.index}-proficiency-${i + 1}`, set));
    });

    const own = raw.levels.filter((l: Raw) => l.class.index === c.index && !l.subclass);
    // The ability score increases available at a level are a running total, as in the 2014 data.
    let increases = 0;
    const levels = own.map((l: Raw) => {
      const names = (l.features as Raw[]).map((f) => f.name);
      const specific = camelKeys(l.class_specific ?? {}) as Record<string, unknown>;
      // In 2024 the increase is the feat "Ability Score Improvement"; the build screen keeps its steps.
      if (names.includes("Ability Score Improvement")) increases += 1;
      const sc = l.spellcasting;
      return {
        level: l.level,
        features: (l.features as Raw[]).map((f) => id("feature", f.index)),
        abilityScoreImprovements: increases,
        ...(sc?.cantrips_known > 0 && { cantripsKnown: sc.cantrips_known }),
        // The 2024 classes prepare as many spells as the Prepared Spells column of the class table.
        ...(sc && { spellsKnown: sc.prepared_spells }),
        ...(sc && {
          spellSlots: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => sc[`spell_slots_level_${n}`] ?? 0),
        }),
        classSpecific: specific,
      };
    });

    const seen = new Set<string>();
    for (const l of own) {
      for (const f of l.features as Raw[]) {
        if (seen.has(f.index)) continue;
        seen.add(f.index);
        const feature = raw.features.find((x: Raw) => x.index === f.index);
        if (!feature) throw new Error(`Missing feature: ${f.index}`);
        features.entries.push(featureEntry(f.index, { class: id("class", c.index) }, l.level));
        features.strings[`${f.index}.name`] = feature.name;
        features.strings[`${f.index}.desc`] = text(feature.description);
      }
    }

    if (c.index === "druid") addWildShapeLimits(raw, levels);
    addOptionFeatures(raw, c.index, features);

    const prereq = c.multi_classing.prerequisite_options;
    classes.entries.push({
      id: id("class", c.index),
      kind: "class",
      effects,
      data: {
        hitDie: c.hit_die,
        primaryAbility: (
          (c.primary_ability?.ability_score_options?.from?.options ?? []) as Raw[]
        ).map((o) => o.item.index),
        multiclassing: {
          prerequisites: ((c.multi_classing.prerequisites ?? []) as Raw[]).map((p) => ({
            ability: p.ability_score.index,
            minimum: p.minimum_score,
          })),
          prerequisiteOptions: prereq
            ? {
                choose: prereq.choose,
                from: (prereq.from.options as Raw[]).map((o) => ({
                  ability: o.ability_score.index,
                  minimum: o.minimum_score,
                })),
              }
            : undefined,
          proficiencies: (c.multi_classing.proficiencies as Raw[]).map(
            (p) => table.get(p.index) ?? p.index,
          ),
          ...multiclassChoices(table, c),
        },
        ...(c.spellcasting && {
          spellcasting: {
            ability: c.spellcasting.spellcasting_ability.index,
            startsAtLevel: c.spellcasting.level,
            preparation: PREPARATION[c.index] ?? failPreparation(c.index),
          },
        }),
        levels,
        startingChoices: startingChoices(c.starting_equipment_options),
      },
    });
    classes.strings[`${c.index}.name`] = c.name;
    (c.spellcasting?.info as Raw[] | undefined)?.forEach((info, i) => {
      classes.strings[`${c.index}.spellcasting.${i + 1}.name`] = info.name;
      classes.strings[`${c.index}.spellcasting.${i + 1}.desc`] = text(info.desc.join("\n"));
    });
  }
  return { classes, features };
}

/**
 * The spells a subclass always has prepared, from the table in the text of its "... Spells" feature
 * (`Paladin Level / Spells`, then `3 / Protection from Evil and Good, Shield of Faith`). A name that is not a
 * spell of the list stops the build: the table is read as it is, never corrected here.
 */
function subclassSpells(raw: RawSource, subclass: string): { spell: string; classLevel: number }[] {
  // The Circle of the Land has four tables, one for each kind of land: they are traits (`landTraits`).
  if (subclass === "circle-of-the-land") return [];
  const feature = (raw.features as Raw[]).find(
    (f) => f.subclass?.index === subclass && /Spells$/.test(f.name),
  );
  if (!feature) return [];
  const byName = new Map((raw.spells as Raw[]).map((s) => [slugify(s.name), s.index as string]));
  const found: { spell: string; classLevel: number }[] = [];
  for (const line of String(feature.description).split("\n")) {
    const row = /^(\d+)\s*[|/]?\s*(.+)$/.exec(line.trim());
    if (!row) continue;
    for (const name of (row[2] ?? "").split(/,\s*/)) {
      const index = byName.get(slugify(name));
      if (!index)
        throw new Error(`${subclass}: the spell "${name}" of the table is not in the spell list`);
      found.push({ spell: id("spell", index), classLevel: Number(row[1]) });
    }
  }
  return found;
}

/** Rows `3 / Blur, Burning Hands` of a table, by the heading above them (`Arid Land`). */
function landTables(text: string): Map<string, { level: number; names: string[] }[]> {
  const tables = new Map<string, { level: number; names: string[] }[]>();
  let current: { level: number; names: string[] }[] | undefined;
  for (const line of text.split("\n").map((l) => l.trim())) {
    const heading = /^(Arid|Polar|Temperate|Tropical) Land$/.exec(line);
    if (heading) {
      current = [];
      tables.set(heading[1] as string, current);
      continue;
    }
    const row = /^(\d+)\s*[|/]?\s*(.+)$/.exec(line);
    if (row && current)
      current.push({ level: Number(row[1]), names: (row[2] ?? "").split(/,\s*/) });
  }
  return tables;
}

/**
 * The traits a feature lets the person pick from, made from the tables and lists in its text, with the effects each
 * one has: the Circle of the Land's four kinds of land (the spells of the table, and the Resistance of Nature's Ward
 * from the Druid level 10) and the Draconic Sorcerer's Elemental Affinity (one of five damage types: its Resistance
 * and the Charisma modifier on the damage of its spells). Each trait is owned by the class, so its levels are those of
 * the class. A list that cannot be read stops the build.
 */
function convertChoiceTraits(raw: RawSource): {
  traits: Converted;
  choices: Record<string, Effect>;
} {
  const traits: Converted = { entries: [], strings: {} };
  const choices: Record<string, Effect> = {};
  const byName = new Map((raw.spells as Raw[]).map((s) => [slugify(s.name), s.index as string]));
  const feature = (index: string, name: string) =>
    (raw.features as Raw[]).find((f) => f.subclass?.index === index && f.name === name);

  // The Circle of the Land
  const circle = feature("circle-of-the-land", "Circle of the Land Spells");
  const ward = feature("circle-of-the-land", "Nature's Ward");
  const own = (raw.subclasses as Raw[])
    .find((x) => x.index === "circle-of-the-land")
    ?.features.find((f: Raw) => String(f.name).startsWith("Circle of the Land Spells"));
  if (circle && ward) {
    const tables = landTables(String(circle.description));
    // The same tables are in the subclass's own text: they must say the same.
    if (own) {
      const other = landTables(String(own.description));
      for (const [land, rows] of tables) {
        const mine = JSON.stringify(rows);
        const theirs = JSON.stringify(other.get(land));
        if (mine !== theirs)
          throw new Error(
            `Circle of the Land, ${land}: the table of the feature and the one of the subclass differ (${mine} / ${theirs})`,
          );
      }
    }
    const resistance = new Map<string, string>();
    for (const line of String(ward.description).split("\n")) {
      const row = /^(Arid|Polar|Temperate|Tropical)\s*[|/]\s*(\w+)$/.exec(line.trim());
      if (row) resistance.set(row[1] as string, (row[2] as string).toLowerCase());
    }
    const from: string[] = [];
    for (const [land, rows] of tables) {
      const slug = `land-${land.toLowerCase()}`;
      const effects: Effect[] = rows.flatMap((r) =>
        r.names.map((name) => {
          const index = byName.get(slugify(name));
          if (!index)
            throw new Error(`Circle of the Land, ${land}: "${name}" is not a spell of the list`);
          return { type: "grantSpell", spell: id("spell", index), minLevel: r.level } as Effect;
        }),
      );
      const damage = resistance.get(land);
      if (!damage) throw new Error(`Nature's Ward has no Resistance for the ${land} land`);
      effects.push({
        type: "when",
        requires: "[level:druid:10]",
        effects: [{ type: "defense", kind: "resistance", damage }],
      });
      traits.entries.push({
        id: id("trait", slug),
        kind: "trait",
        effects,
        data: { class: id("class", "druid") },
      });
      traits.strings[`${slug}.name`] = `${land} Land`;
      from.push(id("trait", slug));
    }
    choices["circle-of-the-land-circle-of-the-land-spells"] = {
      type: "choice",
      id: "land",
      choose: 1,
      grants: "trait",
      from,
    };
  }

  // Elemental Affinity
  const affinity = feature("draconic-sorcery", "Elemental Affinity");
  if (affinity) {
    const list = /Choose one of those types: ([^.]+)\./.exec(String(affinity.description))?.[1];
    if (!list) throw new Error("Elemental Affinity: the list of damage types was not found");
    const from: string[] = [];
    for (const name of list.split(/,\s*(?:or\s+)?|\s+or\s+/).filter(Boolean)) {
      const type = name.trim().toLowerCase();
      const slug = `elemental-affinity-${type}`;
      traits.entries.push({
        id: id("trait", slug),
        kind: "trait",
        effects: [
          { type: "defense", kind: "resistance", damage: type },
          { type: "spellDamage", plus: "cha", damageType: type, once: true },
        ],
        data: { class: id("class", "sorcerer") },
      });
      traits.strings[`${slug}.name`] = `${name.trim()}`;
      from.push(id("trait", slug));
    }
    choices["draconic-sorcery-elemental-affinity"] = {
      type: "choice",
      id: "damage-type",
      choose: 1,
      grants: "trait",
      from,
    };
  }

  // The Divine Order of the Cleric and the Primal Order of the Druid: two sacred roles each. One trains for battle
  // (Martial weapons and the armor the text names), the other knows one more cantrip of the class and adds the
  // Wisdom modifier (at least +1) to two Intelligence skills. The effects are written from the text, which names
  // the proficiencies and the skills; a role the text does not have stops the build.
  const proficiencies = proficiencyTable(raw);
  const bonus = (skill: string): Effect => ({
    type: "modifier",
    target: "skill",
    value: 0,
    plus: "wis",
    min: 1,
    skill,
  });
  const ORDERS: Record<string, { cls: string; roles: Record<string, (cls: string) => Effect[]> }> =
    {
      "cleric-divine-order": {
        cls: "cleric",
        roles: {
          Protector: () => [
            proficiencyEffect(proficiencies, "martial-weapons"),
            proficiencyEffect(proficiencies, "heavy-armor"),
          ],
          Thaumaturge: (cls) => [
            {
              type: "choice",
              id: "cantrip",
              choose: 1,
              grants: "spell",
              from: [],
              spellLevel: 0,
              spellClass: id("class", cls),
            },
            bonus("arcana"),
            bonus("religion"),
          ],
        },
      },
      "druid-primal-order": {
        cls: "druid",
        roles: {
          Warden: () => [
            proficiencyEffect(proficiencies, "martial-weapons"),
            proficiencyEffect(proficiencies, "medium-armor"),
          ],
          Magician: (cls) => [
            {
              type: "choice",
              id: "cantrip",
              choose: 1,
              grants: "spell",
              from: [],
              spellLevel: 0,
              spellClass: id("class", cls),
            },
            bonus("arcana"),
            bonus("nature"),
          ],
        },
      },
    };
  for (const [slug, order] of Object.entries(ORDERS)) {
    const source = (raw.features as Raw[]).find((f) => f.index === slug);
    if (!source) throw new Error(`The feature ${slug} was not found`);
    const from: string[] = [];
    for (const [role, effects] of Object.entries(order.roles)) {
      const line = String(source.description)
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.startsWith(`${role}. `));
      if (!line) throw new Error(`${slug}: the role ${role} is not in the text`);
      const trait = `${slug.replace(/^\w+-/, "")}-${slugify(role)}`;
      traits.entries.push({
        id: id("trait", trait),
        kind: "trait",
        effects: effects(order.cls),
        data: { class: id("class", order.cls) },
      });
      traits.strings[`${trait}.name`] = role;
      traits.strings[`${trait}.desc`] = text(line.slice(role.length + 2));
      from.push(id("trait", trait));
    }
    choices[slug] = { type: "choice", id: "order", choose: 1, grants: "trait", from };
  }
  return { traits, choices };
}

function convertSubclasses(raw: RawSource): { subclasses: Converted; features: Converted } {
  const subclasses: Converted = { entries: [], strings: {} };
  const features: Converted = { entries: [], strings: {} };
  for (const s of raw.subclasses.filter((x: Raw) => PILOT.subclasses.includes(x.index))) {
    const parent = (raw.classes as Raw[]).find((c) =>
      (c.subclasses as Raw[]).some((x) => x.index === s.index),
    );
    if (!parent) throw new Error(`No class for subclass ${s.index}`);
    const byLevel = new Map<number, string[]>();
    for (const f of s.features as Raw[]) {
      const slug = `${s.index}-${slugify(f.name)}`;
      features.entries.push(featureEntry(slug, { subclass: id("subclass", s.index) }, f.level));
      features.strings[`${slug}.name`] = f.name;
      features.strings[`${slug}.desc`] = text(f.description);
      byLevel.set(f.level, [...(byLevel.get(f.level) ?? []), id("feature", slug)]);
    }
    subclasses.entries.push({
      id: id("subclass", s.index),
      kind: "subclass",
      parent: id("class", parent.index),
      effects: [],
      data: {
        levels: [...byLevel.entries()].map(([level, list]) => ({ level, features: list })),
        spells: subclassSpells(raw, s.index),
        expanded: [],
      },
    });
    subclasses.strings[`${s.index}.name`] = s.name;
  }
  return { subclasses, features };
}

/**
 * Every spell of the list. The classes a spell belongs to are those the pack has (the others come back by
 * themselves when `PILOT.classes` grows). The data has an attack type and damage by slot level, nothing else the
 * 5.1 data carries (no save DC, area or healing), so Play rolls the damage only.
 */
function convertSpells(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const s of raw.spells) {
    const data: Record<string, unknown> = {
      level: s.level,
      school: s.school.index,
      components: s.components,
      ritual: s.ritual,
      concentration: s.concentration,
      classes: (s.classes as Raw[])
        .map((c) => c.index as string)
        .filter((c) => PILOT.classes.includes(c))
        .map((c) => id("class", c)),
    };
    for (const key of ["attack_type", "dc", "heal_at_slot_level", "area_of_effect"]) {
      if (s[key] !== undefined)
        data[key.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase())] = cleanData(s[key]);
    }
    // The 2024 file gives one damage object; the data model (as the 5.1 file's) holds a list of them.
    if (s.damage !== undefined) data.damage = [cleanData(s.damage)];
    entries.push({
      id: id("spell", s.index),
      kind: "spell",
      effects: SPELL_EFFECTS_2024[s.index] ?? [],
      data,
    });
    strings[`${s.index}.name`] = s.name;
    strings[`${s.index}.desc`] = text(s.description);
    if (s.higher_level) strings[`${s.index}.higherLevel`] = text(s.higher_level);
    if (s.material) strings[`${s.index}.material`] = s.material;
    strings[`${s.index}.castingTime`] = s.casting_time;
    strings[`${s.index}.range`] = s.range;
    strings[`${s.index}.duration`] = s.duration;
  }
  return { entries, strings };
}

function convertConditions(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const c of raw.conditions) {
    entries.push({ id: id("condition", c.index), kind: "condition", effects: [], data: {} });
    strings[`${c.index}.name`] = c.name;
    strings[`${c.index}.desc`] = text(c.description);
  }
  return { entries, strings };
}

function convertSchools(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const m of raw.magicSchools) {
    entries.push({ id: id("school", m.index), kind: "school", effects: [], data: {} });
    strings[`${m.index}.name`] = m.name;
    strings[`${m.index}.desc`] = text(m.description);
  }
  return { entries, strings };
}

/**
 * Weapon properties (Finesse, Light...) and the eight mastery properties (Cleave, Graze...), both as
 * `property` entries: a mastery's id is `property/mastery-<name>`, so a weapon's `properties` and its
 * `mastery` never share an id.
 */
function convertProperties(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const p of raw.weaponProperties) {
    entries.push({ id: id("property", p.index), kind: "property", effects: [], data: {} });
    strings[`${p.index}.name`] = p.name;
    strings[`${p.index}.desc`] = text(p.description);
  }
  for (const m of raw.weaponMastery) {
    const slug = `mastery-${m.index}`;
    entries.push({
      id: id("property", slug),
      kind: "property",
      effects: [],
      data: { mastery: true },
    });
    strings[`${slug}.name`] = m.name;
    strings[`${slug}.desc`] = text(m.description);
  }
  return { entries, strings };
}

/**
 * The pieces of a bundle: the 2024 table lists ammunition as one entry ("Arrows", 1 GP) that is a
 * bundle of this many pieces, as the 2014 items are. The price and the weight are the bundle's; the
 * inventory counts pieces.
 */
const BUNDLES: Record<string, number> = {
  arrows: 20,
  bolts: 20,
  "bullets-sling": 20,
  "bullets-firearm": 10,
  needles: 50,
};

const categoriesOf = (e: Raw): string[] =>
  ((e.equipment_categories ?? []) as Raw[]).map((c) => c.index);

/** Every item of the equipment table: weapons, armor, tools, adventuring gear and ammunition. */
function convertEquipment(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const e of raw.equipment) {
    const categories = categoriesOf(e);
    const damage = (d: Raw) => ({ dice: d.damage_dice, type: d.damage_type.index });
    const data: Record<string, unknown> = {
      cost: e.cost ? { amount: e.cost.quantity, unit: e.cost.unit } : { amount: 0, unit: "gp" },
    };
    // The database writes 0 for an item that weighs nothing (a dash in the book).
    if (e.weight !== undefined) data.weight = e.weight;

    if (categories.includes("weapons")) {
      const category = categories.includes("simple-weapons") ? "simple" : "martial";
      data.category = "weapon";
      data.weapon = {
        category,
        kind: categories.includes("melee-weapons") ? "melee" : "ranged",
        ...(e.damage && { damage: damage(e.damage) }),
        ...(e.two_handed_damage && { twoHandedDamage: damage(e.two_handed_damage) }),
        properties: ((e.properties ?? []) as Raw[]).map((p) => id("property", p.index ?? p)),
        range: e.range,
        ...(e.throw_range && { throwRange: e.throw_range }),
        ...(e.mastery && { mastery: id("property", `mastery-${e.mastery.index}`) }),
        // Its own key first, as in the 2014 data: a proficiency with one kind of weapon (the rogue's rapiers, the
        // weapon a Bladesinger of a pack picks) counts for a 2024 character too. The 2014 names of the crossbows differ.
        proficiency: [
          `weapon:${{ "light-crossbow": "crossbows-light", "heavy-crossbow": "crossbows-heavy" }[e.index as string] ?? `${e.index}s`}`,
          `weapon:${category}-weapons`,
        ],
      };
    } else if (categories.includes("armor")) {
      const category = categories.includes("shields")
        ? "shield"
        : (["light", "medium", "heavy"].find((c) => categories.includes(`${c}-armor`)) ?? "light");
      data.category = "armor";
      data.armor = {
        category,
        base: e.armor_class.base,
        dexBonus: e.armor_class.dex_bonus,
        ...(e.armor_class.max_bonus !== undefined && { maxDexBonus: e.armor_class.max_bonus }),
        strengthMinimum: e.str_minimum ?? 0,
        stealthDisadvantage: e.stealth_disadvantage ?? false,
        proficiency:
          category === "shield"
            ? ["armor:shields"]
            : [`armor:${category}-armor`, "armor:all-armor"],
      };
    } else if (categories.some((c) => c === "tools" || /-tools$/.test(c))) {
      // The Disguise Kit is listed as adventuring gear too; it is a tool.
      data.category = "tools";
      data.tool = {
        category:
          categories.find((c) => c !== "tools" && c !== "adventuring-gear") ?? "other-tools",
      };
    } else if (categories.includes("mounts-and-vehicles")) {
      // The source of the fork lists none yet (the book has them: Mounts and Other Animals, Tack, Harness and Drawn
      // Vehicles, Waterborne vehicles); the entries are written in the form the 2014 database has, plus the columns
      // of the book's table for ships.
      data.category = "mounts-and-vehicles";
      data.vehicle = {
        category: categories.find((c) => c !== "mounts-and-vehicles") ?? "mounts-and-vehicles",
        ...(e.speed && { speed: { amount: e.speed.quantity, unit: e.speed.unit } }),
        ...(e.crew !== undefined && { crew: e.crew }),
        ...(e.passengers !== undefined && { passengers: e.passengers }),
        ...(e.cargo_capacity !== undefined && { cargo: e.cargo_capacity }),
        ...(e.armor_class !== undefined && { armorClass: e.armor_class }),
        ...(e.hit_points !== undefined && { hitPoints: e.hit_points }),
        ...(e.damage_threshold !== undefined && { damageThreshold: e.damage_threshold }),
      };
      if (e.capacity) strings[`${e.index}.capacity`] = e.capacity;
    } else if (categories.includes("adventuring-gear") || categories.includes("ammunition")) {
      data.category = "adventuring-gear";
      const bundle = BUNDLES[e.index];
      data.gear = {
        // A pack is anything with contents (the Explorer's Pack lacks the category in the database).
        category:
          categories.includes("equipment-packs") || e.contents
            ? "equipment-packs"
            : categories.includes("ammunition")
              ? "ammunition"
              : "standard-gear",
        ...(bundle && { bundleSize: bundle }),
        ...(e.contents && {
          contents: (e.contents as Raw[]).map((c) => ({
            item: id("item", c.item.index),
            quantity: c.quantity,
          })),
        }),
      };
    } else {
      throw new Error(`Unknown equipment categories for ${e.index}: ${categories.join(", ")}`);
    }

    entries.push({ id: id("item", e.index), kind: "item", effects: [], data });
    // Ammunition is counted in pieces (a line of 20 arrows): its name carries no count.
    strings[`${e.index}.name`] = e.name;
    if (e.description) strings[`${e.index}.desc`] = text(e.description);
  }
  return { entries, strings };
}

/**
 * The choices of starting equipment of a class or a background, in the form the Equipment step reads:
 * a part is a counted item, some gold, or a pick from a category ("a gaming set").
 */
function startingChoices(rawSets: Raw[] | undefined): Record<string, unknown>[] {
  const parts = (o: Raw): Record<string, unknown>[] => {
    switch (o.option_type) {
      case "multiple":
        return (o.items as Raw[]).flatMap(parts);
      case "counted_reference":
        // The Cleric, the Paladin and the Acolyte start with "a Holy Symbol": the source names the category, not an
        // item, so it is a pick from that category (an amulet, an emblem or a reliquary), never an item of its own.
        if (String(o.of.url).includes("/equipment-categories/"))
          return [{ category: o.of.index, count: o.count }];
        return [{ item: id("item", o.of.index), quantity: o.count }];
      case "money":
        if (o.unit !== "gp") throw new Error(`Starting money in ${o.unit}`);
        return [{ gold: o.count }];
      case "choice": {
        // A pick from one category, or from several joined by "+" (the Monk: an artisan's tool or an instrument).
        const from = o.choice.from;
        const category: string =
          from.option_set_type === "options_array"
            ? (from.options as Raw[]).map((n) => n.choice.from.equipment_category.index).join("+")
            : from.equipment_category.index;
        return [{ category, count: o.choice.choose }];
      }
      default:
        throw new Error(`Unknown starting equipment option: ${o.option_type}`);
    }
  };
  return (rawSets ?? []).map((set) => ({
    options: (set.from.options as Raw[]).map((o) => ({ items: parts(o) })),
  }));
}

/**
 * The magic items of the SRD: plain items (`category "magic-items"`, rarity, attunement, where they are worn), the text
 * says what they do, as in the 5.1 build. The entries that only point to their variants ("Armor, +1, +2, or +3": the
 * variants carry that entry's picture) are left out, the variants are listed. A rarity that varies has none.
 */
function convertMagicItems(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  const parents = new Set(
    (raw.magicItems as Raw[])
      .filter((m) => m.variant)
      .map((m) => /\/([^/]+)\.png$/.exec(String(m.image))?.[1])
      .filter((p) => p && !(raw.magicItems as Raw[]).some((m) => m.variant && m.index === p)),
  );
  const category: Record<string, string> = {
    armor: "armor",
    weapons: "weapon",
    rings: "ring",
    staffs: "staff",
    wands: "wand",
    potions: "potion",
    "wondrous-items": "wondrous-items",
  };
  for (const m of raw.magicItems as Raw[]) {
    if (!m.variant && parents.has(m.index)) continue;
    const kind = String(m.desc[0] ?? "");
    // The book says what kind of armor it is ("Armor (Shield)"); the table of the 5.1 build knows the shields by name.
    const slot = /\(Shield\)/i.test(kind)
      ? "shield"
      : magicItemSlot(
          m.index,
          kind === "Rod"
            ? "rod"
            : (category[m.equipment_category.index] ?? m.equipment_category.index),
        );
    const rarity = String(m.rarity.name)
      .replace(/\s*\(.*$/, "")
      .toLowerCase()
      .replace(/ /g, "-");
    entries.push({
      id: id("item", m.index),
      kind: "item",
      effects: ITEM_EFFECTS_2024[m.index] ?? [],
      data: {
        category: "magic-items",
        cost: { amount: 0, unit: "gp" },
        ...(rarity !== "rarity-varies" && { rarity }),
        attunement: Boolean(m.attunement),
        ...(slot && { slot }),
      },
    });
    strings[`${m.index}.name`] = m.name;
    strings[`${m.index}.desc`] = text((m.desc as string[]).join("\n")) ?? "";
  }
  return { entries, strings };
}

/** The nine alignments and "unaligned" of the book: a name, an abbreviation and what the book says of it. */
function convertAlignments(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const a of raw.alignments) {
    entries.push({ id: id("alignment", a.index), kind: "alignment", effects: [], data: {} });
    strings[`${a.index}.name`] = a.name;
    strings[`${a.index}.abbreviation`] = a.abbreviation;
    strings[`${a.index}.desc`] = text(a.description) ?? "";
  }
  return { entries, strings };
}

/** The poisons of the Gameplay Toolbox: items with a price per dose and the way they are delivered. */
function convertPoisons(raw: RawSource): Converted {
  const entries: Entry[] = [];
  const strings: Strings = {};
  for (const p of raw.poisons) {
    entries.push({
      id: id("item", p.index),
      kind: "item",
      effects: [],
      data: {
        category: "adventuring-gear",
        cost: { amount: p.cost, unit: "gp" },
        gear: { category: "poisons" },
        poison: { delivery: p.type },
      },
    });
    strings[`${p.index}.name`] = p.name;
    strings[`${p.index}.desc`] = text(p.description) ?? "";
  }
  return { entries, strings };
}

const merge = (...parts: Converted[]): Converted => ({
  entries: parts.flatMap((p) => p.entries),
  strings: Object.assign({}, ...parts.map((p) => p.strings)),
});

export function convertAll(raw: RawSource): Record<string, Converted> {
  const table = proficiencyTable(raw);
  const [species, traits] = convertSpecies(raw, table);
  const classPart = convertClasses(raw, table);
  const subclassPart = convertSubclasses(raw);
  const backgroundPart = convertBackgrounds(raw, table);
  const items = convertEquipment(raw);
  const choiceTraits = convertChoiceTraits(raw);
  // The Fighter's Weapon Mastery: as many kinds of weapon as the class table says (`weaponMastery`).
  const weapons = items.entries.filter((e) => e.data.category === "weapon");
  for (const feature of [...classPart.features.entries, ...subclassPart.features.entries]) {
    const slug = feature.id.split("/")[1] ?? "";
    const before = REPLACES[slug];
    if (before) feature.data = { ...feature.data, replaces: [id("feature", before)] };
    const traitChoice = choiceTraits.choices[slug];
    if (traitChoice) feature.effects = [...feature.effects, traitChoice];
    const pick = FEAT_PICKS[slug];
    if (pick)
      feature.effects = [
        {
          type: "choice",
          id: pick.id,
          choose: 1,
          grants: "feat",
          from: featIdsOf(raw, pick.category),
          featCategory: pick.category,
        },
      ];
    const mastery = MASTERY_PICKS[slug];
    if (mastery)
      feature.effects = [
        {
          type: "choice",
          id: "masteries",
          choose: mastery.choose,
          ...(mastery.byClassTable && { chooseBy: "weaponMastery" }),
          grants: "mastery",
          from: weapons
            .filter((e) => mastery.from(e, classProficiencies(raw, slug)))
            .map((e) => e.id),
        },
      ];
    // Primal Knowledge: one more skill from the list the Barbarian chose from at level 1.
    if (slug === "barbarian-primal-knowledge") {
      const skills = raw.classes.find((c) => c.index === "barbarian")?.proficiency_choices?.[0];
      if (skills)
        feature.effects = [proficiencyChoice(table, "primal-knowledge", { ...skills, choose: 1 })];
    }
  }
  return {
    ability: convertAbilities(raw),
    skill: convertSkills(raw),
    language: convertLanguages(raw),
    proficiency: convertProficiencies(raw, table),
    feat: convertFeats(raw, table),
    background: backgroundPart.backgrounds,
    species,
    trait: merge(traits, backgroundPart.traits, choiceTraits.traits),
    class: classPart.classes,
    subclass: subclassPart.subclasses,
    feature: merge(classPart.features, subclassPart.features),
    alignment: convertAlignments(raw),
    item: merge(items, convertMagicItems(raw), convertPoisons(raw)),
    monster: convertMonsters(raw, PACK),
    property: convertProperties(raw),
    spell: convertSpells(raw),
    school: convertSchools(raw),
    condition: convertConditions(raw),
  };
}
