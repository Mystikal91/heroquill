import { dbDelete, dbGet, dbPut } from "./db";
import type { UserPackRecord } from "./packs";

/**
 * A pack as it stands in the Studio while it cannot be written (an effect left half done). The packs
 * of the device, which the rules read, keep the last version that could; the draft keeps the rest of
 * the work until the pack is whole again.
 */
interface Draft {
  record: UserPackRecord;
  /** The entries the stored pack had then: what it gains later was written from elsewhere. */
  known: string[];
}

const key = (id: string) => `studioDraft:${id}`;
const idsOf = (record: UserPackRecord) => record.pack.entries.map((e) => e.id as string);

export async function saveDraft(record: UserPackRecord, stored: UserPackRecord): Promise<void> {
  await dbPut("meta", { record, known: idsOf(stored) } satisfies Draft, key(record.id));
}

export async function deleteDraft(id: string): Promise<void> {
  await dbDelete("meta", key(id));
}

/** `mine` with the entries, and their texts, that `stored` gained since it had the entries in `known`. */
export function withAdditions(
  mine: UserPackRecord,
  stored: UserPackRecord,
  known: readonly string[],
): UserPackRecord {
  const seen = new Set([...known, ...idsOf(mine)]);
  const added = stored.pack.entries.filter((e) => !seen.has(e.id));
  if (added.length === 0) return mine;
  const theirs = (texts: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(texts).filter(([k]) => added.some((e) => k.startsWith(`${e.id}.`))),
    );
  const translations = { ...mine.translations };
  for (const [language, texts] of Object.entries(stored.translations ?? {}))
    translations[language] = { ...translations[language], ...theirs(texts) };
  const provenance = { ...mine.provenance };
  for (const e of added) {
    const origin = stored.provenance?.[e.id];
    if (origin) provenance[e.id] = origin;
  }
  return {
    ...mine,
    pack: { ...mine.pack, entries: [...mine.pack.entries, ...added] },
    strings: { ...mine.strings, ...theirs(stored.strings) },
    ...(Object.keys(translations).length > 0 && { translations }),
    ...(Object.keys(provenance).length > 0 && { provenance }),
  };
}

/** The draft of a pack, with what the stored pack gained since; nothing when there is none. */
export async function loadDraft(stored: UserPackRecord): Promise<UserPackRecord | undefined> {
  const draft = await dbGet<Draft>("meta", key(stored.id));
  if (!draft || draft.record.id !== stored.id) return undefined;
  return withAdditions(draft.record, stored, draft.known);
}
