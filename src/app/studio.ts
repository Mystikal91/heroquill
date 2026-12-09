import { effect, signal } from "@preact/signals";
import * as v from "valibot";
import { EntrySchema } from "../data/schema";
import {
  type History,
  canRedo,
  canUndo,
  change,
  redo,
  replacePresent,
  startHistory,
  undo,
} from "../homebrew/history";
import { deleteDraft, loadDraft, saveDraft, withAdditions } from "../storage/packDrafts";
import { notePackTime } from "../storage/packTimes";
import { PackParseError, type UserPackRecord } from "../storage/packs";
import { noteChange } from "./backup";
import { editingPackId } from "./homebrew";
import { addUserPack, replacedPack, userPacks } from "./userPacks";

/**
 * The homebrew studio: the pack that is open is held here while it is worked on, so that every
 * keystroke shows at once (in the preview and the list) and the device is written to a moment after
 * the last one. Rewriting the content of the app on every letter would be far too slow.
 */

const SIDEBAR_KEY = "homebrewSidebar";

/** The left column (packs and their entries) is open, or folded into a narrow strip. Remembered. */
export const sidebarOpen = signal(
  (() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== "closed";
    } catch {
      return true;
    }
  })(),
);
export function setSidebarOpen(open: boolean) {
  sidebarOpen.value = open;
  try {
    localStorage.setItem(SIDEBAR_KEY, open ? "open" : "closed");
  } catch {
    // The choice just is not remembered.
  }
}

/** The pack being worked on and what can be undone in it; absent while no pack is open. */
export const history = signal<History<UserPackRecord> | undefined>(undefined);

/** The search, the kind and the order of the list of entries of the open pack. */
export const entrySearch = signal("");
export const entryKind = signal("");
export const entrySort = signal<"name" | "kind">("name");

/** The command palette, the window to start from an existing entry, and the list of keys are open. */
export const paletteOpen = signal(false);
export const startFromOpen = signal(false);

export const helpOpen = signal(false);

/** The language the texts are being written in: undefined for the pack's own, a code for a translation. */
export const studioLanguage = signal<string | undefined>(undefined);

/** The entry open in the editor. */
export const selectedEntry = signal<string | undefined>(undefined);

/**
 * `saved` (on the device), `pending` (a change waits for its turn), `saving`, or `invalid`: the pack cannot
 * be written as it is (an effect left half done), so the device keeps the last version that could.
 */
export const saveState = signal<"saved" | "pending" | "saving" | "invalid">("saved");

/** The entry that keeps the pack from being written, while `saveState` is `invalid`. */
export const unsavedEntry = signal<string | undefined>(undefined);

/** The first entry of the pack that is not valid as it stands, for saying which one to finish. */
function firstInvalid(record: UserPackRecord): string | undefined {
  return record.pack.entries.find((e) => !v.safeParse(EntrySchema, e).success)?.id;
}

/** The pack as it is now, with the changes not yet written. */
export const workingPack = (): UserPackRecord | undefined => history.value?.present;

const SAVE_MS = 700;
/** The open pack as the device has it. */
let known: UserPackRecord | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

/** One write at a time: two that overlap could leave the draft of the later one deleted by the earlier. */
let writing: Promise<void> = Promise.resolve();
/** What is being written, to tell our own change of the stored packs from one made elsewhere. */
let ours: UserPackRecord | undefined;

function write(): Promise<void> {
  writing = writing.then(writeNow, writeNow);
  return writing;
}

async function writeNow() {
  clearTimeout(timer);
  timer = undefined;
  const record = workingPack();
  if (!record) return;
  saveState.value = "saving";
  ours = record;
  try {
    await addUserPack(record);
    await deleteDraft(record.id);
  } catch (error) {
    // Half an effect (a trait not chosen yet) is not a pack the device can hold: the editing goes on, and the
    // next change tries again. The state says so instead of saving forever.
    // The work itself goes into a draft, so that leaving or closing does not lose it.
    const stored = userPacks.value.find((p) => p.id === record.id);
    if (!(error instanceof PackParseError)) console.error("Saving the pack failed", error);
    else if (stored)
      await saveDraft(record, stored)
        .then(() => notePackTime(record.id, Date.now()))
        .catch((e) => console.error("Saving the draft failed", e));
    unsavedEntry.value = firstInvalid(record);
    saveState.value = timer ? "pending" : "invalid";
    return;
  }
  unsavedEntry.value = undefined;
  // Something was changed while it was written: that is not saved yet.
  saveState.value = timer ? "pending" : "saved";
}

/** Writes at once what waits, for before leaving the pack or handing it to another editor. */
export async function flushStudio(): Promise<void> {
  if (saveState.value === "pending") await write();
  else await writing;
}

// Closing the app or the tab must not lose the words still waiting to be written.
if (typeof document !== "undefined") {
  addEventListener("pagehide", () => void flushStudio());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushStudio();
  });
}

function schedule() {
  saveState.value = "pending";
  clearTimeout(timer);
  timer = setTimeout(() => void write(), SAVE_MS);
}

/** Makes a change to the pack. A `key` (entry and field) joins quick changes of one thing into one undo step. */
export function applyChange(next: UserPackRecord, key?: string) {
  const h = history.value;
  if (!h) return;
  const updated = change(h, next, key);
  if (updated === h) return;
  history.value = updated;
  noteChange(updated.present.id);
  schedule();
}

export function undoChange() {
  const h = history.value;
  if (!h || !canUndo(h)) return;
  history.value = undo(h);
  schedule();
}

export function redoChange() {
  const h = history.value;
  if (!h || !canRedo(h)) return;
  history.value = redo(h);
  schedule();
}

/** Opens a pack: its record is taken from the packs of the device, with a clean history. */
export async function openStudioPack(id: string | undefined): Promise<void> {
  await flushStudio();
  const record = id
    ? userPacks.value.find((p) => p.id === id && p.origin === "homebrew")
    : undefined;
  const draft = record && (await loadDraft(record).catch(() => undefined));
  const present = draft ?? record;
  editingPackId.value = record?.id;
  known = record;
  history.value = present ? startHistory(present) : undefined;
  selectedEntry.value = undefined;
  saveState.value = draft ? "invalid" : "saved";
  unsavedEntry.value = draft ? firstInvalid(draft) : undefined;
}

/**
 * The pack was changed somewhere else (an import, the old forms, another entry point): when
 * nothing here waits to be saved, follow it; and when the pack is gone, close it.
 */
effect(() => {
  const stored = userPacks.value;
  const h = history.peek();
  if (!h) return;
  const here = stored.find((p) => p.id === h.present.id);
  if (!here) {
    history.value = undefined;
    editingPackId.value = undefined;
    selectedEntry.value = undefined;
    return;
  }
  const before = known;
  known = here;
  if (replacedPack.peek() === here.id) {
    // The pack was put back from a file or a copy: that is the work now.
    replacedPack.value = undefined;
    history.value = replacePresent(h, here);
    saveState.value = "saved";
    unsavedEntry.value = undefined;
    return;
  }
  if (here === h.present) return;
  if (saveState.peek() === "saved") history.value = replacePresent(h, here);
  // Work that is not written yet stays, and takes in what was added to the pack from elsewhere.
  else if (here !== ours && before?.id === here.id && before !== here) {
    const ids = before.pack.entries.map((e) => e.id);
    history.value = replacePresent(h, withAdditions(h.present, here, ids));
  }
});

/** The entry open in the editor, if it is still there. */
export function currentEntry() {
  const id = selectedEntry.value;
  return id ? workingPack()?.pack.entries.find((e) => e.id === id) : undefined;
}
