import type {
  Ability,
  Effect,
  ModifierCondition,
  ModifierTarget,
  MovementMode,
  Sense,
} from "../../data/schema";
import type { Source } from "./registry";
import { type MappedRules, type Rule, abilityFromWord, readRules } from "./ruleParsing";
import { ALL_SKILLS } from "./ruleProficiencies";
import { featureValueOf } from "./ruleUses";
import { slugify } from "./xml";

/**
 * The stats of a magic item that the sheet can apply: armor class, saving throws, initiative,
 * speed and an ability score that is raised to a value. Returns false for the rest.
 */
function itemStat(
  name: string,
  value: number,
  mapped: MappedRules,
  saves: Map<string, number>,
  needs?: ModifierCondition,
) {
  const key = name.toLowerCase();
  // These hold with an armor or a shield: another condition besides cannot be said.
  const fixed = { "ac:armored:enhancement": "wearingArmor", "ac:shield": "wearingShield" }[key];
  if (needs && fixed && fixed !== needs) return false;
  const modifier = (
    target: "ac" | "initiative" | "speed",
    when: ModifierCondition | undefined = needs,
  ) => mapped.effects.push({ type: "modifier", target, value, ...(when && { when }) });
  if (key === "ac:misc") modifier("ac");
  else if (key === "ac:armored:enhancement") modifier("ac", "wearingArmor");
  else if (key === "ac:shield") modifier("ac", "wearingShield");
  else if (key === "initiative") modifier("initiative");
  else if (key === "speed:misc") modifier("speed");
  else if (needs) return false;
  else {
    const save = key.match(/^([a-z]+):save:misc$/);
    const floor = key.match(/^([a-z]+):score:set$/);
    const saveAbility = save?.[1] ? abilityFromWord(save[1]) : undefined;
    const floorAbility = floor?.[1] ? abilityFromWord(floor[1]) : undefined;
    if (saveAbility) saves.set(saveAbility, value);
    else if (floorAbility)
      mapped.effects.push({ type: "abilityFloor", ability: floorAbility, value });
    else return false;
  }
  return true;
}

/**
 * Features that make a weapon use another ability. Aurora does not say it in a way a program can
 * read, so these few are listed by id; others are reported by users.
 */
export const WEAPON_ABILITIES: Record<string, Effect> = {
  ID_WOTC_XGTE_ARCHETYPE_FEATURE_HEXBLADE_HEX_WARRIOR: {
    type: "weaponAbility",
    ability: "cha",
    when: "oneHanded",
    proficient: true,
  },
  ID_WOTC_ERLW_ARCHETYPE_FEATURE_BATTLE_SMITH_BATTLE_READY: {
    type: "weaponAbility",
    ability: "int",
    when: "magic",
  },
};

/** The name of a way of working out armor class, which is written with `ac:` before it or without. */
const formulaName = (name: string): string => name.toLowerCase().replace(/^ac:/, "");

/**
 * Reads the stats of one element into `mapped`. Some of them only make sense together (the saves,
 * the skills), so `finish` is called when every rule has been read.
 */
export function statReader(source: Source, mapped: MappedRules, item: boolean | undefined) {
  const saves = new Map<string, number>();
  // Bonuses to skills, by skill: all of them at the same value make one bonus to every skill.
  const skillBonuses = new Map<string, number>();
  // The parts of a way of working out armor class that an element describes (a lizardfolk's scales:
  // a base of 13 plus Dexterity), put together when the element says to use it.
  const armorParts = new Map<string, { base?: number; add: Ability[] }>();

  /**
   * The names of the formulas that the element says to use (`ac:calculation` with the name as its
   * value): the rules of that name are the parts of the formula, whether they say `base` and
   * `ability` or not, and whether the name starts with `ac:` or not.
   */
  const formulas = new Set(
    readRules(source.el)
      .filter((r) => r.tag === "stat" && r.name.toLowerCase() === "ac:calculation")
      .map((r) => formulaName(r.value)),
  );

  /**
   * The names that a formula takes its parts from, each with the formula: the scales of Volo's lizardfolk are
   * `natural armor lizardfolk`, which is the sum of its own `...:base` and `...:dexterity`.
   */
  const partsOf = new Map<string, string>();
  {
    const stats = readRules(source.el)
      .filter((r) => r.tag === "stat")
      .map((r) => ({ name: formulaName(r.name), value: formulaName(r.value) }));
    const names = new Set(stats.map((s) => s.name));
    for (const s of stats)
      if (formulas.has(s.name) && s.value !== s.name && names.has(s.value))
        partsOf.set(s.value, s.name);
  }

  /** A rule of `ac:...` or of a formula: the base or the ability of it, or the order to use it. */
  const armorStat = (rule: Rule): boolean => {
    const name = rule.name.toLowerCase();
    const written = formulaName(name);
    // A formula that names one of its parts: the part is read by its own rule.
    if (formulas.has(written) && partsOf.get(formulaName(rule.value)) === written) return true;
    const label = partsOf.get(written) ?? written;
    if (!name.startsWith("ac:") && !formulas.has(label)) return false;
    const bonus = rule.attrs.getAttribute("bonus");
    const named = formulas.has(label);
    if (label === "calculation") {
      const part = armorParts.get(formulaName(rule.value));
      if (!part || part.base === undefined) return false;
      const equipped = rule.attrs.getAttribute("equipped") ?? "";
      // The sheet adds Dexterity by itself, so it is left out of the list; a formula without it
      // (a tortle's 17) says so.
      mapped.effects.push({
        type: "unarmoredDefense",
        base: part.base,
        add: part.add.filter((a) => a !== "dex"),
        shield: !/\[shield:none\]/.test(equipped),
        ...(!part.add.includes("dex") && { noDex: true }),
      });
      return true;
    }
    const part = armorParts.get(label) ?? { add: [] };
    armorParts.set(label, part);
    const base = Number(rule.value);
    if ((bonus === "base" || (named && bonus === null)) && Number.isFinite(base)) {
      part.base = base;
      return true;
    }
    const ability =
      bonus === "ability" || (named && bonus === null)
        ? abilityFromWord(rule.value.split(":")[0] ?? "")
        : undefined;
    if (ability && /:modifier$/i.test(rule.value)) {
      part.add.push(ability);
      return true;
    }
    return false;
  };

  /** What `equipped` asks for, if the sheet can check it: nothing, or no heavy armor. */
  const equippedWhen = (rule: Rule): { when?: ModifierCondition } | undefined => {
    const equipped = (rule.attrs.getAttribute("equipped") ?? "").replace(/\s/g, "");
    if (equipped === "") return {};
    const when: Record<string, ModifierCondition> = {
      "![armor:heavy]": "noHeavyArmor",
      "![armor:medium],![armor:heavy]": "lightOrNoArmor",
      "[armor:none]": "unarmored",
      "[armor:none],[shield:none]": "unarmoredNoShield",
      "[shield:none]": "noShield",
    };
    const found = when[equipped];
    return found ? { when: found } : undefined;
  };

  /** `persuasion:misc` with a number, and nothing that depends on how it is worn. */
  const skillStat = (rule: Rule): boolean => {
    const m = rule.name.toLowerCase().match(/^([a-z ]+):misc$/);
    const slug = m?.[1] ? slugify(m[1]) : "";
    const value = Number(rule.value);
    if (!ALL_SKILLS.includes(slug) || !Number.isFinite(value)) return false;
    if (rule.attrs.hasAttribute("equipped") || rule.attrs.hasAttribute("alt")) return false;
    skillBonuses.set(slug, (skillBonuses.get(slug) ?? 0) + value);
    return true;
  };

  const BONUS_TARGETS: Record<string, ModifierTarget> = {
    initiative: "initiative",
    "ac:misc": "ac",
    hp: "hp",
    "spellcasting:attack": "spellAttack",
    "spellcasting:dc": "spellDc",
  };

  /**
   * A bonus to initiative, armor class, hit points or the spell attack and save DC: a number, the
   * proficiency bonus or the modifier of an ability (`charisma:modifier`), and for hit points
   * `level` (one for each level). A variant of an item (`alt`) is left out: its siblings would add up.
   */
  const bonusStat = (rule: Rule): boolean => {
    const target = BONUS_TARGETS[rule.name.toLowerCase()];
    const needs = equippedWhen(rule);
    if (!target || !needs || rule.attrs.hasAttribute("alt")) return false;
    const value = rule.value.trim().toLowerCase();
    if (target === "hp" && /^level(:[a-z ]+)?$/.test(value)) {
      mapped.effects.push({ type: "modifier", target: "hpPerLevel", value: 1, ...needs });
      return true;
    }
    const number = Number(value);
    const ability = value.endsWith(":modifier")
      ? abilityFromWord(value.split(":")[0] ?? "")
      : undefined;
    const plus = value === "proficiency" ? "proficiency" : ability;
    if (!Number.isFinite(number) && !plus) return false;
    mapped.effects.push({
      type: "modifier",
      target,
      value: plus ? 0 : number,
      ...(plus && { plus }),
      ...needs,
    });
    return true;
  };

  /** A bonus to the speed (`innate speed:misc`) by a plain number, with what it needs. */
  const speedBonusOf = (rule: Rule) => {
    const value = Number(rule.value);
    const needs = equippedWhen(rule);
    if (!/^(?:innate )?speed:misc$/i.test(rule.name) || !Number.isFinite(value) || !needs)
      return undefined;
    return { value, ...needs };
  };

  /**
   * The walking speed itself. Of a race it is its speed. Of anything else, `base` is a speed that takes the place of
   * a lower one (the Mark of Passage's 35), and the rest is a bonus; what armor takes away the sheet works out.
   */
  const speedStat = (rule: Rule, value: number): boolean => {
    if (!Number.isFinite(value)) return false;
    const bonus = rule.attrs.getAttribute("bonus");
    if (source.type === "Race" && rule.name === "innate speed") {
      mapped.speed = value;
      return true;
    }
    const needs = equippedWhen(rule);
    if (!needs || bonus === "armor") return false;
    if (bonus === "base") {
      if (needs.when || value <= 0) return false;
      mapped.effects.push({ type: "baseSpeed", value });
    } else mapped.effects.push({ type: "modifier", target: "speed", value, ...needs });
    return true;
  };

  /**
   * A speed of climbing, swimming, flying or burrowing, or a sense with a range. The bonuses to
   * these speeds (`innate speed:climb:misc`) say what a bonus to the speed already does to all of
   * them, so they count as read when the same element gives that bonus to the speed.
   */
  const movementStat = (rule: Rule): boolean => {
    const name = rule.name.toLowerCase();
    const sense = name.match(/^(darkvision|blindsight|tremorsense|truesight):range$/);
    const mode = name.match(/^(?:innate )?speed:(climb|swim|fly|burrow)(:misc)?$/);
    const needs = equippedWhen(rule);
    if (!needs) return false;
    const number = Number(rule.value);
    const bonus = rule.attrs.getAttribute("bonus");
    if (sense?.[1]) {
      if (!Number.isFinite(number) || (bonus !== null && bonus !== "base" && bonus !== ""))
        return false;
      if (number > 0)
        mapped.effects.push({
          type: "sense",
          sense: sense[1] as Sense,
          range: number,
          ...needs,
        });
      return true;
    }
    if (!mode?.[1]) return false;
    if (mode[2]) {
      const siblings = readRules(source.el).map(speedBonusOf);
      const mine = speedBonusOf({ ...rule, name: "speed:misc" });
      return Boolean(mine && siblings.some((s) => s?.value === mine.value && s.when === mine.when));
    }
    if (bonus !== null && bonus !== "base" && bonus !== "") return false;
    const equalsWalk = /^(?:innate )?speed$/i.test(rule.value.trim());
    if (!equalsWalk && !Number.isFinite(number)) return false;
    if (equalsWalk || number > 0)
      mapped.effects.push({
        type: "movement",
        mode: mode[1] as MovementMode,
        feet: equalsWalk ? "walk" : number,
        ...needs,
      });
    return true;
  };

  const read = (rule: Rule): void => {
    const ability = abilityFromWord(rule.name);
    const value = Number.parseInt(rule.value, 10);
    const worn = equippedWhen(rule);
    if (item && worn && Number.isFinite(value))
      if (itemStat(rule.name, value, mapped, saves, worn.when)) return;
    if (ability && Number.isFinite(value) && !rule.attrs.hasAttribute("level")) {
      mapped.effects.push({ type: "abilityBonus", ability, value });
    } else if (/^(?:innate )?speed$/i.test(rule.name) && speedStat(rule, value)) {
      // The walking speed: the species', or a base or a bonus that something else gives.
    } else if (armorStat(rule)) {
      // Armor class from natural armor: told to the effect that works it out.
    } else if (/^attunement:max$/i.test(rule.name) && Number.isInteger(value) && value > 3) {
      mapped.effects.push({ type: "attunementMax", value });
    } else if (skillStat(rule)) {
      // A bonus to a skill: put together when the rules are all read.
    } else if (bonusStat(rule)) {
      // A bonus to a number of the sheet: pushed as a modifier.
    } else if (movementStat(rule)) {
      // Another speed or a sense: pushed as an effect.
    } else if (/^innate speed:misc$/i.test(rule.name) && speedBonusOf(rule)) {
      const bonus = speedBonusOf(rule);
      if (bonus)
        mapped.effects.push({
          type: "modifier",
          target: "speed",
          value: bonus.value,
          ...(bonus.when && { when: bonus.when }),
        });
    } else if (featureValueOf(rule) !== undefined) {
      const term = featureValueOf(rule);
      if (term !== undefined)
        mapped.effects.push({
          type: "featureValue",
          name: rule.name.toLowerCase(),
          term,
          ...(rule.level !== undefined && { minLevel: rule.level }),
          ...(rule.attrs.getAttribute("bonus") && {
            bonus: rule.attrs.getAttribute("bonus") as string,
          }),
        });
      // An Extra Attack is also a rule of the sheet: the Attack action makes that many attacks (the most counts).
      if (rule.name.toLowerCase() === "extra attack:count" && typeof term === "number" && term >= 2)
        mapped.effects.push({
          type: "extraAttack",
          attacks: term,
          ...(rule.level !== undefined && { minLevel: rule.level }),
        });
    } else {
      mapped.unsupported += 1;
    }
  };

  const finish = (): void => {
    // The same bonus to all six saving throws is one bonus to saving throws.
    const first = [...saves.values()][0];
    if (saves.size === 6 && [...saves.values()].every((v) => v === first) && first !== undefined)
      mapped.effects.push({ type: "modifier", target: "save", value: first });
    else mapped.unsupported += saves.size;
    const firstSkill = [...skillBonuses.values()][0];
    if (
      skillBonuses.size === ALL_SKILLS.length &&
      [...skillBonuses.values()].every((v) => v === firstSkill) &&
      firstSkill !== undefined
    )
      mapped.effects.push({ type: "modifier", target: "skill", value: firstSkill });
    else
      for (const [skill, value] of skillBonuses)
        mapped.effects.push({ type: "modifier", target: "skill", value, skill });
  };

  return { read, finish };
}
