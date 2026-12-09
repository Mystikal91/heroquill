import { readCharacter } from "../engine/characterSchema";
import { packUnderId } from "../homebrew/pack";
import { ui } from "../i18n/ui";
import {
  type Bundle,
  type PackLink,
  type Section,
  type Sources,
  buildBundle,
  linksOf,
  onlySections,
  serializeBundle,
  transferFileName,
} from "../storage/bundle";
import { listCampaigns } from "../storage/campaigns";
import { dbEntries, dbGet, dbPut } from "../storage/db";
import { loadSavedEffects } from "../storage/dmEffects";
import { listEncounters } from "../storage/encounters";
import { loadDraft } from "../storage/packDrafts";
import { loadPackTimes } from "../storage/packTimes";
import { type UserPackRecord, parseUserPack } from "../storage/packs";
import { sameContent } from "../storage/sameContent";
import {
  autoSettings,
  cachedCount,
  forgetEngines,
  loadTranslationCache,
  saveAutoSettings,
} from "../translate/auto";
import { encounterCount } from "./encounterCount";
import { LANGUAGES } from "./language";
import { language } from "./language";
import { printSettings } from "./printSettings";
import { parsePrintSettings } from "./printSettings.logic";
import { restoreCampaigns, restoreDmEffects, restoreEncounters } from "./restoreEncounters";
import { type ConflictPolicy, allCharacters, characters, restoreCharacters } from "./store";
import { theme } from "./theme";
import { parseTheme } from "./theme.logic";
import { UNIT_SETTINGS, type UnitSetting, unitSetting } from "./units";
import {
  addUserPack,
  importAuroraAddresses,
  keepEditions,
  packFromAddress,
  replaceUserPack,
  userPacks,
} from "./userPacks";

/** What the app holds now, to put in a file. Reads every character, so it takes a moment. */
export async function currentSources(): Promise<Sources> {
  const auto = autoSettings.value;
  const all = await allCharacters();
  return {
    characters: all,
    characterTimes: Object.fromEntries(
      characters.value
        .filter((s) => all.some((c) => c.id === s.id))
        .map((s) => [s.id, s.updatedAt]),
    ),
    encounters: await listEncounters(),
    campaigns: await listCampaigns(),
    dmEffects: await loadSavedEffects(),
    packs: userPacks.value,
    packTimes: Object.fromEntries(
      Object.entries(await loadPackTimes()).filter(([id]) =>
        userPacks.value.some((p) => p.id === id && p.origin === "homebrew"),
      ),
    ),
    settings: {
      language: language.value,
      theme: theme.value,
      units: unitSetting.value,
      print: printSettings.value,
      translate: {
        enabled: auto.enabled,
        relay: auto.relay,
        descriptionsOnly: auto.descriptionsOnly,
      },
    },
    deeplKey: auto.key,
    translations: await dbEntries<string>("translations"),
  };
}

/** How much there is of each part, and which packs cannot travel, for the export window. */
export function currentCounts(): { counts: Record<Section, number>; files: string[] } {
  const { links, files } = linksOf(userPacks.value);
  return {
    counts: {
      characters: characters.value.length,
      encounters: encounterCount.value,
      homebrew: userPacks.value.filter((p) => p.origin === "homebrew").length,
      edits: userPacks.value.filter((p) => p.origin === "edits").length,
      links: links.length,
      settings: 1,
      deeplKey: autoSettings.value.key ? 1 : 0,
      translations: cachedCount.value,
    },
    files,
  };
}

/** The text and the name of the file for the chosen parts, protected when there is a passphrase. */
export async function exportTransfer(
  include: ReadonlySet<Section>,
  passphrase: string,
): Promise<{ text: string; name: string }> {
  const bundle = buildBundle(await currentSources(), include);
  return { text: await serializeBundle(bundle, passphrase || undefined), name: transferFileName() };
}

export interface TransferReport {
  characters?: { added: number; skipped: number; replaced: number };
  encounters?: { added: number; skipped: number; replaced: number };
  packs?: number;
  /** Homebrew packs of the file that were left out, for the ones here. */
  packsKept?: number;
  edits?: number;
  settings?: boolean;
  deeplKey?: boolean;
  translations?: number;
  /** Packs of Aurora to download again, not yet downloaded. */
  links: PackLink[];
  /** Parts of the file that could not be read. */
  unreadable: number;
}

async function pack(
  raw: unknown,
  origin: "homebrew" | "edits",
): Promise<UserPackRecord | undefined> {
  try {
    return parseUserPack({ ...(raw as object), origin });
  } catch {
    return undefined;
  }
}

/** What a pack says, without what is only about this device. */
const contentOf = ({ addedAt: _added, formatVersion: _format, ...rest }: UserPackRecord) => rest;

const samePack = (a: UserPackRecord, b: UserPackRecord) => sameContent(contentOf(a), contentOf(b));

const packHere = (id: string) => userPacks.value.find((p) => p.id === id);

/** How many homebrew packs of the file are already here with other content. */
export async function countPackConflicts(bundle: Bundle): Promise<number> {
  let n = 0;
  for (const raw of bundle.homebrew ?? []) {
    const record = await pack(raw, "homebrew");
    const here = record && packHere(record.id);
    if (here && !samePack(here, record)) n += 1;
  }
  return n;
}

/** Puts a homebrew pack of a file beside the one here that has its id. False when that was done before. */
async function addPackCopy(record: UserPackRecord): Promise<boolean> {
  const name = ui("bar.copyName", { name: record.name });
  const there = userPacks.value.some(
    (p) =>
      p.origin === "homebrew" &&
      p.name === name &&
      samePack({ ...packUnderId(p, record.id), name: record.name }, record),
  );
  if (there) return false;
  let stamp = Date.now();
  while (packHere(`hb${stamp.toString(36)}`)) stamp += 1;
  await addUserPack({ ...packUnderId(record, `hb${stamp.toString(36)}`), name, addedAt: stamp });
  return true;
}

/**
 * Puts a homebrew pack of a file in the app. One that is here with other content is, as chosen, left as it is,
 * replaced by the newer one, or kept beside the one that comes in. Where nothing tells which is newer both are kept:
 * a date is missing (a pack last changed before the app kept them), or there is work in the Studio not yet written.
 */
async function restorePack(
  record: UserPackRecord,
  policy: ConflictPolicy,
  theirs: number | undefined,
  mine: number | undefined,
): Promise<boolean> {
  const here = packHere(record.id);
  if (!here) {
    // One that this version of the app cannot read: it is not to be lost.
    if (await dbGet("packs", record.id)) return addPackCopy(record);
    await replaceUserPack(record, { at: theirs });
    return true;
  }
  if (samePack(here, record) || policy === "keep") return false;
  if (policy === "copy" || theirs === undefined || mine === undefined) return addPackCopy(record);
  if (theirs <= mine) return false;
  if (await loadDraft(here)) return addPackCopy(record);
  await replaceUserPack({ ...record, addedAt: here.addedAt }, { at: theirs });
  return true;
}

/** Puts the chosen parts of a transfer file into the app. Nothing is downloaded yet. */
export async function applyTransfer(
  bundle: Bundle,
  include: ReadonlySet<Section>,
  /** What to do with a character, a fight or a homebrew pack that is here with other content. */
  conflicts: ConflictPolicy = "copy",
): Promise<TransferReport> {
  const chosen = onlySections(bundle, include);
  const report: TransferReport = { links: [], unreadable: 0 };

  if (chosen.characters) {
    const list = chosen.characters.flatMap((raw) => {
      try {
        return [readCharacter(raw)];
      } catch {
        report.unreadable += 1;
        return [];
      }
    });
    report.characters = await restoreCharacters(list, conflicts, chosen.characterTimes);
  }

  if (chosen.encounters) {
    await restoreCampaigns(chosen.campaigns ?? [], conflicts);
    await restoreDmEffects(chosen.dmEffects, conflicts);
    const done = await restoreEncounters(chosen.encounters, conflicts);
    report.unreadable += done.unreadable;
    report.encounters = { added: done.added, skipped: done.skipped, replaced: done.replaced };
  }

  if (chosen.homebrew) {
    let done = 0;
    let kept = 0;
    const mine = await loadPackTimes();
    for (const raw of chosen.homebrew) {
      const record = await pack(raw, "homebrew");
      if (!record) {
        report.unreadable += 1;
        continue;
      }
      const theirs = chosen.packTimes?.[record.id];
      const date = typeof theirs === "number" ? theirs : undefined;
      if (await restorePack(record, conflicts, date, mine[record.id])) done += 1;
      else kept += 1;
    }
    report.packs = done;
    report.packsKept = kept;
  }

  if (chosen.edits) {
    let done = 0;
    for (const raw of chosen.edits) {
      const record = await pack(raw, "edits");
      if (!record) {
        report.unreadable += 1;
        continue;
      }
      const here = userPacks.value.find((p) => p.id === record.id);
      // The texts of both devices are kept; where both rewrote one, the file wins unless what is here is to stay.
      await addUserPack({
        ...record,
        strings:
          conflicts === "keep"
            ? { ...record.strings, ...here?.strings }
            : { ...here?.strings, ...record.strings },
        addedAt: here?.addedAt ?? record.addedAt,
      });
      done += 1;
    }
    report.edits = done;
  }

  const settings = chosen.settings;
  if (settings) {
    if (LANGUAGES.some((l) => l.code === settings.language))
      language.value = settings.language as (typeof LANGUAGES)[number]["code"];
    if (settings.theme) theme.value = parseTheme(JSON.stringify(settings.theme));
    if (UNIT_SETTINGS.includes(settings.units as UnitSetting))
      unitSetting.value = settings.units as UnitSetting;
    if (settings.print) printSettings.value = parsePrintSettings(JSON.stringify(settings.print));
    if (settings.translate)
      saveAutoSettings({
        ...autoSettings.value,
        enabled: settings.translate.enabled === true,
        relay: settings.translate.relay || autoSettings.value.relay,
        descriptionsOnly: settings.translate.descriptionsOnly !== false,
      });
    report.settings = true;
  }

  if (chosen.deeplKey) {
    saveAutoSettings({ ...autoSettings.value, key: chosen.deeplKey });
    report.deeplKey = true;
  }

  if (chosen.translations) {
    for (const [key, text] of chosen.translations)
      if (typeof key === "string" && typeof text === "string")
        await dbPut("translations", text, key);
    // Texts that come in a file are taken as DeepL's, whatever was kept here for the same key.
    forgetEngines(chosen.translations.map(([key]) => key));
    await loadTranslationCache();
    report.translations = chosen.translations.length;
  }

  // The addresses are listed, not followed: downloading is the person's next step.
  report.links = (chosen.links ?? []).filter((l) => !packFromAddress(l.url));
  return report;
}

/** Downloads the packs of Aurora again, one after the other, from their addresses. */
export async function downloadLinks(links: PackLink[]): Promise<void> {
  const before = keepEditions.value;
  try {
    for (const link of links) {
      keepEditions.value = link.keepEditions ?? false;
      // The pack keeps the id it had, so the characters that use it find their entries.
      await importAuroraAddresses(link.urls ?? [link.url], undefined, link.id);
    }
  } finally {
    keepEditions.value = before;
  }
}
