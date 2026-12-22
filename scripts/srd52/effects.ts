/**
 * Effects of the 2024 features, written by hand from the book (the database has text only), as the
 * 5.1 build does in `scripts/srd51/effects.ts`. Keyed by the feature slug (the 5e-database index;
 * a subclass feature is `<subclass>-<name>`). A feature that is not here is text only.
 *
 * Pilot set: Fighter and Champion. Weapon Mastery, Tactical Mind, Studied Attacks and the Fighting
 * Style / Epic Boon feat picks wait for the engine work listed in the 2024 gap list.
 */
import type { Effect } from "../../src/data/schema";

/** The skills of the 2024 book, for the choices that name any of them (Expertise). */
const SKILLS = [
  "acrobatics",
  "animal-handling",
  "arcana",
  "athletics",
  "deception",
  "history",
  "insight",
  "intimidation",
  "investigation",
  "medicine",
  "nature",
  "perception",
  "performance",
  "persuasion",
  "religion",
  "sleight-of-hand",
  "stealth",
  "survival",
];

const pickSpell = (
  id: string,
  choose: number,
  where: Partial<Extract<Effect, { type: "choice" }>>,
): Effect => ({ type: "choice", id, choose, grants: "spell", from: [], ...where });
const arcanum = (level: number): Effect =>
  pickSpell(`arcanum-${level}`, 1, {
    spellLevel: level,
    spellClass: "srd52:class/warlock",
    free: true,
  });

export const FEATURE_EFFECTS: Record<string, Effect[]> = {
  // Two uses at level 1, three at 4, four at 10 (the Fighter Features table): a short rest gives back one.
  // Using it heals 1d10 plus the Fighter level.
  "fighter-second-wind": [
    { type: "uses", term: 2, recharge: "long", shortRegain: 1, minLevel: 1 },
    { type: "uses", term: 3, recharge: "long", shortRegain: 1, minLevel: 4 },
    { type: "uses", term: 4, recharge: "long", shortRegain: 1, minLevel: 10 },
    { type: "selfHeal", dice: "1d10", perLevel: 1 },
  ],
  // After a failed ability check: add 1d10 by using up one use of Second Wind (not spent if the check still fails).
  "fighter-tactical-mind": [
    { type: "checkBoost", dice: "1d10", spends: "srd52:feature/fighter-second-wind" },
  ],
  // The Attack action makes two, three, then four attacks: three features, each replacing the one before.
  "fighter-extra-attack": [{ type: "extraAttack", attacks: 2 }],
  "fighter-two-extra-attacks": [{ type: "extraAttack", attacks: 3 }],
  "fighter-three-extra-attacks": [{ type: "extraAttack", attacks: 4 }],
  // One use, two from level 17.
  "fighter-action-surge": [
    { type: "uses", term: 1, recharge: "short", minLevel: 2 },
    { type: "uses", term: 2, recharge: "short", minLevel: 17 },
  ],
  // Three uses from level 17 is the table's; 1 at 9, 2 at 13, 3 at 17.
  "fighter-indomitable": [
    { type: "uses", term: 1, recharge: "long", minLevel: 9 },
    { type: "uses", term: 2, recharge: "long", minLevel: 13 },
    { type: "uses", term: 3, recharge: "long", minLevel: 17 },
  ],
  "champion-improved-critical": [{ type: "critRange", min: 19 }],
  "champion-superior-critical": [{ type: "critRange", min: 18 }],
  "champion-remarkable-athlete": [
    { type: "rollAdvantage", on: "initiative" },
    { type: "rollAdvantage", on: "skill", skill: "athletics" },
  ],

  // ---- Barbarian. Rage and Weapon Mastery count from the class table (`rage_count`, `weapon_mastery`);
  // Danger Sense, Reckless Attack and the Brutal Strikes are text (they are about advantage).
  "barbarian-feral-instinct": [{ type: "rollAdvantage", on: "initiative" }],
  "barbarian-unarmored-defense": [
    { type: "unarmoredDefense", base: 10, add: ["con"], shield: true },
  ],
  "barbarian-extra-attack": [{ type: "extraAttack", attacks: 2 }],
  "barbarian-fast-movement": [
    { type: "modifier", target: "speed", value: 10, when: "noHeavyArmor" },
  ],
  "barbarian-primal-champion": [
    { type: "abilityBonus", ability: "str", value: 4, max: 25 },
    { type: "abilityBonus", ability: "con", value: 4, max: 25 },
  ],
  // Intimidating Presence: once per Long Rest (or by spending a use of Rage, which is for the person to do).
  // The save DC is 8 plus the Strength modifier and the Proficiency Bonus.
  "path-of-the-berserker-intimidating-presence": [
    { type: "uses", term: 1, recharge: "long" },
    { type: "featureValue", name: "dc", term: 8 },
    { type: "featureValue", name: "dc", term: { mod: "str" } },
    { type: "featureValue", name: "dc", term: { of: "proficiency" } },
  ],

  // ---- Monk. The Martial Arts die and the Focus Points come from the class table.
  "monk-unarmored-defense": [{ type: "unarmoredDefense", base: 10, add: ["wis"], shield: false }],
  // Flurry of Blows, Patient Defense and Step of the Wind take 1 point each: the unarmed strike card has the button.
  "monk-monks-focus": [{ type: "spends", pool: "focus", cost: 1 }],
  "monk-unarmored-movement": [
    { type: "modifier", target: "speed", value: 10, when: "unarmoredNoShield", minLevel: 2 },
    { type: "modifier", target: "speed", value: 5, when: "unarmoredNoShield", minLevel: 6 },
    { type: "modifier", target: "speed", value: 5, when: "unarmoredNoShield", minLevel: 10 },
    { type: "modifier", target: "speed", value: 5, when: "unarmoredNoShield", minLevel: 14 },
    { type: "modifier", target: "speed", value: 5, when: "unarmoredNoShield", minLevel: 18 },
  ],
  "monk-uncanny-metabolism": [{ type: "uses", term: 1, recharge: "long" }],
  "monk-extra-attack": [{ type: "extraAttack", attacks: 2 }],
  "monk-disciplined-survivor": [
    ...(["str", "dex", "con", "int", "wis", "cha"] as const).map(
      (target): Effect => ({ type: "proficiency", category: "save", target }),
    ),
    { type: "spends", pool: "focus", cost: 1 },
  ],
  "monk-superior-defense": [{ type: "spends", pool: "focus", cost: 3 }],
  "monk-body-and-mind": [
    { type: "abilityBonus", ability: "dex", value: 4, max: 25 },
    { type: "abilityBonus", ability: "wis", value: 4, max: 25 },
  ],
  // Wholeness of Body: Wisdom modifier uses (at least one), then a Long Rest.
  // Heals the Martial Arts die plus the Wisdom modifier, at least 1 hit point.
  "warrior-of-the-open-hand-wholeness-of-body": [
    { type: "uses", term: { mod: "wis" }, recharge: "long", min: 1 },
    { type: "selfHeal", martialArts: true, plus: "wis", minimum: 1 },
  ],

  // ---- Rogue. Sneak Attack comes from the class table (`sneak_attack`); Weapon Mastery is a choice of two.
  "rogue-expertise": [
    { type: "choice", id: "expertise", choose: 2, grants: "expertise", from: SKILLS },
    {
      type: "when",
      requires: "[level:rogue:6]",
      effects: [
        { type: "choice", id: "expertise-2", choose: 2, grants: "expertise", from: SKILLS },
      ],
    },
  ],
  "rogue-reliable-talent": [{ type: "d20Floor", value: 10, on: "proficientSkills" }],
  "rogue-slippery-mind": [
    { type: "proficiency", category: "save", target: "wis" },
    { type: "proficiency", category: "save", target: "cha" },
  ],
  "rogue-stroke-of-luck": [{ type: "uses", term: 1, recharge: "short" }],
  "thief-second-story-work": [{ type: "movement", mode: "climb", feet: "walk" }],
  "thief-use-magic-device": [{ type: "attunementMax", value: 4 }],

  // ---- Paladin. Lay On Hands and Channel Divinity come from the class table; the spell slots and the number
  // of prepared spells too. A feature that gives a spell always prepared and one free cast a day is the spell
  // (`grantSpell`) and a counter of one use.
  "paladin-paladins-smite": [
    { type: "grantSpell", spell: "srd52:spell/divine-smite" },
    { type: "uses", term: 1, recharge: "long" },
  ],
  "paladin-extra-attack": [{ type: "extraAttack", attacks: 2 }],
  "paladin-faithful-steed": [
    { type: "grantSpell", spell: "srd52:spell/find-steed" },
    { type: "uses", term: 1, recharge: "long" },
  ],
  "paladin-aura-of-protection": [
    { type: "modifier", target: "save", value: 0, plus: "cha", min: 1 },
  ],
  "paladin-abjure-foes": [{ type: "spends", pool: "channelDivinity" }],
  "paladin-aura-of-courage": [{ type: "conditionImmunity", condition: "frightened" }],
  "paladin-radiant-strikes": [
    {
      type: "extraDamage",
      damageType: "radiant",
      steps: [{ minLevel: 11, dice: "1d8" }],
      note: "oncePerTurn",
    },
  ],
  "oath-of-devotion-sacred-weapon": [{ type: "spends", pool: "channelDivinity" }],
  "oath-of-devotion-aura-of-devotion": [{ type: "conditionImmunity", condition: "charmed" }],
  // Radiant damage to an enemy that starts its turn in the aura: the Charisma modifier plus the Proficiency Bonus.
  "oath-of-devotion-holy-nimbus": [
    { type: "uses", term: 1, recharge: "long" },
    { type: "featureValue", name: "damage", term: { mod: "cha" } },
    { type: "featureValue", name: "damage", term: { of: "proficiency" } },
  ],

  // ---- Ranger. Favored Enemy: Hunter's Mark always prepared, cast free twice, up to six times.
  "ranger-favored-enemy": [
    { type: "grantSpell", spell: "srd52:spell/hunters-mark" },
    { type: "uses", term: 2, recharge: "long", minLevel: 1 },
    { type: "uses", term: 3, recharge: "long", minLevel: 5 },
    { type: "uses", term: 4, recharge: "long", minLevel: 9 },
    { type: "uses", term: 5, recharge: "long", minLevel: 13 },
    { type: "uses", term: 6, recharge: "long", minLevel: 17 },
  ],
  "ranger-deft-explorer": [
    { type: "choice", id: "expertise", choose: 1, grants: "expertise", from: SKILLS },
  ],
  "ranger-extra-attack": [{ type: "extraAttack", attacks: 2 }],
  "ranger-roving": [
    { type: "modifier", target: "speed", value: 10, when: "noHeavyArmor" },
    { type: "movement", mode: "climb", feet: "walk" },
    { type: "movement", mode: "swim", feet: "walk" },
  ],
  "ranger-expertise": [
    { type: "choice", id: "expertise", choose: 2, grants: "expertise", from: SKILLS },
  ],
  "ranger-tireless": [{ type: "uses", term: { mod: "wis" }, recharge: "long", min: 1 }],
  "ranger-natures-veil": [{ type: "uses", term: { mod: "wis" }, recharge: "long", min: 1 }],
  "ranger-feral-senses": [{ type: "sense", sense: "blindsight", range: 30 }],

  // ---- Bard. The uses and the die of Bardic Inspiration come from the class table (`bardic_inspiration_die`).
  "bard-expertise": [
    { type: "choice", id: "expertise", choose: 2, grants: "expertise", from: SKILLS },
    {
      type: "when",
      requires: "[level:bard:9]",
      effects: [
        { type: "choice", id: "expertise-2", choose: 2, grants: "expertise", from: SKILLS },
      ],
    },
  ],
  "bard-jack-of-all-trades": [{ type: "halfProficiency", round: "down", skillsOnly: true }],
  // The prepared spells, not the cantrips, can come from these lists too.
  "bard-magical-secrets": [
    {
      type: "spellList",
      spells: [],
      classes: ["srd52:class/bard"],
      fromClasses: ["srd52:class/cleric", "srd52:class/druid", "srd52:class/wizard"],
      noCantrips: true,
    },
  ],
  // One spell of each level from 6 to 9, cast once between Long Rests without a slot.
  "warlock-mystic-arcanum": [
    arcanum(6),
    ...(
      [
        [7, 13],
        [8, 15],
        [9, 17],
      ] as const
    ).map(
      ([level, from]): Effect => ({
        type: "when",
        requires: `[level:warlock:${from}]`,
        effects: [arcanum(level)],
      }),
    ),
  ],
  // At will, at their lowest level. That they are in the spellbook and take an action is for the person to see.
  "wizard-spell-mastery": [
    pickSpell("first", 1, { spellLevel: 1, spellClass: "srd52:class/wizard", atWill: true }),
    pickSpell("second", 1, { spellLevel: 2, spellClass: "srd52:class/wizard", atWill: true }),
  ],
  "wizard-signature-spells": [
    pickSpell("signature", 2, {
      spellLevel: 3,
      spellClass: "srd52:class/wizard",
      free: true,
      rest: "short",
    }),
  ],
  // Always prepared, and the two words of life and death.
  "bard-words-of-creation": [
    { type: "grantSpell", spell: "srd52:spell/power-word-heal" },
    { type: "grantSpell", spell: "srd52:spell/power-word-kill" },
  ],
  "college-of-lore-bonus-proficiencies": [
    {
      type: "choice",
      id: "skills",
      choose: 3,
      grants: "proficiency",
      from: SKILLS.map((skill) => `skill:${skill}`),
    },
  ],
  "college-of-lore-cutting-words": [{ type: "spends", pool: "bardicInspiration" }],
  "college-of-lore-peerless-skill": [{ type: "spends", pool: "bardicInspiration" }],

  // ---- Cleric. Channel Divinity comes from the class table (`channel_divinity_charges`).
  "cleric-divine-intervention": [{ type: "uses", term: 1, recharge: "long" }],
  "life-domain-disciple-of-life": [{ type: "spellHealing", plusSlotLevel: 2 }],
  // Hit Points to divide: five times the Cleric level (the terms add up, there is no product).
  "life-domain-preserve-life": [
    { type: "spends", pool: "channelDivinity" },
    ...Array.from(
      { length: 5 },
      (): Effect => ({
        type: "featureValue",
        name: "hp",
        term: { classLevel: "cleric" },
      }),
    ),
  ],
  "life-domain-blessed-healer": [{ type: "spellHealing", selfPlusSlotLevel: 2 }],
  "life-domain-supreme-healing": [{ type: "spellHealing", maxDice: true }],

  // ---- Druid. Wild Shape comes from the class table (`wild_shape_uses`, and the Challenge Rating from its Beast Shapes table).
  "druid-druidic": [{ type: "grantSpell", spell: "srd52:spell/speak-with-animals" }],
  // Immunity to Poisoned; the Resistance of the land is in the trait of the land picked with Circle Spells.
  "circle-of-the-land-natures-ward": [{ type: "conditionImmunity", condition: "poisoned" }],
  // The damage and the healing: 2d6, 3d6 at Druid level 10, 4d6 at 14. The first text that applies is shown,
  // so the highest level comes first.
  "circle-of-the-land-lands-aid": [
    { type: "spends", pool: "wildShape" },
    { type: "featureValue", name: "dice", term: { text: "4d6" }, minLevel: 14 },
    { type: "featureValue", name: "dice", term: { text: "3d6" }, minLevel: 10 },
    { type: "featureValue", name: "dice", term: { text: "2d6" } },
  ],
  "circle-of-the-land-natural-recovery": [{ type: "uses", term: 1, recharge: "long" }],
  "circle-of-the-land-natures-sanctuary": [{ type: "spends", pool: "wildShape" }],

  // ---- Sorcerer. Sorcery Points come from the class table (`sorcery_points`).
  "sorcerer-innate-sorcery": [{ type: "uses", term: 2, recharge: "long" }],
  "sorcerer-sorcerous-restoration": [{ type: "uses", term: 1, recharge: "long" }],
  // 3 more Hit Points at level 3 and 1 for each level: 1 for each Sorcerer level; Armor Class 10 + Dexterity + Charisma without armor.
  "draconic-sorcery-draconic-resilience": [
    { type: "unarmoredDefense", base: 10, add: ["cha"], shield: false },
    { type: "modifier", target: "hpPerLevel", value: 1 },
  ],
  "draconic-sorcery-dragon-wings": [{ type: "uses", term: 1, recharge: "long" }],
  "draconic-sorcery-dragon-companion": [
    { type: "grantSpell", spell: "srd52:spell/summon-dragon" },
    { type: "uses", term: 1, recharge: "long" },
  ],

  // ---- Warlock. The Pact Magic slots and the invocations come from the class table.
  "warlock-magical-cunning": [{ type: "uses", term: 1, recharge: "long" }],
  "warlock-contact-patron": [
    { type: "grantSpell", spell: "srd52:spell/contact-other-plane" },
    { type: "uses", term: 1, recharge: "long" },
  ],
  // Temporary Hit Points: the Charisma modifier plus the Warlock level (the book's minimum of 1 is not shown).
  "fiend-patron-dark-ones-blessing": [
    { type: "featureValue", name: "tempHp", term: { mod: "cha" } },
    { type: "featureValue", name: "tempHp", term: { classLevel: "warlock" } },
  ],
  "fiend-patron-dark-ones-own-luck": [
    { type: "uses", term: { mod: "cha" }, recharge: "long", min: 1 },
  ],
  "fiend-patron-hurl-through-hell": [{ type: "uses", term: 1, recharge: "long" }],

  // ---- Wizard. Arcane Recovery is a fact of the class (half the level, rounded up).
  "wizard-arcane-recovery": [{ type: "uses", term: 1, recharge: "long" }],
  "wizard-scholar": [
    {
      type: "choice",
      id: "expertise",
      choose: 1,
      grants: "expertise",
      from: ["arcana", "history", "investigation", "medicine", "nature", "religion"],
    },
  ],
  "evoker-empowered-evocation": [
    { type: "spellDamage", plus: "int", school: "evocation", once: true },
  ],
  // Two Evocation spells of up to level 2 at once, then one more at each new level of slots (levels 5, 7, ... 17).
  "evoker-evocation-savant": [
    { type: "spellbookSchool", school: "evocation", count: 2 },
    ...[5, 7, 9, 11, 13, 15, 17].map(
      (level): Effect => ({ type: "spellbookSchool", school: "evocation", count: 1, level }),
    ),
  ],
};

/**
 * What a 2024 feat asks for when the source leaves part of it out (it gives Grappler only its level), by feat slug: the
 * expression the picker and the sheet read (`data.requires`, in place of the list) and the book's words for it.
 * Commas mean "and" and bind tighter than `||`, so an "or" goes in brackets.
 */
export const FEAT_REQUIRES: Record<string, { requires: string; prerequisite: string }> = {
  grappler: {
    requires: "[level:4],([str:13]||[dex:13])",
    prerequisite: "Level 4+, Strength or Dexterity 13+",
  },
};

/**
 * Effects of the 2024 feats, by feat slug. The Fighting Style feats are the 2014 styles, now feats
 * a class feature lets the person pick. A feat that is not here is text only (Savage Attacker, the
 * Epic Boons). Magic Initiate and Skilled get their choices in `convertFeats`.
 */
export const FEAT_EFFECTS: Record<string, Effect[]> = {
  archery: [{ type: "modifier", target: "attack", value: 2, when: "ranged" }],
  defense: [{ type: "modifier", target: "ac", value: 1, when: "wearingArmor" }],
  // The off-hand weapon adds its ability modifier to damage (the engine reads this flag by name).
  "two-weapon-fighting": [{ type: "flag", id: "two-weapon-fighting" }],
  // Initiative Proficiency: the proficiency bonus on the roll.
  alert: [{ type: "modifier", target: "initiative", value: 0, plus: "proficiency" }],
};

/**
 * Class features that are a pick of feats of one category, by feature slug: the Fighting Style of
 * the Fighter and the Champion's second one, and the Fighter's Epic Boon.
 */
export const FEAT_PICKS: Record<string, { category: string; id: string }> = {
  "fighter-fighting-style": { category: "fighting-style", id: "fighting-style" },
  "champion-additional-fighting-style": { category: "fighting-style", id: "fighting-style" },
  "fighter-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "barbarian-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "paladin-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "ranger-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "bard-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "cleric-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "druid-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "sorcerer-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "warlock-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "wizard-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "paladin-fighting-style": { category: "fighting-style", id: "fighting-style" },
  "ranger-fighting-style": { category: "fighting-style", id: "fighting-style" },
  "monk-epic-boon": { category: "epic-boon", id: "epic-boon" },
  "rogue-epic-boon": { category: "epic-boon", id: "epic-boon" },
};

/**
 * Features that stand in for the step before them (the Fighter's Extra Attack grows by three features): feature slug
 * to the slug it replaces. The sheet hides the older step and the new one says what it replaces.
 */
export const REPLACES: Record<string, string> = {
  "fighter-two-extra-attacks": "fighter-extra-attack",
  "fighter-three-extra-attacks": "fighter-two-extra-attacks",
};

/** How a feature is used: `bonus` for a Bonus Action, `action` for an action, `reaction`. */
export const ACTIVATION: Record<string, "action" | "bonus" | "reaction"> = {
  "fighter-second-wind": "bonus",
  "barbarian-rage": "bonus",
  "path-of-the-berserker-retaliation": "reaction",
  "path-of-the-berserker-intimidating-presence": "bonus",
  "monk-deflect-attacks": "reaction",
  "monk-slow-fall": "reaction",
  "warrior-of-the-open-hand-wholeness-of-body": "bonus",
  "rogue-cunning-action": "bonus",
  "rogue-steady-aim": "bonus",
  "rogue-uncanny-dodge": "reaction",
  "thief-fast-hands": "bonus",
  "paladin-lay-on-hands": "bonus",
  "paladin-paladins-smite": "bonus",
  "paladin-abjure-foes": "action",
  "oath-of-devotion-holy-nimbus": "bonus",
  "ranger-tireless": "action",
  "ranger-natures-veil": "bonus",
  "bard-bardic-inspiration": "bonus",
  "bard-countercharm": "reaction",
  "college-of-lore-cutting-words": "reaction",
  "cleric-divine-intervention": "action",
  "life-domain-preserve-life": "action",
  "druid-wild-shape": "bonus",
  "druid-wild-companion": "action",
  "circle-of-the-land-lands-aid": "action",
  "circle-of-the-land-natures-sanctuary": "action",
  "sorcerer-innate-sorcery": "bonus",
  "draconic-sorcery-dragon-wings": "bonus",
  "fiend-patron-dark-ones-own-luck": "reaction",
};

// ---- Species. The database has the text of the traits, not what they do; these are written from the book.
const PB_LONG: Effect = { type: "uses", term: { of: "proficiency" }, recharge: "long" };
/** "Intelligence, Wisdom, or Charisma is your spellcasting ability for the spells you cast with this trait". */
const CAST_WITH: Effect = {
  type: "choice",
  id: "spellcasting-ability",
  choose: 1,
  grants: "spellAbility",
  from: ["int", "wis", "cha"],
};
const spellOf = (slug: string, minLevel?: number): Effect => ({
  type: "grantSpell",
  spell: `srd52:spell/${slug}`,
  ...(minLevel !== undefined && { minLevel, free: true }),
});
/**
 * What every Fiendish Legacy adds: the ability pick, and Thaumaturgy of the tiefling's Otherworldly Presence,
 * which "uses the same spellcasting ability you use for your Fiendish Legacy trait".
 */
const LEGACY_CAST: Effect[] = [spellOf("thaumaturgy"), CAST_WITH];
const resists = (damage: string): Effect => ({ type: "defense", kind: "resistance", damage });
const darkvision = (range: number): Effect => ({ type: "sense", sense: "darkvision", range });

/** Effects of the traits of a species, by trait index. Advantage on saves and the like stay text. */
export const TRAIT_EFFECTS: Record<string, Effect[]> = {
  "darkvision-60": [darkvision(60)],
  "darkvision-120": [darkvision(120)],
  // "You also count as one size larger when determining your carrying capacity."
  "powerful-build": [{ type: "carryingCapacity", value: 2 }],
  "draconic-flight": [{ type: "uses", term: 1, recharge: "long", minLevel: 5 }],
  "dwarven-resilience": [resists("poison")],
  // +1 hit point, and +1 more at every level.
  "dwarven-toughness": [{ type: "modifier", target: "hpPerLevel", value: 1 }],
  stonecunning: [PB_LONG],
  "adrenaline-rush": [{ type: "uses", term: { of: "proficiency" }, recharge: "short" }],
  "relentless-endurance": [{ type: "uses", term: 1, recharge: "long" }],
  "large-form": [{ type: "uses", term: 1, recharge: "long", minLevel: 5 }],
  // Otherworldly Presence: Thaumaturgy is cast with the ability of the Fiendish Legacy, so each legacy gives it
  // (see SUBSPECIES_EFFECTS), where that ability is picked.
};

/** How a trait of a species is used. */
export const TRAIT_ACTIVATION: Record<string, "action" | "bonus" | "reaction"> = {
  "draconic-flight": "bonus",
  stonecunning: "bonus",
  "adrenaline-rush": "bonus",
  "large-form": "bonus",
};

const DRAGONS: Record<string, string> = {
  black: "acid",
  blue: "lightning",
  brass: "fire",
  bronze: "lightning",
  copper: "acid",
  gold: "fire",
  green: "poison",
  red: "fire",
  silver: "cold",
  white: "cold",
};

/**
 * The options a species picks from (a dragon ancestor, an elven lineage, a giant ancestry, a fiendish
 * legacy), by subspecies index. A spell that comes at the 3rd or the 5th level of the character is cast once
 * between long rests without a slot (`free`).
 */
export const SUBSPECIES_EFFECTS: Record<string, Effect[]> = {
  ...Object.fromEntries(
    Object.entries(DRAGONS).map(([dragon, damage]) => [
      `draconic-ancestor-${dragon}`,
      [resists(damage), PB_LONG],
    ]),
  ),
  "elven-lineage-drow": [
    darkvision(120),
    spellOf("dancing-lights"),
    spellOf("faerie-fire", 3),
    spellOf("darkness", 5),
    CAST_WITH,
  ],
  "elven-lineage-high-elf": [
    spellOf("prestidigitation"),
    spellOf("detect-magic", 3),
    spellOf("misty-step", 5),
    CAST_WITH,
  ],
  "elven-lineage-wood-elf": [
    { type: "modifier", target: "speed", value: 5 },
    spellOf("druidcraft"),
    spellOf("longstrider", 3),
    spellOf("pass-without-trace", 5),
    CAST_WITH,
  ],
  // Speak with Animals: a number of times equal to the proficiency bonus, between long rests.
  "gnomish-lineage-forest-gnome": [
    spellOf("minor-illusion"),
    spellOf("speak-with-animals"),
    PB_LONG,
    CAST_WITH,
  ],
  "gnomish-lineage-rock-gnome": [spellOf("mending"), spellOf("prestidigitation"), CAST_WITH],
  "giant-ancestry-clouds-jaunt": [PB_LONG],
  "giant-ancestry-fires-burn": [PB_LONG],
  "giant-ancestry-frosts-chill": [PB_LONG],
  "giant-ancestry-hills-tumble": [PB_LONG],
  "giant-ancestry-stones-endurance": [PB_LONG],
  "giant-ancestry-storms-thunder": [PB_LONG],
  "fiendish-legacy-abyssal": [
    resists("poison"),
    spellOf("poison-spray"),
    spellOf("ray-of-sickness", 3),
    spellOf("hold-person", 5),
    ...LEGACY_CAST,
  ],
  "fiendish-legacy-chthonic": [
    resists("necrotic"),
    spellOf("chill-touch"),
    spellOf("false-life", 3),
    spellOf("ray-of-enfeeblement", 5),
    ...LEGACY_CAST,
  ],
  "fiendish-legacy-infernal": [
    resists("fire"),
    spellOf("fire-bolt"),
    spellOf("hellish-rebuke", 3),
    spellOf("darkness", 5),
    ...LEGACY_CAST,
  ],
};

export const SUBSPECIES_ACTIVATION: Record<string, "action" | "bonus" | "reaction"> = {
  ...Object.fromEntries(Object.keys(DRAGONS).map((d) => [`draconic-ancestor-${d}`, "action"])),
  "giant-ancestry-clouds-jaunt": "bonus",
  "giant-ancestry-stones-endurance": "reaction",
  "giant-ancestry-storms-thunder": "reaction",
};

/** The trait of each species that holds its choice of subspecies. */
export const SUBSPECIES_TRAIT: Record<string, string> = {
  dragonborn: "draconic-ancestry",
  elf: "elven-lineage",
  gnome: "gnomish-lineage",
  goliath: "giant-ancestry",
  tiefling: "fiendish-legacy",
};

// ---- Eldritch Invocations. A spell that an invocation lets the Warlock cast "without expending a spell slot" is cast at
// will (listed as a cantrip, no slot); the rest of them (the pact weapon, advantage, the extra attacks) stays text.
const atWillSpell = (slug: string): Effect => ({
  type: "grantSpell",
  spell: `srd52:spell/${slug}`,
  atWill: true,
});

/** Effects of the Eldritch Invocations, by feature slug (the repeatable ones are made by the converter). */
export const INVOCATION_EFFECTS: Record<string, Effect[]> = {
  "invocation-armor-of-shadows": [atWillSpell("mage-armor")],
  "invocation-ascendant-step": [atWillSpell("levitate")],
  "invocation-fiendish-vigor": [atWillSpell("false-life")],
  "invocation-mask-of-many-faces": [atWillSpell("disguise-self")],
  "invocation-master-of-myriad-forms": [atWillSpell("alter-self")],
  "invocation-misty-visions": [atWillSpell("silent-image")],
  "invocation-one-with-shadows": [atWillSpell("invisibility")],
  "invocation-otherworldly-leap": [atWillSpell("jump")],
  "invocation-visions-of-distant-realms": [atWillSpell("arcane-eye")],
  "invocation-whispers-of-the-grave": [atWillSpell("speak-with-dead")],
  // Breathing underwater and a Swim Speed equal to the Speed; Water Breathing once between long rests.
  "invocation-gift-of-the-depths": [
    { type: "movement", mode: "swim", feet: "walk" },
    { type: "grantSpell", spell: "srd52:spell/water-breathing", free: true },
  ],
  "invocation-witch-sight": [{ type: "sense", sense: "truesight", range: 30 }],
  "invocation-pact-of-the-chain": [atWillSpell("find-familiar")],
  // Three cantrips and two level 1 rituals, from any class's list.
  "invocation-pact-of-the-tome": [
    { type: "choice", id: "cantrips", choose: 3, grants: "spell", from: [], spellLevel: 0 },
    {
      type: "choice",
      id: "rituals",
      choose: 2,
      grants: "spell",
      from: [],
      spellLevel: 1,
      ritual: true,
    },
  ],
};
