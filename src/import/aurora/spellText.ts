import type { SpellRollData } from "../../engine/spellRolls";

/**
 * What a spell rolls, read from its English text: Aurora has no field for the dice of a spell. A
 * wrong die is worse than no die, so a part is given only when the text leaves no doubt about it:
 * one amount of damage (or two dealt together), one ability to save with, and a way of growing that
 * is understood. Everything else (damage of a later turn, of a creature that is summoned, for each
 * foot moved...) leaves the part out and the person reads the text, as before.
 */

type Damage = NonNullable<SpellRollData["damage"]>;
type Table = Record<string, string>;

const TYPES =
  "acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder";
const ABILITIES: Record<string, string> = {
  strength: "str",
  dexterity: "dex",
  constitution: "con",
  intelligence: "int",
  wisdom: "wis",
  charisma: "cha",
};
const ABILITY = Object.keys(ABILITIES).join("|");
const MODIFIER = "(?:your|the caster['’]s) spellcasting ability modifier";
const DICE = `(\\d+d\\d+)(?:\\s*(?:\\+|plus)\\s*(\\d+(?!d)\\b|${MODIFIER}))?`;

const SCALING = /^(?:at higher levels|using a higher-level spell slot|cantrip upgrade)\b[.:]?\s*/i;
/** A sentence that says how the spell grows, wherever it stands. */
const GROWS =
  /\bwhen you reach (?:certain levels|(?:levels? )?\d)|\bat (?:5th|11th|17th) level\b|\bspell slot of (?:level )?\d|\b(?:spell slot|slot) levels? above\b/i;
/** The text goes on with a creature or an object that has numbers of its own. */
const STAT_BLOCK =
  /\bstat(?:istics)? block\b|\b(?:Melee|Ranged)(?: Weapon| Spell)? Attack(?: Roll)?:|\bHit Points:? \d|\bgame statistics\b|\buses the statistics\b/i;

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/).filter(Boolean);
/** The dice of a text, but not those taken from a d20 ("subtract 1d4 from the next save"). */
const diceIn = (text: string) => text.match(/(?<!\bsubtracts? )\b\d*d\d+\b/gi) ?? [];

/** `1d8` and what is added to it, as the data of the SRD writes it (`1d8 + MOD`). */
const written = (dice: string, plus: string | undefined) =>
  plus ? `${dice} + ${/^\d+$/.test(plus) ? plus : "MOD"}` : dice;

/** `dice` with `count` steps of `by` added (`8d6` and three times `1d6` is `11d6`), if the die is the same. */
function grown(dice: string, by: string, count: number): string | undefined {
  const base = /^(\d+)d(\d+)(.*)$/.exec(dice);
  const step = /^(\d+)d(\d+)$/.exec(by);
  if (!base || !step || base[2] !== step[2]) return undefined;
  return `${Number(base[1]) + Number(step[1]) * count}d${base[2]}${base[3]}`;
}

/** A paragraph with a title of its own ("Fissures. ...") or one of a list: one of the things the spell can do. */
const LABELLED = /^(?:- |[A-Z][\w'’-]*(?: [\w'’-]+){0,3}\. ?[A-Z])/;
/** The words that tie an amount of damage to the roll the spell asks for. */
const ROLLED =
  /\b(?:saving throw|failed save|successful (?:one|save)|fails?|failure|hits?(?! points?)|attack)\b/i;

interface Found {
  dice: string;
  /** Absent when the person picks the type. */
  type?: string;
  sentence: string;
  /** The sentence before it in the same paragraph. */
  previous: string;
  start: number;
  end: number;
}

interface Text {
  base: string[];
  scaling: string[];
  /** The sentences of `base` that are one of the things the spell can do, not what it always does. */
  options: Set<string>;
  /** The sentence before each one of `base`, in its paragraph. */
  previous: Map<string, string>;
}

/** The sentences of a text, those that say how the spell grows apart. */
function split(paragraphs: string[]): Text {
  const base: string[] = [];
  const scaling: string[] = [];
  const options = new Set<string>();
  const previous = new Map<string, string>();
  for (const paragraph of paragraphs) {
    const text = paragraph.replace(/\s+/g, " ").trim();
    if (SCALING.test(text)) scaling.push(...sentencesOf(text.replace(SCALING, "")));
    else {
      let before = "";
      for (const s of sentencesOf(text)) {
        (GROWS.test(s) ? scaling : base).push(s);
        if (LABELLED.test(text)) options.add(s);
        previous.set(s, before);
        before = s;
      }
    }
  }
  return { base, scaling, options, previous };
}

const DAMAGE = [
  // "8d6 fire damage", "an extra 2d6 fire damage"
  new RegExp(`\\b${DICE} (?:points of )?(${TYPES}) damage\\b`, "gi"),
  // "necrotic damage equal to 2d8 + your spellcasting ability modifier"
  new RegExp(`\\b(${TYPES}) damage equal to ${DICE}`, "gi"),
  // "3d8 damage of the type you chose", "1d8 extra damage": the type is the person's to say
  new RegExp(`\\b${DICE} (?:extra )?damage\\b`, "gi"),
];

function damageIn(sentence: string, previous = ""): Found[] {
  const found: Found[] = [];
  DAMAGE.forEach((pattern, kind) => {
    for (const m of sentence.matchAll(pattern)) {
      const [dice, plus, type] = kind === 1 ? [m[2], m[3], m[1]] : [m[1], m[2], m[3]];
      if (!dice) continue;
      found.push({
        dice: written(dice, plus),
        ...(kind !== 2 && type && { type: type.toLowerCase() }),
        sentence,
        previous,
        start: m.index,
        end: m.index + m[0].length,
      });
    }
  });
  return found.sort((a, b) => a.start - b.start);
}

/** An amount that goes on after the dice that were read: "2d6 + your Wisdom modifier", "times the slot's level". */
const GOES_ON = /^\s*(?:(?:plus|\+)(?!\s*\d+d\d)|minus\b|times\b|multiplied\b|[-−×*])/i;

/** Damage that is not the one the spell deals to its targets, or that depends on what they do. */
function isSideDamage(f: Found, hasRoll: boolean): boolean {
  const before = f.sentence.slice(0, f.start);
  const after = f.sentence.slice(f.end);
  return (
    /\byou (?:also )?(?:take|suffer)\b[^,;]*$|\bcaster (?:takes|suffers)\b[^,;]*$/i.test(before) ||
    /\b(?:absorb|prevent|reduce|ignore|resist|negate)s?\b[^,;]*$/i.test(before) ||
    // "Cold or fire damage equal to 2d8": the type is a choice.
    new RegExp(`\\b(?:${TYPES}),? or $`, "i").test(before) ||
    GOES_ON.test(after) ||
    /\byourself\b.*\btaking $/i.test(before) ||
    /^[^,;]* to you\b/i.test(after) ||
    /^\s*(?:for (?:each|every)|per|each time|whenever|when it (?!hits|enters|starts|ends))\b/i.test(
      after,
    ) ||
    // With a roll in the text, the damage is the one that comes from it.
    (hasRoll && !ROLLED.test(f.sentence) && !ROLLED.test(f.previous))
  );
}

/** "If the target does this, it takes...": damage that may not be dealt at all. */
const isConditional = (f: Found) => /^if\b/i.test(f.sentence) && !ROLLED.test(f.sentence);

/** Two amounts dealt at once: "2d8 bludgeoning damage and 4d6 cold damage". */
const together = (a: Found, b: Found) =>
  a.sentence === b.sentence && /^,? (?:and|plus) $/.test(a.sentence.slice(a.end, b.start));

/** The steps of a cantrip at the 5th, 11th and 17th level, one table for each amount of damage. */
function cantripTables(found: Found[], scaling: string[]): Table[] | undefined {
  const text = scaling.join(" ");
  if (diceIn(text).length === 0)
    // It grows in another way (more beams) or not at all.
    return /\b(?:damage|die|dice)\b/i.test(text) ? undefined : found.map((f) => ({ "1": f.dice }));
  const steps = [5, 11, 17].map((level) => {
    const m = new RegExp(`\\b${level}(?:th level)? \\(([^)]*)\\)`).exec(text);
    return m?.[1]?.split(/\s+or\s+/);
  });
  const tables = found.map((f, i) => {
    const table: Table = { "1": f.dice };
    for (const [n, level] of [5, 11, 17].entries()) {
      const parts = steps[n];
      const dice = parts?.length === found.length ? parts[i]?.trim() : undefined;
      const expected = grown(f.dice, /^\d+d\d+/.exec(f.dice)?.[0] ?? "", n + 1);
      if (!dice || !expected || /^\d+d\d+/.exec(expected)?.[0] !== dice) return undefined;
      table[String(level)] = expected;
    }
    return table;
  });
  return tables.every((t) => t !== undefined) ? (tables as Table[]) : undefined;
}

/** The dice by slot level; undefined when the text grows them in a way that is not understood. */
function slotTables(
  level: number,
  dice: { dice: string; type?: string }[],
  scaling: string[],
  what: "damage" | "healing",
): Table[] | undefined {
  const tables: Table[] = dice.map((d) => ({ [String(level)]: d.dice }));
  const word = what === "damage" ? /\bdamage\b/i : /\bheal|\bhit points\b/i;
  const about = (sentence: string) => word.test(sentence) || /\b(?:die|dice)\b/i.test(sentence);
  for (const sentence of scaling) {
    if (diceIn(sentence).length === 0 && !about(sentence)) continue;
    const m =
      /\bincreases? (?:the (?:\w+ )?damage )?by (\d+d\d+)(?:,? and (?:(?!damage)[^.])*)?,? for (?:each|every)( two)? (?:spell )?(?:slots?|(?:slot )?levels?) above (?:the |level )?(\d)/i.exec(
        sentence,
      );
    const by = m?.[1];
    if (!m || !by || diceIn(sentence).length > 1 || Number(m[3]) !== level) return undefined;
    if (/\bmaximum\b|\bup to\b/i.test(sentence.slice(m.index + m[0].length))) return undefined;
    const subject = sentence.slice(0, sentence.indexOf(by));
    if (!word.test(subject)) return undefined;
    // The first roll grows and the same dice of the later turns do not: one button cannot say both.
    if (/\binitial\b/i.test(subject)) return undefined;
    const named = (subject.match(new RegExp(`\\b(?:${TYPES})\\b`, "gi")) ?? []).map((t) =>
      t.toLowerCase(),
    );
    // "The fire damage or the radiant damage (your choice)": the person decides which one grows.
    if (named.length > 1 && /\bor\b(?! higher)/i.test(subject)) return undefined;
    const grows = named.length > 0 ? dice.filter((d) => d.type && named.includes(d.type)) : dice;
    // With two amounts and no name, it is not said which of them grows.
    if (grows.length === 0 || (dice.length > 1 && named.length === 0)) return undefined;
    for (const [i, d] of dice.entries()) {
      if (!grows.includes(d)) continue;
      for (let slot = level + 1; slot <= 9; slot++) {
        const next = grown(d.dice, by, Math.floor((slot - level) / (m[2] ? 2 : 1)));
        const table = tables[i];
        if (!next || !table) return undefined;
        table[String(slot)] = next;
      }
    }
  }
  return tables;
}

function readDamage(level: number, text: Text, hasRoll: boolean): Damage | undefined {
  const { base, scaling, options, previous } = text;
  const all = base.flatMap((s) => damageIn(s, previous.get(s)));
  if (all.length === 0) return undefined;
  // Dice near the word "damage" that were not read: the text says more than was understood.
  for (const sentence of base) {
    if (!/\bdamage\b/i.test(sentence)) continue;
    const heal = healingIn(sentence).length;
    if (diceIn(sentence).length > damageIn(sentence).length + heal) return undefined;
  }
  if (all.some((f) => options.has(f.sentence) || isSideDamage(f, hasRoll))) return undefined;
  const distinct = all.filter(
    (f, i) => all.findIndex((g) => g.dice === f.dice && g.type === f.type) === i,
  );
  const [first, second] = distinct;
  if (!first || distinct.length > 2) return undefined;
  if (level === 0) {
    const tables = cantripTables(distinct, scaling);
    // Two amounts in a cantrip are two ways of the same damage only if both are in its steps.
    if (!tables || (second && Object.keys(tables[0] ?? {}).length === 1)) return undefined;
    if (!second && all.some(isConditional)) return undefined;
    return distinct.map((f, i) => ({
      ...(f.type && { damageType: { index: f.type } }),
      damageAtCharacterLevel: tables[i] as Table,
    }));
  }
  if (all.some(isConditional) || (second && !together(first, second))) return undefined;
  const tables = slotTables(level, distinct, scaling, "damage");
  return (
    tables &&
    distinct.map((f, i) => ({
      ...(f.type && { damageType: { index: f.type } }),
      damageAtSlotLevel: tables[i] as Table,
    }))
  );
}

const HEALING = [
  new RegExp(`\\bregains? (?:a number of )?hit points equal to ${DICE}`, "gi"),
  new RegExp(`\\bregains? ${DICE} hit points`, "gi"),
];

/** The dice of the healing; an empty text for an amount that was read only in part. */
const healingIn = (sentence: string): string[] =>
  HEALING.flatMap((p) =>
    [...sentence.matchAll(p)].map((m) =>
      GOES_ON.test(sentence.slice(m.index + m[0].length)) ? "" : written(m[1] ?? "", m[2]),
    ),
  );

function readHealing(level: number, base: string[], scaling: string[]): Table | undefined {
  const all = new Set(base.flatMap(healingIn));
  const [dice] = all;
  if (!dice || all.size > 1 || level === 0) return undefined;
  return slotTables(level, [{ dice }], scaling, "healing")?.[0];
}

function readAttack(base: string[]): string | undefined {
  const kinds = new Set(
    base.flatMap((s) =>
      [...s.matchAll(/\bmak(?:e|es|ing)\b[^.]{0,40}?\b(melee|ranged) spell attacks?\b/gi)]
        // "Whenever a creature makes a ranged spell attack against you": not one the spell makes.
        .filter((m) => !/\bwhen(?:ever)? [^,;]*$/i.test(s.slice(0, m.index)))
        .filter((m) => !/\b(?:melee|ranged) or (?:melee|ranged) spell/i.test(m[0]))
        .map((m) => m[1]?.toLowerCase()),
    ),
  );
  return kinds.size === 1 ? [...kinds][0] : undefined;
}

/** The ability of the saving throw the spell asks for, when it asks for one kind only. */
function readSave(base: string[]): string | undefined {
  const asked = new Set<string>();
  for (const sentence of base) {
    for (const m of sentence.matchAll(
      new RegExp(`\\b(${ABILITY})(?: or (${ABILITY}))? (?:saving throws?|save)\\b`, "gi"),
    )) {
      const abilities = [m[1], m[2]].flatMap((a) => (a ? [a.toLowerCase()] : []));
      const before = sentence.slice(0, m.index);
      const after = sentence.slice(m.index + m[0].length);
      // "Makes its saving throws with advantage", "a saving throw to maintain its concentration".
      if (/throws$/i.test(m[0]) && !/\bmust\b/i.test(before)) continue;
      if (/^ to (?:maintain|keep) (?:\w+ )?concentrat/i.test(after)) continue;
      // A bonus to the saving throws someone makes is not a saving throw the spell asks for.
      if (
        /\byou (?:can )?(?:make|attempt|succeed on)\b[^,;]*$|\bwhen(?:ever)? (?:(?!must\b)\S+ ){0,4}makes? (?:an? )?$|\ballows? (?:it|you|them) to make an? $/i.test(
          before,
        )
      )
        continue;
      if (/\b(?:makes?|succeeds? (?:on|in)|attempts?|fails?) (?:(?:an?|its|the) )?$/i.test(before))
        for (const a of abilities) asked.add(a);
    }
  }
  const [ability] = asked;
  if (!ability || asked.size > 1) return undefined;
  return ABILITIES[ability];
}

/** Whether a success halves the damage: said with the damage, or after it and before another save is asked for. */
function readHalf(base: string[]): boolean {
  const first = base.findIndex((s) => damageIn(s).length > 0);
  for (const [i, s] of base.entries()) {
    if (i < first) continue;
    if (i > first && /\b(?:must|makes?)\b.*\bsaving throw/i.test(s)) return false;
    if (
      /(?<!\byou (?:only )?take )\bhalf (?:damage|as much|(?:the|that|of the)(?: \w+)? damage)/i.test(
        s,
      )
    )
      return true;
  }
  return false;
}

/** The roll data of a spell of `level` from the paragraphs of its text, in the shape the SRD's has. */
export function readSpellRolls(level: number, paragraphs: string[]): SpellRollData {
  const text = split(paragraphs);
  const { base, scaling } = text;
  if ([...base, ...scaling].some((s) => STAT_BLOCK.test(s))) return {};
  const attackType = readAttack(base);
  const save = readSave(base);
  const hasRoll = attackType !== undefined || save !== undefined;
  const damage = readDamage(level, text, hasRoll);
  const healAtSlotLevel = readHealing(level, base, scaling);
  return {
    ...(attackType && { attackType }),
    ...(damage && { damage }),
    // What a success halves is the damage: without it there is nothing to say.
    ...(save && {
      dc: {
        dcType: { index: save },
        ...(damage && readHalf(base) && { dcSuccess: "half" }),
      },
    }),
    ...(healAtSlotLevel && { healAtSlotLevel }),
  };
}
