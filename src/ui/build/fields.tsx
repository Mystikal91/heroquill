import { character, content } from "../../app/store";
import { currentEntry } from "../../app/studio";
import { userPacks } from "../../app/userPacks";
import {
  editionOf,
  inRuleset,
  isBackgroundOf2024,
  isSrdId,
  offeredIn,
  srdEditionOf,
  subclassOf,
  writtenForClass,
} from "../../engine/rulesets";
import { ui } from "../../i18n/ui";

/** Whether the character already has an entry as its species, subspecies, background, class, subclass or deity. */
function held(id: string): boolean {
  const ch = character.value;
  return (
    Object.values(ch.choices).includes(id) ||
    ch.story.deity === id ||
    ch.classes.some((cl) => cl.classId === id || cl.subclassId === id)
  );
}

/** Entries of one kind from the active ruleset, sorted by their display name. */
export function entriesOfKind(kind: string, parent?: string) {
  const c = content.value;
  if (!c) return [];
  return (
    [...c.index.values()]
      // The active ruleset's entries, plus packs the user added (any id that is not another SRD's).
      .filter((e) => e.kind === kind && inRuleset(e.id, character.value.ruleset))
      // Of a thing that a book has in both editions, the version of the character's (one it already has stays).
      .filter((e) => offeredIn(e, character.value.ruleset) || held(e.id))
      // A background of the 2024 books gives the ability increases and takes those of a 2014 species away:
      // it is not offered to a 2014 character (one it already has stays, so the choice is not lost).
      .filter(
        (e) =>
          character.value.ruleset !== "srd51" ||
          !isBackgroundOf2024(e) ||
          e.id === character.value.choices.background,
      )
      .filter(
        (e) =>
          parent === undefined ||
          e.parent === parent ||
          (kind === "subclass" && subclassOf(e, parent)),
      )
      // A subclass of a 2024 book that the 2024 SRD has too (Aurora's Evoker beside the SRD's) is the same one with
      // fewer rules in it: the SRD's is offered alone. One a character already took stays, so its choices are kept.
      .filter(
        (e) =>
          kind !== "subclass" ||
          parent === undefined ||
          writtenForClass(e, parent) ||
          c.index.get(srdTwinOf(e.id, parent))?.parent !== parent ||
          !fromBookOf2024(e.id) ||
          character.value.classes.some((cl) => cl.subclassId === e.id),
      )
      // A subclass written for the 2014 class and offered on the 2024 one says so; one from a 2024 book (Aurora
      // ties it to the 2014 class too, like every book) does not.
      .map((e) => ({
        id: e.id,
        label:
          kind === "subclass" &&
          parent !== undefined &&
          !writtenForClass(e, parent) &&
          !fromBookOf2024(e.id)
            ? `${c.name(e.id)} (2014)`
            : c.name(e.id),
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((option, _, all) =>
        // The same name twice (a subspecies of two books, imported apart) says where each is from.
        all.filter((other) => other.label === option.label).length > 1
          ? { ...option, label: `${option.label} (${bookOf(option.id)})` }
          : option,
      )
  );
}

/**
 * The subclass of the 2024 SRD that an imported one would repeat: the same slug (`imp1:subclass/evoker-2` and
 * `srd52:subclass/evoker`) on the SRD class it is offered to.
 */
function srdTwinOf(id: string, classId: string): string {
  const ruleset = srdEditionOf(classId) ?? "";
  const slug = (id.split("/")[1] ?? "").replace(/-\d+$/, "");
  return `${ruleset}:subclass/${slug}`;
}

/** Whether an imported entry comes from a book of the 2024 rules ("Player’s Handbook (2024)"), as its pack records. */
function fromBookOf2024(id: string): boolean {
  const record = userPacks.value.find((p) => p.id === id.split(":")[0]);
  return /\(202[45]\)/.test(record?.books?.[id] ?? "");
}

/** The book an imported entry comes from, or the pack that holds it ("SRD" for the app's own rules). */
function bookOf(id: string): string {
  if (isSrdId(id)) return "SRD";
  const record = userPacks.value.find((p) => p.id === id.split(":")[0]);
  return record?.books?.[id] ?? record?.name ?? id.split(":")[0] ?? id;
}

/** The year of the edition an entry is written for, when it says: "2014" or "2024". */
function yearOf(e: { id: string; data: Record<string, unknown> }): string | undefined {
  const ruleset = editionOf(e);
  return ruleset === "srd51" ? "2014" : ruleset === "srd52" ? "2024" : undefined;
}

/**
 * Entries of one kind of both editions, whatever the open character is: for the Studio, where a pack is
 * written for any table (only those of one edition when the entry being written says it is of that edition). Sorted by name; a name may come more than once (the Darkvision of each species),
 * and the Studio's picker groups them (see `sourceOf`).
 */
export function entriesOfKindAnyEdition(kind: string, bothEditions = false) {
  const c = content.value;
  if (!c) return [];
  // An entry written for one edition (its field Edition) points only at what that edition offers, unless the
  // list is one that names both (the classes of a spell: an imported book names the 2014 ones).
  const ruleset = bothEditions ? undefined : currentEntry()?.data.ruleset;
  return [...c.index.values()]
    .filter((e) => e.kind === kind)
    .filter((e) => typeof ruleset !== "string" || offeredIn(e, ruleset))
    .map((e) => ({ id: e.id, label: c.name(e.id) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Entries of one kind of both editions for a menu of the Studio: a name that comes more than once says where each
 * is from ("Elf (2024 · SRD)"), since a pack is written for any table and the open character has nothing to do with it.
 */
export function studioEntriesOfKind(kind: string, bothEditions = false) {
  const list = entriesOfKindAnyEdition(kind, bothEditions);
  const count = new Map<string, number>();
  for (const o of list) count.set(o.label, (count.get(o.label) ?? 0) + 1);
  return list.map((o) =>
    (count.get(o.label) ?? 0) > 1 ? { ...o, label: `${o.label} (${sourceOf(o.id)})` } : o,
  );
}

/** Each id once: a list made of slugs (a skill, a school) has the same one from both editions. */
export function uniqueIds<T extends { id: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((o) => !seen.has(o.id) && Boolean(seen.add(o.id)));
}

/** Where an entry is from, in a few words: its edition and its book ("2024 · SRD"). */
export function sourceOf(id: string): string {
  const entry = content.value?.index.get(id);
  const edition = entry ? yearOf(entry) : undefined;
  return edition ? `${edition} · ${bookOf(id)}` : bookOf(id);
}

interface SelectProps {
  label: string;
  value: string | undefined;
  options: { id: string; label: string }[];
  onChange: (value: string | undefined) => void;
}

export function Select({ label, value, options, onChange }: SelectProps) {
  return (
    <label class="field">
      <span>{label}</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange((e.currentTarget as HTMLSelectElement).value || undefined)}
      >
        <option value="">{ui("form.none")}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function parseWhole(value: string, fallback: number) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}
