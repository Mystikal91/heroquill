import type { Effect } from "../../data/schema";
import { classIdsByName } from "./emit";
import { type Context, type Source, ofType } from "./registry";
import { is2024 } from "./repeats";
import type { Rule } from "./ruleParsing";
import { clean, number, setters, slugify, supportsOf } from "./xml";

export const SCHOOLS = new Set([
  "abjuration",
  "conjuration",
  "divination",
  "enchantment",
  "evocation",
  "illusion",
  "necromancy",
  "transmutation",
]);

interface SpellFacts {
  id: string;
  level: number;
  school: string;
  ritual: boolean;
  classes: Set<string>;
}

const factsCache = new WeakMap<Context, SpellFacts[]>();

/** Every spell the app has and every spell this pack creates, with what a select can ask about. */
function allSpells(ctx: Context): SpellFacts[] {
  const cached = factsCache.get(ctx);
  if (cached) return cached;
  const found: SpellFacts[] = [];
  for (const entry of ctx.options.index.values()) {
    if (entry.kind !== "spell") continue;
    found.push({
      id: entry.id,
      level: Number(entry.data.level ?? 0),
      school: String(entry.data.school ?? ""),
      ritual: entry.data.ritual === true,
      classes: new Set((entry.data.classes as string[] | undefined) ?? []),
    });
  }
  for (const source of ofType(ctx, "Spell")) {
    if (!source.id || source.existing) continue;
    const set = setters(source.el);
    found.push({
      id: source.id,
      level: number(set.get("level")?.text ?? "") ?? 0,
      school: slugify(set.get("school")?.text ?? ""),
      ritual: set.get("isRitual")?.text === "true",
      classes: new Set(supportsOf(source.el).flatMap((name) => classIdsByName(ctx, name))),
    });
  }
  factsCache.set(ctx, found);
  return found;
}

/** Splits at commas that are not inside brackets. */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && text.startsWith(separator, i)) {
      parts.push(text.slice(from, i));
      from = i + separator.length;
      i += separator.length - 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim()).filter(Boolean);
}

const unwrap = (text: string) => {
  let t = text.trim();
  while (t.startsWith("(") && t.endsWith(")") && splitTop(t.slice(1, -1), "||").length >= 1) {
    const inner = t.slice(1, -1);
    // Only strip brackets that wrap the whole text.
    let depth = 0;
    let whole = true;
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === "(") depth++;
      else if (inner[i] === ")" && --depth < 0) whole = false;
    }
    if (!whole) break;
    t = inner.trim();
  }
  return t;
};

/**
 * The spells a select offers, from its `supports`: spell levels, classes, schools and "Ritual"
 * joined by commas (all must hold) with `||` between alternatives, or a plain list of spells.
 * Returns undefined for what cannot be worked out here (slot levels that depend on the class).
 */
export function spellChoices(
  ctx: Context,
  supports: string,
  className: string,
): string[] | undefined {
  // The list of a class that is not known is no list: without it every class's spells would pass.
  if (!className && supports.includes("$(spellcasting:list)")) return undefined;
  const text = supports.replace(/\$\(spellcasting:list\)/g, className).trim();
  if (!text || text.includes("$(")) return undefined;
  if (/^ID_[A-Z0-9_]+(\s*[|,]\s*ID_[A-Z0-9_]+)*$/.test(text)) {
    const ids = text
      .split(/\s*[|,]\s*/)
      .map((aid) => spellIdOf(ctx, aid))
      .filter((id): id is string => Boolean(id));
    return ids.length > 0 ? ids : undefined;
  }
  const tests: ((s: SpellFacts) => boolean)[] = [];
  for (const part of splitTop(text, ",")) {
    const alternatives: ((s: SpellFacts) => boolean)[] = [];
    for (const raw of splitTop(unwrap(part), "||")) {
      const token = unwrap(raw);
      const lower = token.toLowerCase();
      const classIds = classIdsByName(ctx, token);
      if (/^\d+$/.test(token)) alternatives.push((s) => s.level === Number(token));
      else if (lower === "ritual") alternatives.push((s) => s.ritual);
      else if (SCHOOLS.has(lower)) alternatives.push((s) => s.school === lower);
      else if (classIds.length > 0)
        alternatives.push((s) => classIds.some((id) => s.classes.has(id)));
      else return undefined;
    }
    if (alternatives.length === 0) return undefined;
    tests.push((s) => alternatives.some((test) => test(s)));
  }
  const found = allSpells(ctx)
    .filter((s) => tests.every((test) => test(s)))
    .map((s) => s.id);
  return found.length > 0 ? found : undefined;
}

const spellSlugs = new WeakMap<Context, Map<string, string>>();

/** The level of a spell that a rule grants, from its element or from the spell the app has. */
export function spellLevelOf(ctx: Context, aid: string, id: string): number | undefined {
  const el = ctx.byAid.get(aid)?.el;
  const written = el ? Number.parseInt(setters(el).get("level")?.text ?? "", 10) : Number.NaN;
  if (Number.isFinite(written)) return written;
  const known = ctx.options.index.get(id)?.data.level;
  return typeof known === "number" ? known : undefined;
}

/**
 * The school of a select that adds spells of a level the class has slots for to the spellbook, the Savants of the
 * 2024 wizard schools: `$(spellcasting:slots),Divination,Wizard`.
 */
export function bookSchoolOf(rule: Rule): string | undefined {
  if (rule.tag !== "select" || rule.type !== "Spell") return undefined;
  const m = rule.supports.match(/^\s*\$\(spellcasting:slots\)\s*,\s*([A-Za-z]+)\s*,\s*Wizard\s*$/);
  const school = m?.[1]?.toLowerCase();
  return school && SCHOOLS.has(school) ? school : undefined;
}

/** The level a select of spells asks for: `1,(Divination||Enchantment)` is of the 1st level. */
export function selectLevel(supports: string): number | undefined {
  const level = supports.match(/^\s*(\d+)\s*,/);
  return level?.[1] ? Number(level[1]) : undefined;
}

/** Feats and species traits that give a spell say it can be cast once between rests without a slot. */
const FREE_CAST_OWNERS = new Set(["Feat", "Feat Feature", "Racial Trait"]);

/**
 * Whether a spell that a feat or a species trait gives is cast once between rests without a slot:
 * a spell of the 1st level or higher, not one that is only prepared and not one that can only be
 * cast as a ritual. Aurora says it in words only, so this is a reading of what such grants are,
 * and the person can change the uses in the sheet.
 */
export function freeCast(source: Source, rule: Rule, level: number | undefined): boolean {
  return (
    FREE_CAST_OWNERS.has(source.type) &&
    !rule.attrs.hasAttribute("prepared") &&
    !/ritual/i.test(rule.supports) &&
    level !== undefined &&
    level >= 1
  );
}

/**
 * The id of the spell an Aurora id names: the one imported, or, when its files are not among the
 * ones being imported (the spells are in Core and the race in Supplements), the spell of the app
 * with that name (`ID_PHB_SPELL_DISGUISE_SELF` is `disguise-self`), the ones of the app first.
 */
export function spellIdOf(ctx: Context, aid: string): string | undefined {
  const known = ctx.byAid.get(aid)?.id;
  if (known) return known;
  const slug = aid
    .replace(/^ID_.*?_SPELL_/, "")
    .toLowerCase()
    .replace(/_/g, "-");
  if (slug === aid.toLowerCase() || !slug) return undefined;
  let bySlug = spellSlugs.get(ctx);
  if (!bySlug) {
    bySlug = new Map();
    for (const entry of ctx.options.index.values()) {
      if (entry.kind !== "spell") continue;
      const name = entry.id.split("/")[1] ?? "";
      if (!bySlug.has(name) || entry.id.startsWith("srd")) bySlug.set(name, entry.id);
    }
    spellSlugs.set(ctx, bySlug);
  }
  return bySlug.get(slug);
}

/**
 * The `<spellcasting extend="true">` of an element: a spell list that grows (a warlock patron's
 * expanded spells, Divine Soul's cleric list). `name` is the class whose list grows, `all` every
 * class the character casts with; an `<extend>` is a spell id or the name of a class. The spells of
 * the 2024 books are left out of an element of the 2014 ones (Aurora lists both ids of each spell
 * and the engine maps a 2014 spell for a 2024 class itself).
 */
export function spellListEffects(ctx: Context, source: Source): Effect[] {
  const found: Effect[] = [];
  for (const casting of source.el.querySelectorAll(":scope > spellcasting")) {
    if (casting.getAttribute("extend") !== "true") continue;
    const spells = new Set<string>();
    const fromClasses = new Set<string>();
    for (const extend of casting.querySelectorAll(":scope > extend")) {
      const text = clean(extend.textContent);
      if (text.startsWith("ID_")) {
        if (!is2024(source) && is2024(ctx.byAid.get(text) ?? { source: "", aid: text })) continue;
        const id = spellIdOf(ctx, text);
        if (id) spells.add(id);
      } else for (const id of classIdsByName(ctx, text)) fromClasses.add(id);
    }
    const name = casting.getAttribute("name");
    const classes =
      casting.getAttribute("all") === "true" || !name
        ? undefined
        : [...new Set(classIdsByName(ctx, name))].sort();
    if (classes?.length === 0 || (spells.size === 0 && fromClasses.size === 0)) continue;
    found.push({
      type: "spellList",
      spells: [...spells].sort(),
      ...(classes && { classes }),
      ...(fromClasses.size > 0 && { fromClasses: [...fromClasses].sort() }),
    });
  }
  return found;
}
