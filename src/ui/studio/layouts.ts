import type { Entry } from "../../data/schema";
import type { EntryKind } from "../../homebrew/catalog";

/**
 * How the editor lays out a kind: which texts it has besides the name, which fields of its data a
 * beginner is shown, whether it carries effects, and what it owns. Everything else of the catalog
 * is in the advanced mode, so no field is out of reach.
 */
export interface Layout {
  /** Texts of the entry shown as boxes (`desc` and the like); `[name, area]` pairs. */
  texts: [string, boolean][];
  /** The keys of `data` shown in the guided mode. */
  guided: (entry: Entry) => string[];
  /** The effects builder is shown. */
  effects: boolean;
  /** What the entry owns and the editor lists inside it. */
  owns?: "trait" | "feature";
  /** The kind of entry the one being edited belongs to (`parent`), when it has one. */
  parent?: EntryKind;
  /** How it casts, chosen in a few steps from which the level tables follow. */
  casting?: "class" | "subclass";
  /** Tables of texts, one per line (the personality of a background), with how many the player picks. */
  tables?: [string, number][];
}

/**
 * Fields of the data that only record where an entry came from, and that nothing in the app reads: what Aurora
 * wrote as the requirement of a feat, with its own ids (`requirements`; the app checks `requires`), and the
 * feature a 2024 SRD feat names in its prerequisite (`featureNamed`), the abilities a 2024 background lists
 * (`abilityScores`: what raises them is the `abilityIncrease` effect). The Studio keeps them as they are and does
 * not offer them: changing one would change nothing.
 */
export const RECORD_ONLY: ReadonlySet<string> = new Set([
  "requirements",
  "featureNamed",
  "abilityScores",
]);

const desc: [string, boolean][] = [["desc", true]];

const none = () => [] as string[];

export const LAYOUTS: Record<EntryKind, Layout> = {
  species: { texts: desc, guided: () => ["speed", "size"], effects: true, owns: "trait" },
  subspecies: {
    texts: desc,
    guided: () => ["replacesSpecies"],
    effects: true,
    owns: "trait",
    parent: "species",
  },
  class: {
    texts: desc,
    guided: () => ["hitDie", "primaryAbility"],
    effects: true,
    owns: "feature",
    casting: "class",
  },
  subclass: {
    texts: desc,
    guided: () => ["spells"],
    effects: true,
    owns: "feature",
    parent: "class",
    casting: "subclass",
  },
  feature: { texts: desc, guided: () => ["activation"], effects: true },
  background: {
    texts: [
      ["desc", true],
      ["featureName", false],
      ["featureDesc", true],
    ],
    guided: none,
    effects: true,
    tables: [
      ["personalityTraits", 2],
      ["ideals", 1],
      ["bonds", 1],
      ["flaws", 1],
    ],
  },
  trait: { texts: desc, guided: () => ["activation"], effects: true },
  feat: { texts: desc, guided: () => ["category", "prerequisites"], effects: true },
  option: { texts: desc, guided: none, effects: true },
  deity: { texts: desc, guided: () => ["alignment", "domains"], effects: false },
  spell: { texts: desc, guided: none, effects: false },
  item: {
    texts: desc,
    effects: true,
    guided: (entry) => {
      const data = entry.data as {
        weapon?: unknown;
        armor?: unknown;
        rarity?: unknown;
        category?: unknown;
      };
      const magic = data.category === "magic-items" || data.rarity !== undefined;
      return [
        "cost",
        "weight",
        ...(data.weapon ? ["weapon"] : []),
        ...(data.armor ? ["armor"] : []),
        ...(magic ? ["rarity", "attunement", "slot"] : []),
        ...(data.weapon ? ["enhancement"] : []),
      ];
    },
  },
  property: { texts: desc, guided: () => ["mastery"], effects: false },
  language: {
    texts: [
      ["desc", true],
      ["speakers", false],
      ["script", false],
    ],
    guided: () => ["type"],
    effects: false,
  },
  monster: {
    texts: desc,
    guided: () => ["size", "type", "armorClass", "hitPoints", "speed", "abilities", "challenge"],
    effects: false,
  },
  ability: { texts: desc, guided: none, effects: false },
  skill: { texts: desc, guided: () => ["ability"], effects: false },
  proficiency: { texts: desc, guided: () => ["category", "target"], effects: false },
  school: { texts: desc, guided: none, effects: false },
  condition: { texts: desc, guided: none, effects: false },
  alignment: { texts: desc, guided: none, effects: false },
  reserve: { texts: desc, guided: () => ["recharge"], effects: false },
  damage: { texts: desc, guided: none, effects: false },
  component: { texts: desc, guided: () => ["code"], effects: false },
};
