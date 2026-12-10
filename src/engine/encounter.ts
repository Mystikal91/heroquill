import * as v from "valibot";
import { ABILITIES, type Effect, EffectSchema, type Entry } from "../data/schema";
import { effectiveInitiativeBonus, effectiveMaxHp } from "./combatantNumbers";
import { type RandomInt, cryptoRandomInt, parseDice, rollD20, rollExpression } from "./dice";
import { uuid } from "./uuid";

/**
 * The Dungeon Master's side: a fight with its creatures, the initiative order, the turns, hit points
 * and conditions. Pure: nothing here reads the screen or the storage, so the rules are tested alone.
 */

export type CombatantKind = "monster" | "character" | "manual";

/** A spell or an effect in force on a creature: not one of the conditions of the rules. */
export interface TrackedEffect {
  id: string;
  name: string;
  note?: string;
  /** The spell it was picked from, if it was. */
  spell?: string;
  /** Rounds left; none means it has no limit. */
  rounds?: number;
  /** The creature is concentrating on it: it holds only one such effect at a time. */
  concentration?: boolean;
  /** What it changes, as the rules of the app say it (a bonus to armor class, a multiplier of the speed...). */
  effects?: Effect[];
  /** An effect of the lair or of what is around, and what it does when the lair acts. */
  environment?: EnvironmentRule;
  /** A player accepted it on their own sheet: the numbers the sheet sends already count it. */
  onSheet?: boolean;
}

export interface EnvironmentRule {
  damage?: { dice: string; type?: string };
  /** `half`: who saves takes half of the damage; otherwise nothing. */
  save?: { ability: (typeof ABILITIES)[number]; dc: number; half: boolean };
  /** What those who fail get, and for how many rounds. */
  condition?: { id: string; rounds?: number };
  /** The DM lets the players at the online table see its name and rounds. */
  shown?: boolean;
  /** The rounds it had at the start, to begin the fight again. */
  total?: number;
}

export const MAX_DICE_LENGTH = 20;
export const MAX_DC = 40;
export const MAX_EFFECTS = 20;
export const DEFAULT_LEGENDARY = 3;
export const MAX_LEGENDARY = 9;
export const MAX_EFFECT_RULES = 8;

export interface Combatant {
  id: string;
  kind: CombatantKind;
  name: string;
  /** What it was made from: the monster entry, or the saved character. */
  source?: string;
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  /** The walking speed in feet; undefined when it is not known. */
  speed?: number;
  /** What was rolled or typed for the order; undefined until then. */
  initiative?: number;
  /** Added to the d20 when the initiative is rolled (the Dexterity modifier of a monster). */
  initiativeBonus: number;
  /** Ids of the conditions in force. */
  conditions: string[];
  /** Rounds left of a condition that has a limit, by its id. */
  rounds: Record<string, number>;
  /** What else is in force on it: a spell, an effect written by hand, a concentration. */
  effects: TrackedEffect[];
  /** Uses spent of the abilities that have a limit, by their key in the entry (`actions.6`): per day and per rest count uses, a recharge is 1 while spent. */
  uses?: Record<string, number>;
  /** Legendary actions: how many it has and how many it has spent since its last turn. */
  legendary?: { max: number; used: number };
  /** Surprised: it takes no turn in the first round. */
  surprised?: boolean;
  /** The hit points, temporary ones included, that the sheet of its player said last (the online table). */
  sheetHp?: number;
  /** Delayed: it acts after those at the same initiative that have a lower rank (0 when absent). */
  rank?: number;
  /** The lair acting at its own place in the order (initiative 20): no hit points, no armor class. */
  lair?: boolean;
  /** Damage it resists, is immune to or is vulnerable to, when it has them of its own (a character's, from its sheet). */
  defenses?: Partial<Record<"resistance" | "immunity" | "vulnerability", string[]>>;
  notes: string;
}

export interface Encounter {
  id: string;
  name: string;
  /** The campaign this fight belongs to. */
  campaignId?: string;
  combatants: Combatant[];
  /** The round of a fight in progress; 0 before it starts. */
  round: number;
  /** The combatant whose turn it is. */
  turn?: string;
  notes: string;
  created: number;
  updated: number;
}

export const MAX_COMBATANTS = 60;
export const MAX_HP = 99999;
export const MAX_ROUNDS = 999;
export const MAX_SPEED = 999;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const whole = (n: unknown, fallback = 0) =>
  typeof n === "number" && Number.isFinite(n) ? Math.trunc(n) : fallback;

export function createEncounter(name: string, campaignId?: string, now = Date.now()): Encounter {
  return {
    id: uuid(),
    name,
    ...(campaignId && { campaignId }),
    combatants: [],
    round: 0,
    notes: "",
    created: now,
    updated: now,
  };
}

/** A fight is on while it has a round: the first turn starts round 1. */
export const isStarted = (encounter: Encounter): boolean => encounter.round > 0;

/** At 0 hit points: a monster is defeated, a character is down (and rolls death saves, by hand for now). */
export const isDown = (c: Combatant): boolean => c.hp <= 0;

/**
 * The turn order: the highest initiative first. A tie goes to the higher bonus, then to the one that
 * was added first (a stable sort). Those with no initiative yet follow, in the order they were added.
 */
export function initiativeOrder(combatants: readonly Combatant[]): Combatant[] {
  const rolled = combatants.filter((c) => c.initiative !== undefined);
  const waiting = combatants.filter((c) => c.initiative === undefined);
  const byOrder = [...rolled].sort(
    (a, b) =>
      (b.initiative ?? 0) - (a.initiative ?? 0) ||
      (a.rank ?? 0) - (b.rank ?? 0) ||
      effectiveInitiativeBonus(b) - effectiveInitiativeBonus(a),
  );
  return [...byOrder, ...waiting];
}

/** The combatant with the turn, if the fight is on. */
export const activeCombatant = (encounter: Encounter): Combatant | undefined =>
  encounter.combatants.find((c) => c.id === encounter.turn);

const touch = (encounter: Encounter, now = Date.now()): Encounter => ({
  ...encounter,
  updated: now,
});

/** Replaces one combatant. */
export function changeCombatant(
  encounter: Encounter,
  id: string,
  edit: (c: Combatant) => Combatant,
): Encounter {
  return touch({
    ...encounter,
    combatants: encounter.combatants.map((c) => (c.id === id ? edit(c) : c)),
  });
}

// ---- Making combatants ----

/** What a monster entry holds, as far as a fight needs it. */
interface MonsterNumbers {
  armorClass?: { value?: number }[];
  hitPoints?: number;
  hitPointsRoll?: string;
  abilities?: Record<string, number>;
  legendary?: unknown[];
  speed?: Record<string, number | true>;
}

export const abilityModifier = (score: number) => Math.floor((score - 10) / 2);

/** A creature of the rules at full health: the average hit points, or a roll of its hit dice. */
export function monsterCombatant(
  entry: Entry,
  name: string,
  options: { rollHp?: boolean } = {},
  random: RandomInt = cryptoRandomInt,
): Combatant {
  const data = entry.data as MonsterNumbers;
  const average = Math.max(1, whole(data.hitPoints, 1));
  const expression = data.hitPointsRoll ? parseDice(data.hitPointsRoll) : undefined;
  const maxHp =
    options.rollHp && expression ? Math.max(1, rollExpression(expression, random).total) : average;
  return {
    id: uuid(),
    kind: "monster",
    name,
    source: entry.id,
    hp: maxHp,
    maxHp,
    tempHp: 0,
    ac: whole(data.armorClass?.[0]?.value, 10),
    ...(typeof data.speed?.walk === "number" && { speed: data.speed.walk }),
    initiativeBonus: abilityModifier(whole(data.abilities?.dex, 10)),
    conditions: [],
    rounds: {},
    effects: [],
    ...(Array.isArray(data.legendary) &&
      data.legendary.length > 0 && { legendary: { max: DEFAULT_LEGENDARY, used: 0 } }),
    notes: "",
  };
}

/** A creature made up on the spot. */
export function manualCombatant(fields: {
  name: string;
  maxHp: number;
  ac: number;
  speed?: number;
  initiativeBonus?: number;
}): Combatant {
  const maxHp = clamp(whole(fields.maxHp, 1), 1, MAX_HP);
  return {
    id: uuid(),
    kind: "manual",
    name: fields.name,
    hp: maxHp,
    maxHp,
    tempHp: 0,
    ac: clamp(whole(fields.ac, 10), 0, 99),
    ...(fields.speed !== undefined && { speed: clamp(whole(fields.speed), 0, MAX_SPEED) }),
    initiativeBonus: clamp(whole(fields.initiativeBonus, 0), -20, 30),
    conditions: [],
    rounds: {},
    effects: [],
    notes: "",
  };
}

/** A player character, from the numbers its sheet gives now. */
export function characterCombatant(fields: {
  characterId: string;
  name: string;
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  speed?: number;
  initiativeBonus: number;
  defenses?: Combatant["defenses"];
}): Combatant {
  const maxHp = clamp(whole(fields.maxHp, 1), 1, MAX_HP);
  return {
    id: uuid(),
    kind: "character",
    name: fields.name,
    source: fields.characterId,
    hp: clamp(whole(fields.hp, maxHp), 0, maxHp),
    maxHp,
    tempHp: Math.max(0, whole(fields.tempHp)),
    ac: clamp(whole(fields.ac, 10), 0, 99),
    ...(fields.speed !== undefined && { speed: clamp(whole(fields.speed), 0, MAX_SPEED) }),
    initiativeBonus: clamp(whole(fields.initiativeBonus, 0), -20, 30),
    conditions: [],
    rounds: {},
    effects: [],
    ...(hasDefenses(fields.defenses) && { defenses: fields.defenses }),
    notes: "",
  };
}

const hasDefenses = (d: Combatant["defenses"]): d is NonNullable<Combatant["defenses"]> =>
  d !== undefined && Object.values(d).some((list) => (list?.length ?? 0) > 0);

/**
 * The names for `count` new creatures of a kind: a lone one keeps the plain name, several are
 * numbered ("Goblin 1", "Goblin 2"), and numbers continue after the ones already in the fight.
 */
export function newNames(base: string, existing: readonly string[], count: number): string[] {
  const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: (\\d+))?$`);
  const taken = existing.flatMap((name) => {
    const match = pattern.exec(name);
    return match ? [match[1] === undefined ? 0 : Number(match[1])] : [];
  });
  if (count === 1 && taken.length === 0) return [base];
  const start = Math.max(0, ...taken) + 1;
  return Array.from({ length: count }, (_, i) => `${base} ${start + i}`);
}

/** Adds combatants at the end of the list. A fight holds at most `MAX_COMBATANTS`. */
export function addCombatants(encounter: Encounter, added: readonly Combatant[]): Encounter {
  const room = Math.max(0, MAX_COMBATANTS - encounter.combatants.length);
  return touch({ ...encounter, combatants: [...encounter.combatants, ...added.slice(0, room)] });
}

/** Whose turn it is, and in which round, when the creature that had it is taken out. */
function turnWithout(encounter: Encounter, id: string): { id: string; round: number } | undefined {
  const order = initiativeOrder(encounter.combatants);
  const start = order.findIndex((c) => c.id === id);
  const later = [...order.slice(start + 1), ...order.slice(0, start)].map((c, n) => ({
    c,
    round: Math.min(MAX_ROUNDS, encounter.round + (start + 1 + n >= order.length ? 1 : 0)),
  }));
  // One surprised in this round acts in the next; with only creatures that are down, the first of them.
  const next = later.find((x) => canAct(x.c, x.round));
  const second = later.find((x) => canAct(x.c, encounter.round + 1));
  if (next) return { id: next.c.id, round: next.round };
  if (second) return { id: second.c.id, round: Math.min(MAX_ROUNDS, encounter.round + 1) };
  return later[0] && { id: later[0].c.id, round: later[0].round };
}

/** Takes a combatant out; if it had the turn, the turn passes to the next one (of the next round, after the last). */
export function removeCombatant(encounter: Encounter, id: string): Encounter {
  const after = encounter.turn === id ? turnWithout(encounter, id) : undefined;
  const combatants = encounter.combatants.filter((c) => c.id !== id);
  const stillOn = isStarted(encounter) && combatants.length > 0;
  return touch({
    ...encounter,
    combatants,
    ...(encounter.turn === id
      ? stillOn
        ? { turn: after?.id, ...(after && { round: after.round }) }
        : { turn: undefined, round: combatants.length > 0 ? encounter.round : 0 }
      : {}),
  });
}

// ---- Initiative ----

/** The d20 and the bonus, as a total. */
export function rollInitiative(
  c: Combatant,
  random: RandomInt = cryptoRandomInt,
): { total: number; die: number } {
  const roll = rollD20(effectiveInitiativeBonus(c), "normal", random);
  return { total: roll.total, die: roll.used };
}

/** A creature with its initiative set: a new value starts a new place in the order, so a delay is forgotten. */
const withInitiative = (c: Combatant, value: number): Combatant => {
  const { rank: _rank, ...rest } = c;
  return { ...rest, initiative: value };
};

export function setInitiative(
  encounter: Encounter,
  id: string,
  value: number | undefined,
): Encounter {
  return changeCombatant(encounter, id, (c) => {
    const { initiative: _old, rank: _rank, ...rest } = c;
    return value === undefined || !Number.isFinite(value)
      ? rest
      : { ...rest, initiative: clamp(Math.trunc(value), -99, 999) };
  });
}

/** One roll for a group: every creature of the same kind that has no initiative takes the same total. */
export function rollGroupInitiative(
  encounter: Encounter,
  id: string,
  random: RandomInt = cryptoRandomInt,
): Encounter {
  const group = groupOf(encounter, id);
  const lead = group.find((c) => c.id === id) ?? group[0];
  if (!lead) return encounter;
  const total = rollInitiative(lead, random).total;
  const ids = new Set(group.map((c) => c.id));
  return touch({
    ...encounter,
    combatants: encounter.combatants.map((c) => (ids.has(c.id) ? withInitiative(c, total) : c)),
  });
}

/**
 * Rolls the initiative of the creatures the DM rolls for. Characters keep what their players say
 * (typed in), unless `characters` is set. A combatant that already has a value keeps it unless `again` is set.
 */
export function rollAllInitiative(
  encounter: Encounter,
  options: { characters?: boolean; again?: boolean; grouped?: boolean } = {},
  random: RandomInt = cryptoRandomInt,
): Encounter {
  // With groups, the creatures of one kind take one roll between them (the first of them rolls it).
  const rolled = new Map<string, number>();
  return touch({
    ...encounter,
    combatants: encounter.combatants.map((c) => {
      if (c.lair || (c.kind === "character" && !options.characters)) return c;
      if (c.initiative !== undefined && !options.again) return c;
      const group = options.grouped && c.kind === "monster" ? c.source : undefined;
      const shared = group === undefined ? undefined : rolled.get(group);
      if (shared !== undefined) return withInitiative(c, shared);
      const total = rollInitiative(c, random).total;
      if (group !== undefined) rolled.set(group, total);
      return withInitiative(c, total);
    }),
  });
}

/** A group of identical creatures acts together in many tables: one roll for the whole group, same name before the number. */
export function groupOf(encounter: Encounter, id: string): Combatant[] {
  const one = encounter.combatants.find((c) => c.id === id);
  if (!one?.source || one.kind !== "monster") return one ? [one] : [];
  return encounter.combatants.filter((c) => c.kind === "monster" && c.source === one.source);
}

// ---- Turns ----

/** The one after `id` in the turn order that can act (not down), wrapping round; undefined if none. */
/** Whether a creature takes its turn in a round: not down (a character is still asked for its death saves) and not surprised in the first. */
export const canAct = (c: Combatant, round: number): boolean =>
  (c.kind === "character" || !isDown(c)) && !(c.surprised && round <= 1);

/**
 * The one after `id` in the turn order that can act, wrapping round, and whether it came after the end of
 * the round (so the next round has begun for it). `round` is the round `id` is in.
 */
function turnAfter(
  encounter: Encounter,
  id: string | undefined,
  round: number,
): { next: Combatant | undefined; wrapped: boolean } {
  const order = initiativeOrder(encounter.combatants);
  const start = order.findIndex((c) => c.id === id);
  for (let step = 1; step <= order.length; step++) {
    const at = start + step;
    const candidate = order[((at % order.length) + order.length) % order.length];
    const wrapped = start >= 0 && at >= order.length;
    if (candidate && canAct(candidate, wrapped ? round + 1 : round))
      return { next: candidate, wrapped };
  }
  return { next: undefined, wrapped: false };
}

/** The first one in the order that can act in the first round. */
function firstToAct(encounter: Encounter): Combatant | undefined {
  const order = initiativeOrder(encounter.combatants);
  return order.find((c) => canAct(c, 1)) ?? order[0];
}

/** What a creature gets back when its turn begins: its legendary actions. */
const beginTurn = (c: Combatant): Combatant =>
  c.legendary && c.legendary.used > 0 ? { ...c, legendary: { ...c.legendary, used: 0 } } : c;

/** Surprised or not: a surprised creature takes no turn in the first round. */
export const setSurprised = (c: Combatant, on: boolean): Combatant => {
  const { surprised: _old, ...rest } = c;
  return on ? { ...rest, surprised: true } : rest;
};

/** The lair as a combatant of its own: it acts at initiative 20, and has nothing else to track. */
export function lairCombatant(name: string): Combatant {
  return {
    ...manualCombatant({ name, maxHp: 1, ac: 0 }),
    kind: "manual",
    lair: true,
    initiative: 20,
  };
}

/** The ones after the active creature in the turn order: the places it can delay itself to. */
export function laterCombatants(encounter: Encounter): Combatant[] {
  const order = initiativeOrder(encounter.combatants);
  const at = order.findIndex((c) => c.id === encounter.turn);
  return at < 0 ? [] : order.slice(at + 1).filter((c) => c.initiative !== undefined);
}

/**
 * The active creature delays its turn: it will act right after `after`, and the turn passes to the
 * next creature. Nothing ends for it (no rounds count down): it has not taken its turn yet.
 */
export function delayTurn(encounter: Encounter, after: string): Encounter {
  const active = activeCombatant(encounter);
  const target = encounter.combatants.find((c) => c.id === after);
  if (!isStarted(encounter) || !active || !target || target.initiative === undefined)
    return encounter;
  if (!laterCombatants(encounter).some((c) => c.id === after)) return encounter;
  const { next } = turnAfter(encounter, active.id, encounter.round);
  const sameSpot = encounter.combatants.filter(
    (c) => c.initiative === target.initiative && c.id !== active.id,
  );
  const rank = Math.max(0, ...sameSpot.map((c) => c.rank ?? 0)) + 1;
  return touch({
    ...encounter,
    turn: next?.id ?? encounter.turn,
    combatants: encounter.combatants.map((c) =>
      c.id === active.id ? { ...c, initiative: target.initiative, rank } : c,
    ),
  });
}

/** Starts the fight: round 1, the turn to the top of the order. Nothing to do with nobody in it. */
export function startCombat(encounter: Encounter): Encounter {
  const first = firstToAct(encounter);
  if (!first) return encounter;
  return touch({
    ...encounter,
    round: 1,
    turn: first.id,
    combatants: encounter.combatants.map((c) => (c.id === first.id ? beginTurn(c) : c)),
  });
}

/**
 * The same fight again from the start: no round, no turn, nobody has an initiative, nothing is in force
 * (conditions, effects), and every creature is back to its full hit points. A character keeps the hit
 * points it has: they come from a sheet and go on from one fight to the next.
 */
export function resetFight(encounter: Encounter): Encounter {
  const { turn: _turn, ...rest } = encounter;
  return touch({
    ...rest,
    round: 0,
    combatants: encounter.combatants.map(freshCombatant),
  });
}

/** A combatant as it is before a fight: see `resetFight`. The effects of the lair stay, at their full length. */
export function freshCombatant(c: Combatant): Combatant {
  const { initiative: _initiative, rank: _rank, uses: _uses, legendary, ...kept } = c;
  return {
    ...kept,
    ...(legendary && { legendary: { ...legendary, used: 0 } }),
    ...(c.lair && { initiative: 20 }),
    ...(c.kind !== "character" && { hp: c.maxHp, tempHp: 0 }),
    conditions: [],
    rounds: {},
    effects: c.lair
      ? c.effects.flatMap((x) => {
          if (!x.environment) return [];
          const { total } = x.environment;
          return [total === undefined ? x : { ...x, rounds: total }];
        })
      : [],
  };
}

/** Back to before the fight: no round, no turn. Initiatives and hit points stay as they are. */
export function endCombat(encounter: Encounter): Encounter {
  const { turn: _turn, ...rest } = encounter;
  return touch({ ...rest, round: 0 });
}

/** What passed when a turn ended: conditions and effects whose rounds ran out. */
export interface TurnReport {
  encounter: Encounter;
  /** The combatant whose turn ended, the ids of the conditions and the names of the effects that ended with it. */
  ended: { combatant: string; conditions: string[]; effects: string[] };
}

/**
 * Ends the turn of the active combatant and passes it on. The rounds of its conditions count down
 * at the end of its own turn ("until the end of its next turn"); one that reaches 0 ends. The turn
 * after the last one of the order is the first of the next round. Creatures at 0 hit points are skipped
 * (characters are not: they still take a turn to make death saves).
 */
export function nextTurn(encounter: Encounter): TurnReport {
  const current = activeCombatant(encounter);
  if (!isStarted(encounter) || !current) {
    return { encounter, ended: { combatant: "", conditions: [], effects: [] } };
  }
  const ended: string[] = [];
  const endedEffects: string[] = [];
  const ticked = encounter.combatants.map((c) => {
    if (c.id !== current.id) return c;
    const rounds: Record<string, number> = {};
    for (const [condition, left] of Object.entries(c.rounds)) {
      if (!c.conditions.includes(condition)) continue;
      if (left - 1 >= 1) rounds[condition] = left - 1;
      else ended.push(condition);
    }
    const effects = c.effects.flatMap((effect) => {
      if (effect.rounds === undefined) return [effect];
      if (effect.rounds - 1 >= 1) return [{ ...effect, rounds: effect.rounds - 1 }];
      endedEffects.push(effect.name);
      return [];
    });
    return settle({
      ...c,
      conditions: c.conditions.filter((x) => !ended.includes(x)),
      rounds,
      effects,
    });
  });
  const base = { ...encounter, combatants: ticked };
  const { next, wrapped } = turnAfter(base, current.id, encounter.round);
  return {
    encounter: touch({
      ...base,
      combatants: ticked.map((c) => (c.id === next?.id ? beginTurn(c) : c)),
      turn: next?.id ?? encounter.turn,
      round: wrapped ? Math.min(MAX_ROUNDS, encounter.round + 1) : encounter.round,
    }),
    ended: { combatant: current.id, conditions: ended, effects: endedEffects },
  };
}

// ---- Hit points ----

/** Damage hits temporary hit points first, then the hit points, down to 0. */
export function hurt(c: Combatant, amount: number): Combatant {
  const damage = Math.max(0, Math.floor(amount));
  if (damage === 0) return c;
  const absorbed = Math.min(c.tempHp, damage);
  return { ...c, tempHp: c.tempHp - absorbed, hp: Math.max(0, c.hp - (damage - absorbed)) };
}

/** Healing raises hit points up to the maximum. */
export function heal(c: Combatant, amount: number): Combatant {
  const healed = Math.max(0, Math.floor(amount));
  if (healed === 0) return c;
  return { ...c, hp: Math.min(effectiveMaxHp(c), c.hp + healed) };
}

/** Temporary hit points do not stack: a new amount only replaces a smaller one. */
export function giveTempHp(c: Combatant, amount: number): Combatant {
  const gained = Math.max(0, Math.floor(amount));
  return gained > c.tempHp ? { ...c, tempHp: gained } : c;
}

export function setMaxHp(c: Combatant, maxHp: number): Combatant {
  const max = clamp(whole(maxHp, c.maxHp), 1, MAX_HP);
  return { ...c, maxHp: max, hp: Math.min(c.hp, max) };
}

export function setHp(c: Combatant, hp: number): Combatant {
  return { ...c, hp: clamp(whole(hp, c.hp), 0, effectiveMaxHp(c)) };
}

// ---- Conditions ----

export function toggleCondition(c: Combatant, id: string): Combatant {
  if (!c.conditions.includes(id)) return { ...c, conditions: [...c.conditions, id] };
  const { [id]: _gone, ...rounds } = c.rounds;
  return { ...c, conditions: c.conditions.filter((x) => x !== id), rounds };
}

/** Sets the rounds left of a condition in force; 0 or nothing takes the limit off. */
export function setConditionRounds(
  c: Combatant,
  id: string,
  rounds: number | undefined,
): Combatant {
  if (!c.conditions.includes(id)) return c;
  const n = clamp(whole(rounds), 0, MAX_ROUNDS);
  const { [id]: _old, ...rest } = c.rounds;
  return { ...c, rounds: n >= 1 ? { ...rest, [id]: n } : rest };
}

// ---- Effects ----

/** Hit points never stay above a maximum that an effect raised and that has ended. */
export function settle(c: Combatant): Combatant {
  const max = effectiveMaxHp(c);
  return c.hp > max ? { ...c, hp: max } : c;
}

/** How many conditions and effects are in force: the number the table shows. */
export const effectCount = (c: Combatant): number => c.conditions.length + c.effects.length;

/**
 * Puts an effect on a creature. A creature concentrates on one thing at a time: a new concentration
 * ends the old one. The rounds are kept between 1 and the most there is; none is no limit.
 */
export function addEffect(c: Combatant, effect: Omit<TrackedEffect, "id">): Combatant {
  if (c.effects.length >= MAX_EFFECTS) return c;
  const name = effect.name.trim().slice(0, 80);
  if (!name) return c;
  const rounds =
    effect.rounds !== undefined && effect.rounds >= 1
      ? Math.min(MAX_ROUNDS, Math.trunc(effect.rounds))
      : undefined;
  const note = effect.note?.trim().slice(0, 200);
  const rules = (effect.effects ?? []).slice(0, MAX_EFFECT_RULES);
  const added: TrackedEffect = {
    id: uuid(),
    name,
    ...(note && { note }),
    ...(effect.spell && { spell: effect.spell }),
    ...(rounds !== undefined && { rounds }),
    ...(effect.concentration && { concentration: true }),
    ...(rules.length > 0 && { effects: rules }),
    ...(effect.onSheet && { onSheet: true }),
    ...(effect.environment && {
      environment: { ...effect.environment, ...(rounds !== undefined && { total: rounds }) },
    }),
  };
  const kept = added.concentration ? c.effects.filter((x) => !x.concentration) : c.effects;
  return settle({ ...c, effects: [...kept, added] });
}

export const removeEffect = (c: Combatant, id: string): Combatant =>
  settle({ ...c, effects: c.effects.filter((x) => x.id !== id) });

/** Lets the players see an effect of the lair, or hides it again. */
export const setEffectShown = (c: Combatant, id: string, on: boolean): Combatant => ({
  ...c,
  effects: c.effects.map((x) => {
    if (x.id !== id || !x.environment) return x;
    const { shown: _old, ...rule } = x.environment;
    return { ...x, environment: on ? { ...rule, shown: true } : rule };
  }),
});

/** Sets the rounds left of an effect; 0 or nothing takes the limit off. */
export function setEffectRounds(c: Combatant, id: string, rounds: number | undefined): Combatant {
  const n = clamp(whole(rounds), 0, MAX_ROUNDS);
  return {
    ...c,
    effects: c.effects.map((x) => {
      if (x.id !== id) return x;
      const { rounds: _old, environment, ...rest } = x;
      const { total, ...rule } = environment ?? {};
      return {
        ...rest,
        ...(n >= 1 && { rounds: n }),
        // Fewer rounds left does not change how long it was; more, or no limit, does.
        ...(environment && {
          environment: { ...rule, ...(n >= 1 && { total: Math.max(n, total ?? 0) }) },
        }),
      };
    }),
  };
}

/** What is in force again after a combatant is reset for a new fight: nothing. */
export const withoutEffects = (c: Combatant): Combatant => ({
  ...c,
  conditions: [],
  rounds: {},
  effects: [],
});

// ---- Reading what was saved ----

const text = (value: unknown, fallback = "", max = 200): string =>
  typeof value === "string" ? value.slice(0, max) : fallback;

function readEnvironment(raw: unknown): EnvironmentRule | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const part = (x: unknown) =>
    x && typeof x === "object" ? (x as Record<string, unknown>) : undefined;
  const r = raw as Record<string, unknown>;
  const damage = part(r.damage);
  const dice = text(damage?.dice, "", MAX_DICE_LENGTH).trim();
  const type = text(damage?.type, "", 80);
  const save = part(r.save);
  const ability = ABILITIES.find((a) => a === save?.ability);
  const condition = part(r.condition);
  const conditionId = text(condition?.id);
  const conditionRounds = clamp(whole(condition?.rounds), 0, MAX_ROUNDS);
  const total = clamp(whole(r.total), 0, MAX_ROUNDS);
  return {
    ...(dice && parseDice(dice) && { damage: { dice, ...(type && { type }) } }),
    ...(ability && {
      save: { ability, dc: clamp(whole(save?.dc, 10), 1, MAX_DC), half: save?.half === true },
    }),
    ...(conditionId && {
      condition: { id: conditionId, ...(conditionRounds >= 1 && { rounds: conditionRounds }) },
    }),
    ...(r.shown === true && { shown: true }),
    ...(total >= 1 && { total }),
  };
}

/** An effect read from storage or a file, repaired where it can be; undefined when it is not one. */
export function readTrackedEffect(raw: unknown): TrackedEffect | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const x = raw as Record<string, unknown>;
  const name = text(x.name, "", 80).trim();
  if (!name) return undefined;
  const left = clamp(whole(x.rounds), 0, MAX_ROUNDS);
  const note = text(x.note, "", 200).trim();
  const spell = typeof x.spell === "string" ? x.spell : undefined;
  const environment = readEnvironment(x.environment);
  const rules = (Array.isArray(x.effects) ? x.effects : [])
    .slice(0, MAX_EFFECT_RULES)
    .flatMap((rule) => {
      const parsed = v.safeParse(EffectSchema, rule);
      return parsed.success ? [parsed.output] : [];
    });
  return {
    id: text(x.id) || uuid(),
    name,
    ...(note && { note }),
    ...(spell && { spell }),
    ...(left >= 1 && { rounds: left }),
    ...(x.concentration === true && { concentration: true }),
    ...(rules.length > 0 && { effects: rules }),
    ...(environment && { environment }),
    ...(x.onSheet === true && { onSheet: true }),
  };
}

function readCombatant(raw: unknown): Combatant | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const kind: CombatantKind = r.kind === "monster" || r.kind === "character" ? r.kind : "manual";
  const maxHp = clamp(whole(r.maxHp, 1), 1, MAX_HP);
  const conditions = Array.isArray(r.conditions)
    ? r.conditions.filter((x): x is string => typeof x === "string")
    : [];
  const rounds: Record<string, number> = {};
  if (r.rounds && typeof r.rounds === "object")
    for (const [id, n] of Object.entries(r.rounds)) {
      const left = clamp(whole(n), 0, MAX_ROUNDS);
      if (left >= 1 && conditions.includes(id)) rounds[id] = left;
    }
  const effects = (Array.isArray(r.effects) ? r.effects : [])
    .slice(0, MAX_EFFECTS)
    .flatMap((e): TrackedEffect[] => {
      const read = readTrackedEffect(e);
      return read ? [read] : [];
    });
  const defenses: NonNullable<Combatant["defenses"]> = {};
  if (r.defenses && typeof r.defenses === "object") {
    for (const kind of ["resistance", "immunity", "vulnerability"] as const) {
      const list = (r.defenses as Record<string, unknown>)[kind];
      if (Array.isArray(list)) {
        const kinds = list.filter((x): x is string => typeof x === "string").slice(0, 13);
        if (kinds.length > 0) defenses[kind] = kinds;
      }
    }
  }
  const uses: Record<string, number> = {};
  if (r.uses && typeof r.uses === "object")
    for (const [key, n] of Object.entries(r.uses)) {
      const count = clamp(whole(n), 0, 99);
      if (count >= 1 && key.length >= 1 && key.length <= 40) uses[key] = count;
    }
  const lg =
    r.legendary && typeof r.legendary === "object"
      ? (r.legendary as Record<string, unknown>)
      : undefined;
  const legendaryMax = lg ? clamp(whole(lg.max, DEFAULT_LEGENDARY), 1, MAX_LEGENDARY) : 0;
  const source = typeof r.source === "string" ? r.source : undefined;
  return {
    id: text(r.id) || uuid(),
    kind,
    name: text(r.name, "?"),
    ...(source && { source }),
    hp: clamp(whole(r.hp, maxHp), 0, maxHp),
    maxHp,
    tempHp: Math.max(0, whole(r.tempHp)),
    ac: clamp(whole(r.ac, 10), 0, 99),
    ...(typeof r.speed === "number" &&
      Number.isFinite(r.speed) && { speed: clamp(Math.trunc(r.speed), 0, MAX_SPEED) }),
    ...(typeof r.initiative === "number" &&
      Number.isFinite(r.initiative) && { initiative: Math.trunc(r.initiative) }),
    initiativeBonus: clamp(whole(r.initiativeBonus), -20, 30),
    conditions,
    rounds,
    effects,
    ...(hasDefenses(defenses) && { defenses }),
    ...(Object.keys(uses).length > 0 && { uses }),
    ...(lg && { legendary: { max: legendaryMax, used: clamp(whole(lg.used), 0, legendaryMax) } }),
    ...(r.surprised === true && { surprised: true }),
    ...(typeof r.rank === "number" &&
      Number.isFinite(r.rank) &&
      r.rank !== 0 && { rank: clamp(Math.trunc(r.rank), -99, 99) }),
    ...(r.lair === true && { lair: true }),
    ...(typeof r.sheetHp === "number" &&
      Number.isFinite(r.sheetHp) && { sheetHp: clamp(Math.trunc(r.sheetHp), 0, 2 * MAX_HP) }),
    notes: text(r.notes, "", 2000),
  };
}

/** An encounter read from storage or from a file; anything that is not one gives undefined. */
export function readEncounter(raw: unknown): Encounter | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id === "") return undefined;
  const combatants = (Array.isArray(r.combatants) ? r.combatants : [])
    .map(readCombatant)
    .filter((c): c is Combatant => c !== undefined)
    .slice(0, MAX_COMBATANTS);
  const round = clamp(whole(r.round), 0, MAX_ROUNDS);
  const turn =
    typeof r.turn === "string" && combatants.some((c) => c.id === r.turn) ? r.turn : undefined;
  const now = Date.now();
  return {
    id: r.id,
    name: text(r.name),
    ...(typeof r.campaignId === "string" && r.campaignId !== "" && { campaignId: r.campaignId }),
    combatants,
    round: turn ? round : 0,
    ...(turn && { turn }),
    notes: text(r.notes, "", 5000),
    created: whole(r.created, now),
    updated: whole(r.updated, now),
  };
}
