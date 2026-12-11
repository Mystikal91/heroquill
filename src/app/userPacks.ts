import { signal } from "@preact/signals";
import { loadContent } from "../content/browser";
import { ui } from "../i18n/ui";
import { AURORA_IMPORT_VERSION, AuroraParseError, parseAurora } from "../import/aurora";
import { migrationMap } from "../import/aurora/migrate";
import { gatherAurora, inReadingOrder, isLegacyIndex, rawAddress } from "../import/aurora/remote";
import { deleteDraft } from "../storage/packDrafts";
import { notePackTime } from "../storage/packTimes";
import {
  PackParseError,
  type UserPackRecord,
  addressesOf,
  deleteUserPack,
  listUserPacks,
  packFileName,
  parsePackFile,
  saveUserPack,
  serializePack,
  withRestrictedOf,
} from "../storage/packs";
import { noteExport } from "./backup";
import { askConfirm } from "./confirm";
import { migrateSavedCharacters } from "./migrate";
import { content } from "./store";

/** The packs the user added, once read from storage. */
export const userPacks = signal<UserPackRecord[]>([]);

/** True once storage has been read (or turned out to be unavailable). */
export const userPacksReady = signal(false);

/** What went wrong with the last file the user tried to add, if anything. */
export const packError = signal<"invalid" | "exists" | "sameAddress" | "incomplete" | undefined>(
  undefined,
);

/** The pack that already came from the address the user typed, when that is the problem. */
export const sameAddressPack = signal<string | undefined>(undefined);

const normalAddress = (url: string) => rawAddress(url).replace(/\/+$/, "").toLowerCase();

/** The pack that was imported from this address, however it is written. */
export const packFromAddress = (url: string) =>
  userPacks.value.find((p) => addressesOf(p).some((a) => normalAddress(a) === normalAddress(url)));

export async function loadUserPacks(): Promise<void> {
  try {
    userPacks.value = await listUserPacks();
  } catch (error) {
    console.error("Reading content packs failed", error);
  } finally {
    userPacksReady.value = true;
  }
}

/** Adds a pack, replacing one with the same id. `at` is when it last changed: now, unless a file says. */
export async function addUserPack(
  record: UserPackRecord,
  at: number | undefined = Date.now(),
): Promise<void> {
  await saveUserPack(record);
  if (record.origin === "homebrew") await notePackTime(record.id, at);
  userPacks.value = [...userPacks.value.filter((p) => p.id !== record.id), record];
}

/** The pack just put back whole from outside, for the Studio to take as it is. */
export const replacedPack = signal<string | undefined>(undefined);

/** Adds a pack that takes the place of what is here, unfinished work in the Studio included. */
export async function replaceUserPack(
  record: UserPackRecord,
  when: { at: number | undefined } = { at: Date.now() },
): Promise<void> {
  await deleteDraft(record.id);
  replacedPack.value = record.id;
  await addUserPack(record, when.at);
  // With no date in the file, nobody can tell: it has none here either.
  if (when.at === undefined) await notePackTime(record.id, undefined);
  replacedPack.value = undefined;
}

export async function removeUserPack(id: string): Promise<void> {
  await deleteUserPack(id);
  userPacks.value = userPacks.value.filter((p) => p.id !== id);
}

/** Adds the pack in a file the user chose (a pack made by this app's export), asking before it replaces one here. */
export async function importPackFile(file: File): Promise<void> {
  packError.value = undefined;
  try {
    const record = parsePackFile(await file.text());
    const here = userPacks.value.find((p) => p.id === record.id);
    if (here?.origin === "personal") {
      packError.value = "exists";
      return;
    }
    if (
      here &&
      !(await askConfirm({
        title: ui("packs.replaceAsk", { name: here.name }),
        confirm: ui("packs.replaceGo"),
        cancel: ui("confirm.cancel"),
      }))
    )
      return;
    await replaceUserPack(here ? withRestrictedOf(record, here) : record);
  } catch (error) {
    if (!(error instanceof PackParseError)) console.error("Adding a pack failed", error);
    packError.value = "invalid";
  }
}

/** Downloads a homebrew pack as a file. */
export function exportPack(record: UserPackRecord): void {
  const url = URL.createObjectURL(new Blob([serializePack(record)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = packFileName(record);
  link.click();
  URL.revokeObjectURL(url);
  noteExport(record.id);
}

/** What the last import of Aurora files did, shown on the packs page. */
export const importReport = signal<
  | {
      added: number;
      duplicates: number;
      merged: number;
      editions: number;
      skipped: Record<string, number>;
      unsupported: number;
      name: string;
      /** Addresses or files that could not be read. */
      failed: number;
      /** True when the search for files stopped at its limits. */
      truncated: boolean;
    }
  | undefined
>(undefined);

/** Files fetched so far while following an address or an index file. */
/** Keep the 2024 versions of what already has a 2014 one when importing from Aurora files. */
export const keepEditions = signal(false);

export const importProgress = signal<{ done: number; total: number } | undefined>(undefined);

/** A personal pack made by an older version of the importer than this one. */
export const isStale = (record: UserPackRecord) =>
  record.origin === "personal" && (record.importVersion ?? 0) < AURORA_IMPORT_VERSION;

/**
 * Adds a personal pack from Aurora XML files the user chose. The files are read here and kept
 * only on this device; entries the app already has are left out. With `replaceId` the pack of
 * that id is made again from the files, keeping its id so the characters that use it still work.
 */
export async function importAuroraFiles(files: File[], replaceId?: string): Promise<void> {
  const texts = await Promise.all(files.map((f) => f.text()));
  await importAuroraSources(
    texts.map((text) => ({ text })),
    replaceId,
    {
      files: files.map((f) => f.name),
    },
  );
}

/** Adds a personal pack from an address typed by the user: an index file or a content file. */
export async function importAuroraUrl(
  url: string,
  replaceId?: string,
  /** The id to give the new pack, when it is a copy of one made on another device. */
  wantedId?: string,
): Promise<void> {
  // The same address twice would only make a second copy of the pack.
  const known = replaceId ? undefined : packFromAddress(url);
  if (known) {
    importReport.value = undefined;
    sameAddressPack.value = known.name;
    packError.value = "sameAddress";
    return;
  }
  // An index of Aurora Legacy joins the pack that already holds the others (see `joinLegacyPacks`).
  if (!replaceId && isLegacyIndex(url)) {
    await joinLegacyPacks(url, wantedId);
    return;
  }
  await importAuroraSources([{ url }], replaceId, { url }, wantedId);
}

/** The packs that came from indexes of Aurora Legacy only. */
const legacyPacks = () =>
  userPacks.value.filter(
    (p) =>
      p.origin === "personal" &&
      addressesOf(p).length > 0 &&
      addressesOf(p).every((a) => isLegacyIndex(a)),
  );

/**
 * Reads the indexes of Aurora Legacy together, as one pack: the ones the packs made so far came
 * from, and `extra` when there is one. They are read again as a whole because reading them apart
 * does not give the same result (a rule that names an element of another index cannot find it).
 * The first pack keeps its id and takes the rest in: their entries move to it, so the characters
 * that use them follow, and they are removed.
 */
async function joinLegacyPacks(extra?: string, wantedId?: string): Promise<void> {
  const parts = legacyPacks();
  const addresses = inReadingOrder([
    ...new Set([...parts.flatMap(addressesOf), ...(extra ? [extra] : [])]),
  ]);
  const [first] = addresses;
  if (!first) return;
  await importAuroraSources(
    addresses.map((address) => ({ url: address })),
    parts[0]?.id,
    { url: first, urls: addresses },
    wantedId,
    parts.slice(1),
  );
}

/** Imports exactly these addresses as one pack, as another device or an earlier import had it. */
export async function importAuroraAddresses(
  addresses: string[],
  replaceId?: string,
  wantedId?: string,
): Promise<void> {
  const ordered = inReadingOrder(addresses);
  const [first] = ordered;
  if (!first) return;
  await importAuroraSources(
    ordered.map((url) => ({ url })),
    replaceId,
    ordered.length > 1 ? { url: first, urls: ordered } : { url: first },
    wantedId,
  );
}

/** Makes a pack again from the address it came from, with one click. */
export async function reimportPack(record: UserPackRecord): Promise<void> {
  const addresses = addressesOf(record);
  if (addresses.length === 0) return;
  // A pack of Aurora Legacy is made again together with the others there are, in one pack.
  if (legacyPacks().some((p) => p.id === record.id)) await joinLegacyPacks();
  else await importAuroraAddresses(addresses, record.id);
}

/** Makes again every outdated pack that remembers its address, one after the other. */
export async function reimportStalePacks(): Promise<void> {
  let incomplete = false;
  for (const record of userPacks.value.filter((r) => isStale(r) && r.source?.url)) {
    // One that was folded into another by an earlier turn of this loop is gone.
    if (userPacks.value.some((p) => p.id === record.id)) await reimportPack(record);
    if (packError.value === "incomplete") incomplete = true;
  }
  // The next pack of the loop clears what the one before said.
  if (incomplete) packError.value ??= "incomplete";
}

/**
 * Whether making a pack again now would take entries away from it only because some files did not arrive. What an
 * entry is called depends on what else is read, so characters would follow the wrong ones, and not come back.
 */
function wouldLose(
  before: UserPackRecord[],
  after: Pick<ReturnType<typeof parseAurora>, "aids" | "existing">,
): boolean {
  return before.some((record) =>
    record.aids
      ? Object.keys(record.aids).some((aid) => !after.aids[aid] && !after.existing[aid])
      : // A pack made before the ids were kept cannot tell.
        record.pack.entries.length > 0,
  );
}

/**
 * Reads what the user gave, following index files to the content files they list. Fetching
 * starts only from a file or an address the user chose.
 */
async function importAuroraSources(
  start: { text?: string; url?: string }[],
  replaceId?: string,
  source?: UserPackRecord["source"],
  wantedId?: string,
  /** Packs that this one takes the place of: their entries move to it and they are removed. */
  absorbed: UserPackRecord[] = [],
): Promise<void> {
  const loaded = content.value;
  packError.value = undefined;
  importReport.value = undefined;
  if (!loaded || start.length === 0) return;
  try {
    importProgress.value = { done: 0, total: start.length };
    const gathered = await gatherAurora(start, {
      onProgress: (done, total) => {
        importProgress.value = { done, total };
      },
    });
    // Reading a large collection takes a few seconds: let the page show it is working first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Importing again keeps the id: the entries are named after it, and characters use them.
    const old = replaceId ? userPacks.value.find((p) => p.id === replaceId) : undefined;
    const taken = wantedId ? userPacks.value.some((p) => p.id === wantedId) : true;
    const id = old?.id ?? (wantedId && !taken ? wantedId : `imp${Date.now().toString(36)}`);
    const keep = old?.keepEditions ?? keepEditions.value;
    // Aurora content is in English, so duplicates are looked for by English names whatever the
    // language of the app is.
    const english = await loadContent(
      ["en"],
      userPacks.value.filter((p) => p.id !== id && !absorbed.some((a) => a.id === p.id)),
      { monsters: true },
    );
    // Aurora's books are 2014 rules: the importer sees the 2014 SRD and the person's other packs, never the 2024 SRD.
    // Its choices list the spells and feats they can pick from the index, and a 2014 character must not be offered
    // (or tied to) an entry of the other edition.
    const index = new Map([...english.index].filter(([entryId]) => !entryId.startsWith("srd52:")));
    const result = parseAurora(gathered.texts, {
      packId: id,
      index,
      nameOf: (entryId) => english.name(entryId),
      // The creatures of the 2024 and 2025 books are the 2024 SRD's, which the index above leaves out.
      monsters2024: [...english.index]
        .filter(([entryId, entry]) => entryId.startsWith("srd52:") && entry.kind === "monster")
        .map(([entryId]) => entryId),
    });
    const before = [...(old ? [old] : []), ...absorbed];
    // The entries of a pack that comes from another device are already in its characters.
    const awaited = wantedId !== undefined && !taken && gathered.missing.length > 0;
    if (
      (awaited ||
        ((gathered.missing.length > 0 || gathered.truncated) && wouldLose(before, result))) &&
      // The person can go on: an address may be gone for good.
      !(await askConfirm({
        title: ui("packs.incompleteAsk"),
        confirm: ui("packs.incompleteGo"),
        cancel: ui("confirm.cancel"),
      }))
    ) {
      packError.value = "incomplete";
      return;
    }
    const name =
      source?.urls && source.urls.length > 1
        ? "Aurora Legacy"
        : `${gathered.title || result.title || "Imported content"} (Aurora)`;
    importReport.value = {
      added: result.entries.length,
      duplicates: result.duplicates,
      merged: result.merged,
      editions: result.editions,
      skipped: result.skipped,
      unsupported: result.unsupportedRules,
      name,
      failed: gathered.failed.length,
      truncated: gathered.truncated,
    };
    if (result.entries.length === 0) return;
    // Importing again can number or name entries otherwise: the characters follow them.
    const moved = old
      ? migrationMap(
          { entries: old.pack.entries, strings: old.strings, ...(old.aids && { aids: old.aids }) },
          {
            entries: result.entries,
            strings: result.strings,
            aids: result.aids,
            existing: result.existing,
          },
        )
      : new Map<string, string>();
    // What the packs that are folded in had keeps its place for the characters that use it.
    for (const part of absorbed)
      for (const [from, to] of migrationMap(
        {
          entries: part.pack.entries,
          strings: part.strings,
          ...(part.aids && { aids: part.aids }),
        },
        {
          entries: result.entries,
          strings: result.strings,
          aids: result.aids,
          existing: result.existing,
        },
      ))
        if (!moved.has(from)) moved.set(from, to);
    await addUserPack({
      id,
      name,
      origin: "personal",
      addedAt: old?.addedAt ?? Date.now(),
      lang: "en",
      pack: {
        manifest: {
          id,
          ruleset: "custom",
          version: "1",
          license: "Personal use: content provided by the user",
          attribution: `Imported from content the user provided. Sources: ${result.sources.join("; ") || "unknown"}.`,
        },
        entries: result.entries,
      },
      strings: result.strings,
      ...(source && { source }),
      importVersion: AURORA_IMPORT_VERSION,
      keepEditions: keep,
      aids: result.aids,
      books: result.books,
      unresolved: result.unresolved,
      ...(Object.keys(result.overlays).length > 0 && { overlays: result.overlays }),
    });
    await migrateSavedCharacters(moved);
    for (const part of absorbed) await removeUserPack(part.id);
  } catch (error) {
    if (!(error instanceof AuroraParseError)) console.error("Importing files failed", error);
    packError.value = "invalid";
  } finally {
    importProgress.value = undefined;
  }
}
