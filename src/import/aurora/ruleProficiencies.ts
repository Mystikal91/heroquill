import { readItemData } from "../../data/items";
import { type Context, type Source, ofType } from "./registry";
import { is2024 } from "./repeats";
import { abilityFromWord, selectMatches } from "./ruleParsing";
import { slugify } from "./xml";

/** The proficiency (`category`, `target`) an Aurora proficiency id stands for, if the app knows it. */
export function proficiencyOf(
  ctx: Context,
  aid: string,
): { category: "skill" | "save" | "weapon" | "armor" | "tool"; target: string } | undefined {
  const has = (slug: string) => ctx.options.index.has(`srd51:proficiency/${slug}`);

  let m = aid.match(/^ID_PROFICIENCY_SKILL_(.+)$/);
  if (m?.[1]) {
    const skill = skillOf(m[1]);
    return skill ? { category: "skill", target: skill } : undefined;
  }

  m =
    aid.match(/^ID_PROFICIENCY_SAVINGTHROW_(.+)$/) ??
    aid.match(/^ID_PROFICIENCY_SAVING_THROW_(.+)$/);
  if (m?.[1]) {
    const ability = abilityFromWord(m[1]);
    return ability ? { category: "save", target: ability } : undefined;
  }

  m = aid.match(/^ID_PROFICIENCY_ARMOR_PROFICIENCY_(.+)$/);
  if (m?.[1]) {
    const x = slugify(m[1].replace(/_/g, " "));
    const target = [x, `${x}-armor`, x.replace(/-armor$/, ""), x.replace(/s$/, ""), `${x}s`].find(
      has,
    );
    return target ? { category: "armor", target } : undefined;
  }

  m = aid.match(/^ID_PROFICIENCY_WEAPON_PROFICIENCY_(.+)$/);
  if (m?.[1]) {
    const x = slugify(m[1].replace(/_/g, " "));
    // Aurora writes `CROSSBOW_HAND`, the app has `hand-crossbows`; and `crossbows-light`.
    const words = x.split("-");
    const target = [
      x,
      `${x}s`,
      `${x}-weapons`,
      x.replace(/-weapon$/, "s"),
      `${[...words].reverse().join("-")}s`,
      [`${words[0]}s`, ...words.slice(1)].join("-"),
    ].find(has);
    return target ? { category: "weapon", target } : undefined;
  }

  m =
    aid.match(/^ID_PROFICIENCY_TOOL_PROFICIENCY_(.+)$/) ??
    aid.match(/^ID_PROFICIENCY_(?:ARTISAN|GAMING|INSTRUMENT)[A-Z_]*?_(.+)$/);
  if (m?.[1]) {
    // `GAMING_SET_PROFICIENCY_DICE_SET` is a dice set; Aurora's `VEHICLES_LAND` are the app's land vehicles.
    const x = slugify(m[1].replace(/^SET_PROFICIENCY_/, "").replace(/_/g, " "));
    const turned = x.split("-").reverse().join("-");
    const target = [x, `${x}-tools`, `${x}s-tools`, `${x}-supplies`, turned].find(has) ?? x;
    return { category: "tool", target };
  }
  return undefined;
}

/** The skill an Aurora id names (`ANIMALHANDLING`, `SLEIGHT_OF_HAND`), as the app writes it. */
export function skillOf(word: string): string | undefined {
  const bare = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");
  return ALL_SKILLS.find((skill) => bare(skill) === bare(word));
}

/** The ids of every language the app or the pack offers, as proficiency slugs. */
export function allLanguages(ctx: Context): string[] {
  const slugs = new Set<string>();
  for (const id of ctx.options.index.keys()) {
    const m = id.match(/^srd\d+:language\/(.+)$/);
    if (m?.[1]) slugs.add(m[1]);
  }
  for (const source of ofType(ctx, "Language")) {
    if (source.id && !source.existing) slugs.add(slugify(source.name) || slugify(source.aid));
  }
  return [...slugs];
}

/** The tools a select can ask for by group, as the app names them. */
const TOOL_GROUPS: Record<string, string[]> = {
  "artisan tools": [
    "alchemists-supplies",
    "brewers-supplies",
    "calligraphers-supplies",
    "carpenters-tools",
    "cartographers-tools",
    "cobblers-tools",
    "cooks-utensils",
    "glassblowers-tools",
    "jewelers-tools",
    "leatherworkers-tools",
    "masons-tools",
    "painters-supplies",
    "potters-tools",
    "smiths-tools",
    "tinkers-tools",
    "weavers-tools",
    "woodcarvers-tools",
  ],
  "musical instrument": [
    "bagpipes",
    "drum",
    "dulcimer",
    "flute",
    "lute",
    "lyre",
    "horn",
    "pan-flute",
    "shawm",
    "viol",
  ],
  "gaming set": ["dice-set", "playing-card-set"],
};
TOOL_GROUPS.tool = [
  ...(TOOL_GROUPS["artisan tools"] ?? []),
  ...(TOOL_GROUPS["gaming set"] ?? []),
  ...(TOOL_GROUPS["musical instrument"] ?? []),
  "disguise-kit",
  "forgery-kit",
  "herbalism-kit",
  "navigators-tools",
  "poisoners-kit",
  "thieves-tools",
];

/**
 * The proficiencies a select offers by the tags they carry (`Simple||Tool`, `Weapon,Martial`):
 * the Proficiency elements whose tags match, as far as the app has what they name.
 */
export function taggedProficiencies(ctx: Context, supports: string): string[] {
  return [
    ...new Set(
      ofType(ctx, "Proficiency")
        .filter((s) => selectMatches(supports, s))
        .flatMap((s) => {
          const p = proficiencyOf(ctx, s.aid);
          return p ? [`${p.category}:${p.target}`] : [];
        }),
    ),
  ];
}

/**
 * The weapons a select asks for by Aurora's categories, without the two-handed ones: "(ID_INTERNAL_WEAPON_CATEGORY_
 * SIMPLE_MELEE||..._MARTIAL_MELEE),!ID_INTERNAL_WEAPON_PROPERTY_TWOHANDED" (the Bladesinger's one-handed melee weapon).
 * They are looked up among the weapons of the SRD, which are those of the Player's Handbook, because a book imported
 * on its own lacks Aurora's list. Undefined for a select that says anything else.
 */
export function weaponsByCategory(ctx: Context, supports: string): string[] | undefined {
  const rest = supports.replace(/\s/g, "");
  const oneHanded = /,!ID_INTERNAL_WEAPON_PROPERTY_TWOHANDED$/;
  const asked = rest.replace(oneHanded, "").replace(/^\((.*)\)$/, "$1");
  const categories = asked
    .split("||")
    .map((w) => w.match(/^ID_INTERNAL_WEAPON_CATEGORY_(SIMPLE|MARTIAL)_(MELEE|RANGED)$/));
  if (categories.some((m) => !m)) return undefined;
  const wanted = new Set(categories.map((m) => `${m?.[1]} ${m?.[2]}`.toLowerCase()));
  const found = new Set<string>();
  for (const [id, entry] of ctx.options.index) {
    const weapon = id.startsWith("srd51:item/") ? readItemData(entry)?.weapon : undefined;
    if (!weapon || !wanted.has(`${weapon.category} ${weapon.kind}`)) continue;
    if (oneHanded.test(rest) && weapon.properties.includes("srd51:property/two-handed")) continue;
    // Its own proficiency, not the one in all the weapons of the category.
    for (const key of weapon.proficiency)
      if (!/^weapon:(?:simple|martial)-weapons$/.test(key)) found.add(key);
  }
  return [...found];
}

/** "Artisan tools", "Skill||Tool"...: the options when every word names a group of skills or tools. */
export function groupedProficiencies(supports: string): string[] | undefined {
  const words = supports.split("||").map((w) => w.trim().toLowerCase());
  if (words.length === 0 || words.some((w) => w !== "skill" && !TOOL_GROUPS[w])) return undefined;
  return [
    ...new Set(
      words.flatMap((w) =>
        w === "skill"
          ? ALL_SKILLS.map((s) => `skill:${s}`)
          : (TOOL_GROUPS[w] ?? []).map((t) => `tool:${t}`),
      ),
    ),
  ];
}

/**
 * "Skill,Fighter", "Skill,PHB24 Fighter": a skill of the ones a class lets its 1st level choose (the 2024
 * Battle Master's Student of War). The list is the SRD class's of the edition of the book; undefined when the
 * other tag names no SRD class.
 */
export function classSkills(ctx: Context, source: Source, supports: string): string[] | undefined {
  const parts = supports.split(",").map((p) => p.trim());
  if (parts.length !== 2 || !parts.some((p) => p.toLowerCase() === "skill")) return undefined;
  const other = parts.find((p) => p.toLowerCase() !== "skill") ?? "";
  const newer = /^PHB24 /i.test(other) || is2024(source);
  const slug = slugify(other.replace(/^PHB24 /i, ""));
  const entry = ctx.options.index.get(`${newer ? "srd52" : "srd51"}:class/${slug}`);
  for (const effect of entry?.effects ?? []) {
    if (effect.type !== "choice" || effect.grants !== "proficiency") continue;
    const from = effect.from ?? [];
    if (from.length > 0 && from.every((f) => f.startsWith("skill:"))) return [...from];
  }
  return undefined;
}

export const ALL_SKILLS = [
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

export const EXPERTISE_ID = /^ID_INTERNAL_PROFICIENCY_SKILL_EXPERTISE_(.+)$/;

/**
 * The skills a select of expertise offers, as the expertise effect names them: every skill for "Skill Expertise",
 * the listed ones for a list of the internal expertise elements; undefined for a select of anything else.
 */
export function skillExpertise(supports: string): string[] | undefined {
  if (/^\s*skill expertise\s*$/i.test(supports)) return ALL_SKILLS;
  const listed = supports.split(/\s*[,|]+\s*/).filter((t) => t.startsWith("ID_"));
  if (listed.length === 0 || !listed.every((t) => EXPERTISE_ID.test(t))) return undefined;
  return listed.map((t) => {
    const word = t.match(EXPERTISE_ID)?.[1] ?? "";
    return skillOf(word) ?? slugify(word.replace(/_/g, " "));
  });
}
