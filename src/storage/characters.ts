import type { Character } from "../engine/character";
import { CharacterParseError, readCharacter } from "../engine/characterSchema";
import { uuid } from "../engine/uuid";
import { dbDelete, dbGet, dbGetAll, dbPut } from "./db";
import { sameContent } from "./sameContent";

/** What is stored per character: the document plus when it last changed. */
interface CharacterRecord {
  id: string;
  updatedAt: number;
  character: Character;
  /** Which writing this is: another tab tells by it that the character changed. Absent in what older versions wrote. */
  rev?: string;
}

/** The writings this tab made, or took as the start of what it edits: any other is news from another tab. */
const seen = new Set<string>();

/** Tells the other tabs which character was written or deleted. */
const channel =
  typeof window === "undefined" || typeof BroadcastChannel === "undefined"
    ? undefined
    : new BroadcastChannel("heroquill-characters");

/** Who hears that another tab wrote or deleted a character. */
export function onCharacterElsewhere(handler: (id: string) => void) {
  channel?.addEventListener("message", (event) => {
    if (typeof event.data === "string") handler(event.data);
  });
}

/** The character as another tab wrote it since this one opened or wrote it; undefined when none did. */
export async function writtenElsewhere(id: string): Promise<unknown> {
  const record = await dbGet<CharacterRecord>("characters", id);
  return record?.rev !== undefined && !seen.has(record.rev) ? record.character : undefined;
}

export interface CharacterSummary {
  id: string;
  name: string;
  updatedAt: number;
  /** The classes and levels, so the list can say "Elowen \u00b7 Wizard 3". */
  classes: { classId: string; level: number }[];
}

const CURRENT_KEY = "currentCharacterId";

/** Whether the app itself made the difference, reading what an older version saved: nobody edited it. */
function onlyUpgraded(before: unknown, after: Character): boolean {
  try {
    const { rulesPending: _was, ...read } = readCharacter(before);
    const { rulesPending: _is, ...now } = after;
    return sameContent(read, now);
  } catch {
    return false;
  }
}

/**
 * Stores a character. Saving one that has not changed (opening it saves it too) leaves its date as
 * it was, so the date tells when it was last edited, not when it was last looked at.
 */
export async function saveCharacter(character: Character, now = Date.now()): Promise<void> {
  const before = await dbGet<CharacterRecord>("characters", character.id);
  if (before && sameContent(before.character, character)) {
    if (before.rev) seen.add(before.rev);
    return;
  }
  const rev = uuid();
  // Before it is written: what reads the record meanwhile must know it for our own.
  seen.add(rev);
  const record: CharacterRecord = {
    id: character.id,
    updatedAt: before && onlyUpgraded(before.character, character) ? before.updatedAt : now,
    character,
    rev,
  };
  await dbPut("characters", record);
  channel?.postMessage(character.id);
}

/** A character read to be edited, with the writing it was read from. */
export interface LoadedCharacter {
  character: Character;
  rev?: string | undefined;
}

/** What this tab writes from now on is a change of this writing. To call when the character is really on screen. */
export function tookWriting(rev: string | undefined) {
  if (rev) seen.add(rev);
}

/** Loads and validates one character; returns undefined if it is missing or unreadable. */
export async function loadCharacter(id: string): Promise<Character | undefined> {
  return (await loadToEdit(id))?.character;
}

/** Like `loadCharacter`, for the one that is opened. */
export async function loadToEdit(id: string): Promise<LoadedCharacter | undefined> {
  const record = await dbGet<CharacterRecord>("characters", id);
  if (!record) return undefined;
  try {
    return { character: readCharacter(record.character), rev: record.rev };
  } catch (error) {
    if (error instanceof CharacterParseError) return undefined;
    throw error;
  }
}

/** A character as it lies in storage, for one that `loadCharacter` cannot read; undefined if there is none. */
export async function rawCharacter(id: string): Promise<Character | undefined> {
  return (await dbGet<CharacterRecord>("characters", id))?.character;
}

/** All saved characters, most recently changed first. Unreadable records are skipped. */
export async function listCharacters(): Promise<CharacterSummary[]> {
  const records = await dbGetAll<CharacterRecord>("characters");
  return records
    .map((r) => ({
      id: r.id,
      name: r.character?.name ?? "",
      updatedAt: r.updatedAt,
      classes: (r.character?.classes ?? []).map((c) => ({ classId: c.classId, level: c.level })),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteCharacter(id: string): Promise<void> {
  await dbDelete("characters", id);
  channel?.postMessage(id);
}

export const getCurrentId = () => dbGet<string>("meta", CURRENT_KEY);
export const setCurrentId = (id: string) => dbPut("meta", id, CURRENT_KEY);

/** Asks the browser not to evict our data under storage pressure. Best effort. */
export async function requestPersistence(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // Not supported or denied: nothing to do.
  }
}
