import { signal } from "@preact/signals";
import { uuid } from "../engine/uuid";
import { newCode, newSecret, roomUrl } from "../relay/address";
import { type LinkState, type RelayLink, connectRelay } from "../relay/client";
import { type DmTable, emptyTable, reduceTable, withProposal, withoutSeat } from "../relay/dmTable";
import {
  type ByeReason,
  LIMITS,
  type PlayerCard,
  type Proposal,
  type TrackerView,
  isFinal,
} from "../relay/protocol";
import { fitView } from "../relay/trackerView";
import { dbDelete, dbGet, dbPut } from "../storage/db";

/**
 * The DM's table of the open campaign: a room on the relay where the players of the campaign can join with a
 * code. The code and the secret live on this device only (the `meta` store, never in a transfer file); a table
 * is opened again by itself when the campaign is, as long as the room can still be there.
 */

interface SavedTable {
  code: string;
  secret: string;
  /** Last time this device talked to the room: after the room's lifetime it is surely gone. */
  touched: number;
}

const key = (campaignId: string) => `table:${campaignId}`;
const LIFETIME_MS = LIMITS.roomHours * 3_600_000;

/** The code of the open table, if there is one. */
export const tableCode = signal<string | undefined>(undefined);
export const tableState = signal<LinkState>("connecting");
/** Why the room ended the table, when it did. */
export const tableBye = signal<ByeReason | undefined>(undefined);
/** The last table of the open campaign expired while the DM was away: the next one has another code. */
export const tableExpired = signal(false);
export const tableView = signal<DmTable>(emptyTable());
/** Lines from players the DM has not seen yet: the pill in the header shows how many. */
export const tableUnread = signal(0);
/** The seat whose numbers the DM is looking at in a dialog. */
export const seatOpen = signal<string | undefined>(undefined);

/** The panel of the table, when it is open: which of its two lists, and the player a roll or a line is for. */
export const tablePanel = signal<{ tab: "players" | "activity"; who?: string } | undefined>(
  undefined,
);

export function openTablePanel(tab: "players" | "activity" = "players", who?: string) {
  tablePanel.value = { tab, ...(who && { who }) };
}

let link: RelayLink | undefined;
let wanted: TrackerView | undefined;
let sentView = "";
let initiativeHandler: ((seat: string, value: number) => void) | undefined;
let cardHandler: ((seat: string, card: PlayerCard) => void) | undefined;
/** What to do when a player answers a proposal, by its id. */
const answers = new Map<string, (accepted: boolean, result?: number) => void>();
let owner: string | undefined;
let lastSaved = 0;

function stop() {
  link?.close();
  link = undefined;
  owner = undefined;
  tableCode.value = undefined;
  tableBye.value = undefined;
  tableExpired.value = false;
  tableView.value = emptyTable();
  sentView = "";
  wanted = undefined;
  clearTimeout(publishing);
  publishing = undefined;
}

function touch(campaignId: string, saved: SavedTable) {
  const now = Date.now();
  // A message a second would write a lot; the clock only has to be right to the hour.
  if (now - lastSaved < 600_000) return;
  lastSaved = now;
  void dbPut("meta", { ...saved, touched: now }, key(campaignId));
}

function connect(campaignId: string, saved: SavedTable) {
  link?.close();
  owner = campaignId;
  tableCode.value = saved.code;
  tableBye.value = undefined;
  tableState.value = "connecting";
  tableView.value = emptyTable();
  link = connectRelay({
    url: roomUrl(saved.code),
    hello: () => ({ t: "hello", v: 1, role: "dm", secret: saved.secret }),
    heartbeatMs: 45_000,
    onState: (state, bye) => {
      if (owner !== campaignId) return;
      tableState.value = state;
      if (state === "ended") {
        tableBye.value = bye;
        // A closed or lost table is not to be opened again by itself; one that can still be there is.
        if (isFinal(bye)) void dbDelete("meta", key(campaignId));
      }
    },
    onMessage: (msg) => {
      if (owner !== campaignId) return;
      tableView.value = reduceTable(tableView.value, msg, Date.now());
      // The room keeps the last view, but a room that came back empty is told again.
      if (msg.t === "welcome") {
        sentView = "";
        if (wanted) publishTracker(wanted);
      }
      if (msg.t === "initiative") initiativeHandler?.(msg.seat, msg.value);
      if (msg.t === "card") cardHandler?.(msg.seat, msg.card);
      if (msg.t === "welcome")
        // The card of someone who is away is an old one: what the DM wrote since is newer.
        for (const p of msg.players) if (p.card && p.online) cardHandler?.(p.seat, p.card);
      if (msg.t === "say") tableUnread.value += 1;
      if (msg.t === "answer") answers.get(msg.id)?.(msg.accepted, msg.result);
      if (msg.t === "undelivered") answers.get(msg.id)?.(false);
      if (msg.t === "answer" || msg.t === "undelivered") answers.delete(msg.id);
      touch(campaignId, saved);
    },
  });
}

/** Goes up with every change of table, so that one still on its way gives up. */
let switches = 0;

/** Goes back to a table whose line was shut, when the room can still be there. */
export async function reconnectTable(campaignId: string) {
  stop();
  await switchTable(campaignId);
}

/** Called when a campaign opens: leaves the table of the one before and takes up this one's, if it has one. */
export async function switchTable(campaignId: string) {
  if (owner === campaignId) return;
  stop();
  const turn = ++switches;
  const saved = await dbGet<SavedTable>("meta", key(campaignId));
  // Another campaign was opened, or a table, while this one was looked for.
  if (turn !== switches) return;
  if (!saved || Date.now() - saved.touched > LIFETIME_MS) {
    // What was saved stays until a new table takes its place, so the DM is told however often the app is reopened.
    tableExpired.value = saved !== undefined;
    return;
  }
  connect(campaignId, saved);
}

/** Opens a table for the campaign with a new code. */
export async function openTable(campaignId: string) {
  stop();
  switches += 1;
  const saved: SavedTable = { code: newCode(), secret: newSecret(), touched: Date.now() };
  lastSaved = saved.touched;
  await dbPut("meta", saved, key(campaignId));
  connect(campaignId, saved);
}

/** How long the room has to say that it closed. */
const CLOSE_WAIT_MS = 4_000;

/** Closes the table for everyone: the room is deleted and the players are told. False when the room could not hear it. */
export async function closeTable(campaignId: string): Promise<boolean> {
  if (owner === campaignId) {
    // The way back to the room is kept: without it nobody could close it any more.
    if (!link?.send({ t: "close" })) return false;
    // The room answers by shutting the line. A line that is dead already looks alive for a while: no answer.
    const until = Date.now() + CLOSE_WAIT_MS;
    const shut = () => tableState.value === "ended" && isFinal(tableBye.value);
    while (owner === campaignId && !shut()) {
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, 50));
    }
    // Another campaign was opened meanwhile: its table is not this one.
    if (owner !== campaignId) return true;
    stop();
  }
  await dbDelete("meta", key(campaignId));
  return true;
}

/** Sends a player away: their seat is gone and the room turns their token down. */
export const kickPlayer = (seat: string) => {
  if (link?.send({ t: "kick", seat })) tableView.value = withoutSeat(tableView.value, seat);
};

/** Asks the players for their initiative (the ones given, or everybody). */
export const askInitiative = (seats?: string[]) =>
  link?.send(seats ? { t: "askInitiative", seats } : { t: "askInitiative" });

/** Who answers when a player gives their initiative: the DM page puts the combatant's number in. */
export function onInitiative(handler: (seat: string, value: number) => void) {
  initiativeHandler = handler;
}

/** Whether the table is up, so a message can be sent now. */
export const tableOnline = () => link?.state() === "online";

/**
 * Shows the players the fight as it is now. Only a change is sent, and the last view is kept to be sent again
 * when the line comes back.
 */
export function publishTracker(view: TrackerView) {
  wanted = view;
  // A run of changes (a key held down on a name) is one message now and one at the end: the room shuts a fast line.
  if (publishing === undefined) sendTracker();
}

/** How long after a view is sent the next one waits. */
const PUBLISH_MS = 250;
let publishing: ReturnType<typeof setTimeout> | undefined;

function sendTracker() {
  publishing = undefined;
  if (!wanted || !link) return;
  const view = fitView(wanted);
  const text = JSON.stringify(view);
  if (text === sentView || !link.send({ t: "tracker", view })) return;
  sentView = text;
  publishing = setTimeout(sendTracker, PUBLISH_MS);
}

/** What to do with a player's card: the DM page keeps its numbers for that character in step. */
export function onCard(handler: (seat: string, card: PlayerCard) => void) {
  cardHandler = handler;
}

/** Whether a player is here now: a proposal only goes to someone who is. */
export const seatOnline = (seat: string) =>
  tableOnline() && tableView.value.players.some((p) => p.seat === seat && p.online);

/**
 * Asks a player to do something on their own sheet. Nothing changes until they accept; `done` hears the answer
 * (false when it did not reach them). The list of the table shows what is waiting and what came of it.
 */
export function propose(
  seat: string,
  proposal: Proposal,
  label: string,
  done?: (accepted: boolean, result?: number) => void,
): boolean {
  const id = uuid().slice(0, 12);
  if (!link?.send({ t: "propose", seat, id, proposal })) return false;
  if (done) answers.set(id, done);
  tableView.value = withProposal(tableView.value, {
    id,
    seat,
    label,
    status: "waiting",
    kind: proposal.kind,
    at: Date.now(),
    ...(proposal.kind === "say" && { text: proposal.text }),
    ...(proposal.kind === "roll" && proposal.dc !== undefined && { dc: proposal.dc }),
  });
  return true;
}

/** The DM has looked at what the players wrote. */
export const readMessages = () => {
  tableUnread.value = 0;
};

/** A line of text to one player, or to every one who is here. */
export function tellPlayers(seats: readonly string[], text: string, names: Map<string, string>) {
  const line = text.trim();
  if (!line) return;
  for (const seat of seats)
    propose(seat, { kind: "say", text: line }, `${names.get(seat) ?? ""}: ${line}`);
}
