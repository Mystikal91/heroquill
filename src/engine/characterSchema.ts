import * as v from "valibot";
import { AbilitySchema, EffectSchema } from "../data/schema";
import {
  CHARACTER_SCHEMA_VERSION,
  type Character,
  createCharacter,
  createPlayState,
  createStory,
} from "./character";
import { BOARD_SLOTS } from "./slots";

const ClassLevelSchema = v.object({
  classId: v.string(),
  level: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(20)),
  subclassId: v.optional(v.string()),
  hpRolls: v.optional(v.array(v.number())),
});

const CoinCount = v.pipe(v.number(), v.integer(), v.minValue(0));

const InventoryItemSchema = v.object({
  itemId: v.string(),
  quantity: v.pipe(v.number(), v.integer(), v.minValue(1)),
  equipped: v.boolean(),
  slot: v.optional(v.picklist(BOARD_SLOTS)),
  custom: v.optional(
    v.object({
      name: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
      weight: v.optional(v.pipe(v.number(), v.minValue(0))),
      note: v.optional(v.string()),
    }),
  ),
  magical: v.optional(v.boolean()),
  bonus: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(3))),
  enchantment: v.optional(v.string()),
});

const CharacterSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  schemaVersion: v.literal(CHARACTER_SCHEMA_VERSION),
  ruleset: v.picklist(["srd51", "srd52"]),
  rulesPending: v.optional(v.boolean()),
  name: v.string(),
  portrait: v.optional(v.pipe(v.string(), v.startsWith("data:image/"), v.maxLength(200000))),
  choices: v.object({
    species: v.optional(v.string()),
    subspecies: v.optional(v.string()),
    background: v.optional(v.string()),
  }),
  classes: v.array(ClassLevelSchema),
  inventory: v.array(InventoryItemSchema),
  coins: v.optional(
    v.object({
      cp: CoinCount,
      sp: CoinCount,
      ep: CoinCount,
      gp: CoinCount,
      pp: CoinCount,
    }),
  ),
  /** Creatures the character has: a familiar, a beast, a defender. */
  companions: v.optional(
    v.array(
      v.object({
        id: v.string(),
        monster: v.string(),
        name: v.optional(v.string()),
        hp: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
        maxHp: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
      }),
    ),
  ),
  /** The Beast forms a 2024 druid knows for Wild Shape (monster ids). */
  wildShapeForms: v.optional(v.array(v.string())),
  /** The optional rules switched on for this character (ids of `option` entries). */
  options: v.optional(v.array(v.string())),
  /** Features the person wrote for this character. */
  custom: v.optional(
    v.array(
      v.object({
        id: v.string(),
        name: v.string(),
        text: v.string(),
        uses: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99))),
        recharge: v.optional(v.picklist(["short", "long"])),
      }),
    ),
  ),
  /** What the person decided about features, traits and feats, by entry id. */
  featureSettings: v.optional(
    v.record(
      v.string(),
      v.object({
        uses: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(99))),
        recharge: v.optional(v.picklist(["short", "long"])),
        hidden: v.optional(v.boolean()),
      }),
    ),
  ),
  abilityBase: v.object({
    str: v.number(),
    dex: v.number(),
    con: v.number(),
    int: v.number(),
    wis: v.number(),
    cha: v.number(),
  }),
  abilityMethod: v.picklist(["manual", "standard", "pointbuy", "roll"]),
  abilityRolls: v.optional(v.array(v.number())),
  pointBuyRules: v.optional(
    v.object({
      budget: v.pipe(v.number(), v.integer(), v.minValue(0)),
      min: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(30)),
      max: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(30)),
      costs: v.record(v.string(), v.pipe(v.number(), v.integer())),
    }),
  ),
  selections: v.record(v.string(), v.array(v.string())),
  spells: v.record(
    v.string(),
    v.object({
      cantrips: v.array(v.string()),
      known: v.array(v.string()),
      prepared: v.array(v.string()),
    }),
  ),
  story: v.object({
    alignment: v.optional(v.string()),
    deity: v.optional(v.string()),
    personalityTraits: v.string(),
    ideals: v.string(),
    bonds: v.string(),
    flaws: v.string(),
    appearance: v.string(),
    backstory: v.string(),
    allies: v.string(),
    enemies: v.string(),
    notes: v.string(),
    age: v.string(),
    height: v.string(),
    weight: v.string(),
    eyes: v.string(),
    skin: v.string(),
    hair: v.string(),
  }),
  play: v.object({
    hp: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    tempHp: v.pipe(v.number(), v.integer(), v.minValue(0)),
    hitDiceUsed: v.record(v.string(), v.pipe(v.number(), v.integer(), v.minValue(0))),
    slotsUsed: v.pipe(v.array(v.pipe(v.number(), v.integer(), v.minValue(0))), v.length(9)),
    createdSlots: v.optional(
      v.pipe(v.array(v.pipe(v.number(), v.integer(), v.minValue(0))), v.length(9)),
    ),
    resourcesUsed: v.optional(v.record(v.string(), v.pipe(v.number(), v.integer(), v.minValue(0)))),
    concentration: v.optional(v.string()),
    raging: v.optional(v.boolean()),
    exhaustion: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(6))),
    wildShape: v.optional(
      v.object({
        monster: v.string(),
        hp: v.pipe(v.number(), v.integer(), v.minValue(0)),
        max: v.pipe(v.number(), v.integer(), v.minValue(0)),
        // The 2024 rules: the druid keeps their own hit points, so the shape has none (hp and max are 0).
        own: v.optional(v.boolean()),
      }),
    ),
    pactUsed: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    deathSaves: v.object({
      successes: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(3)),
      failures: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(3)),
    }),
    conditions: v.array(v.string()),
    rounds: v.optional(
      v.record(v.string(), v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(999))),
    ),
    inspiration: v.boolean(),
    bardicDie: v.optional(v.picklist([4, 6, 8, 10, 12])),
    shillelagh: v.optional(v.string()),
    sacredWeapon: v.optional(v.string()),
    magicWeapon: v.optional(
      v.object({
        itemId: v.string(),
        bonus: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(3)),
      }),
    ),
    activeSpells: v.optional(v.array(v.string())),
    customEffects: v.optional(
      v.array(
        v.object({
          id: v.string(),
          name: v.string(),
          effects: v.array(EffectSchema),
          note: v.optional(v.string()),
          off: v.optional(v.boolean()),
        }),
      ),
    ),
  }),
  asi: v.array(v.pipe(v.array(AbilitySchema), v.minLength(1), v.maxLength(2))),
  feats: v.array(v.string()),
  overrides: v.record(v.string(), v.union([v.number(), v.string(), v.boolean()])),
  /** Defenses the person wrote by hand in Free edit: they are added to what the rules give. */
  extraDefenses: v.optional(
    v.array(
      v.object({
        kind: v.picklist(["resistance", "immunity", "vulnerability", "reduction"]),
        damage: v.optional(v.string()),
        amount: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(999))),
        note: v.optional(v.string()),
      }),
    ),
  ),
});

/**
 * Upgrades a character saved by an older version, one version at a time.
 * `migrations[n]` turns a version-n document into version n + 1. Never edit an existing
 * migration: saved characters from every released version must keep opening.
 */
const migrations: Record<number, (doc: Record<string, unknown>) => Record<string, unknown>> = {
  // 1 -> 2: guided choices. Ability scores stay as entered (manual); no picks or ASIs yet.
  1: (doc) => ({ ...doc, abilityMethod: "manual", selections: {}, asi: [] }),
  // 2 -> 3: spell picks per class.
  2: (doc) => ({ ...doc, spells: {} }),
  // 3 -> 4: play state (hit points, spent resources, conditions).
  3: (doc) => ({ ...doc, play: createPlayState() }),
  // 4 -> 5: the character's story (personality, appearance, notes).
  4: (doc) => ({ ...doc, story: createStory() }),
  // 5 -> 6: feats, taken in place of ability score improvements.
  5: (doc) => ({ ...doc, feats: [] }),
  // 6 -> 7: ammunition counted in pieces, not in the bundles the book sells (one "Arrow (20)" becomes 20 arrows).
  6: (doc) => ({ ...doc, inventory: ammunitionInPieces(doc.inventory) }),
};

/**
 * The ammunition of the SRD that version 6 counted in bundles, with the pieces of one. Fixed: the pieces of a bundle
 * as the data had them when the migration was written (`gear.bundleSize`), so it never changes.
 */
const BUNDLED_IN_V6: Record<string, number> = {
  "srd51:item/arrow": 20,
  "srd51:item/blowgun-needle": 50,
  "srd51:item/crossbow-bolt": 20,
  "srd51:item/sling-bullet": 20,
  "srd52:item/arrows": 20,
  "srd52:item/bolts": 20,
  "srd52:item/bullets-firearm": 10,
  "srd52:item/bullets-sling": 20,
  "srd52:item/needles": 50,
};

function ammunitionInPieces(inventory: unknown): unknown {
  if (!Array.isArray(inventory)) return inventory;
  return inventory.map((raw) => {
    const item = raw as { itemId?: unknown; quantity?: unknown; custom?: unknown };
    const size = typeof item.itemId === "string" ? BUNDLED_IN_V6[item.itemId] : undefined;
    if (!size || item.custom || typeof item.quantity !== "number") return raw;
    // Up to 1.26 the inventory held pieces (the starting equipment put 20 arrows, "Use" took one off); from 1.27 it
    // held bundles, in practice one to three. A count of a whole bundle or more is taken as pieces (twenty bundles,
    // 400 arrows, is not believable); a smaller one as bundles. An old count of fewer pieces than a bundle (12 arrows
    // left of 20) cannot be told from bundles and is multiplied: the one case this guess gets wrong.
    if (item.quantity >= size) return raw;
    return { ...item, quantity: item.quantity * size };
  });
}

export class CharacterParseError extends Error {}

/** A saved character brought to the current version, not yet checked. */
function upgraded(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null) throw new CharacterParseError("Not an object");
  let doc = { ...(raw as Record<string, unknown>) };
  let version = doc.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    throw new CharacterParseError("Missing schemaVersion");
  if (version > CHARACTER_SCHEMA_VERSION)
    throw new CharacterParseError(`Saved by a newer version (${version})`);
  while (version < CHARACTER_SCHEMA_VERSION) {
    const migrate = migrations[version];
    if (!migrate) throw new CharacterParseError(`No migration from version ${version}`);
    doc = migrate(doc);
    version += 1;
    doc.schemaVersion = version;
  }
  return doc;
}

const invalid = (message?: string) =>
  new CharacterParseError(`Invalid character: ${message ?? "unknown problem"}`);

/** Validates untrusted data and migrates it to the current version: anything out of place is refused. */
export function parseCharacter(raw: unknown): Character {
  const result = v.safeParse(CharacterSchema, upgraded(raw));
  if (!result.success) throw invalid(result.issues[0].message);
  return result.output as Character;
}

/**
 * Reads a character the app saved (in storage, a file, a link). One value out of its limits must not cost the
 * whole character: it is put right, or left out when it cannot be, and the rest stays as it was. Only what is
 * not a character at all, or comes from a newer version of the app, is refused.
 */
export function readCharacter(raw: unknown): Character {
  const doc = structuredClone(upgraded(raw));
  let result = v.safeParse(CharacterSchema, doc);
  if (!result.success) {
    if (!looksLikeCharacter(doc)) throw invalid(result.issues[0].message);
    const blank = {
      ...createCharacter(doc.ruleset as Character["ruleset"]),
      ...(isObject(doc.coins) && { coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 } }),
    };
    // Each turn puts one thing right; the limit is only against a mend that would never end.
    for (let turn = 0; !result.success && turn < 1000; turn++) {
      if (!mend(doc, result.issues[0], blank)) break;
      result = v.safeParse(CharacterSchema, doc);
    }
  }
  if (!result.success) throw invalid(result.issues[0].message);
  return result.output as Character;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** Enough of a character to be worth putting right. */
const looksLikeCharacter = (doc: Record<string, unknown>) =>
  typeof doc.id === "string" &&
  doc.id !== "" &&
  (doc.ruleset === "srd51" || doc.ruleset === "srd52") &&
  typeof doc.name === "string" &&
  Array.isArray(doc.classes);

type Issue = v.BaseIssue<unknown>;

/** What stands in for a part that is missing, where leaving out what holds it would lose more. */
const STAND_IN: Record<string, unknown> = {
  quantity: 1,
  equipped: false,
  level: 1,
  cantrips: [],
  known: [],
  prepared: [],
};

/** The value the issue is about brought inside its limits, when it can be. */
function withinLimits(issue: Issue, key: string | number): unknown {
  const { input: value, type } = issue;
  const limit = Number(issue.requirement);
  if (typeof value === "number") {
    if (type === "integer") return Math.trunc(value);
    if (type === "min_value" || type === "max_value") return limit;
  }
  // A picture cut short is no picture.
  if (type === "max_length" && typeof value === "string" && key !== "portrait")
    return value.slice(0, limit);
  if (type === "max_length" && Array.isArray(value)) return value.slice(0, limit);
  if (type === "length" && Array.isArray(value))
    return Array.from({ length: limit }, (_, i) => value[i] ?? 0);
  return undefined;
}

/** Puts right what one issue is about, in place. False when there is nothing left to try. */
function mend(doc: Record<string, unknown>, issue: Issue, blank: Character): boolean {
  const keys = (issue.path ?? []).map((item) => item.key as string | number);
  const at = (root: unknown, path: (string | number)[]): unknown =>
    path.reduce<unknown>(
      (x, k) =>
        typeof x === "object" && x !== null ? (x as Record<string, unknown>)[k] : undefined,
      root,
    );
  const key = keys[keys.length - 1];
  if (key === undefined) return false;
  const holder = at(doc, keys.slice(0, -1));
  if (typeof holder !== "object" || holder === null) return false;
  const put = (value: unknown) => {
    (holder as Record<string, unknown>)[key] = value;
    return true;
  };

  // A number out of its limits, a name too long: the nearest that fits.
  const fitting = withinLimits(issue, key);
  if (fitting !== undefined && !Object.is(fitting, issue.input)) return put(fitting);
  // What every character has: as a new one has it.
  const standard = at(blank, keys) ?? (Array.isArray(holder) ? undefined : STAND_IN[key]);
  if (standard !== undefined && JSON.stringify(standard) !== JSON.stringify(at(doc, keys)))
    return put(structuredClone(standard));
  // Otherwise it goes; when it is needed, what holds it goes instead.
  for (let depth = keys.length; depth > 0; depth--) {
    const parent = at(doc, keys.slice(0, depth - 1));
    const name = keys[depth - 1] as string | number;
    if (Array.isArray(parent)) {
      // A list where an object should be has no such item: it goes itself.
      if (typeof name !== "number" || name >= parent.length) continue;
      parent.splice(name, 1);
      return true;
    }
    if (isObject(parent) && name in parent) {
      delete parent[name];
      return true;
    }
  }
  return false;
}
