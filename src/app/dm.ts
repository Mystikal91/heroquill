import { computed, effect, signal } from "@preact/signals";
import {
  type Campaign,
  type PartyMember,
  addMember,
  changeMember,
  createCampaign,
  newMember,
  removeMember,
  renameCampaign,
} from "../engine/campaign";
import { combatantNumbers } from "../engine/combatantNumbers";
import {
  type AreaPick,
  type DefenseLine,
  areaDamage,
  defensesOf,
  innateDefenses,
} from "../engine/defenses";
import { deriveSheet } from "../engine/derive";
import { parseDice, rollD20, rollExpression } from "../engine/dice";
import {
  type Combatant,
  type Encounter,
  type EnvironmentRule,
  type TrackedEffect,
  type TurnReport,
  addCombatants,
  addEffect,
  changeCombatant,
  characterCombatant,
  createEncounter,
  delayTurn,
  endCombat,
  freshCombatant,
  isStarted,
  lairCombatant,
  manualCombatant,
  monsterCombatant,
  newNames,
  nextTurn,
  removeCombatant,
  resetFight,
  setConditionRounds,
  startCombat,
  toggleCondition,
} from "../engine/encounter";
import {
  applyEnvironment,
  giveCondition,
  rollSaves,
  saveBonus,
  saveHindrance,
} from "../engine/environment";
import { type ActionRolls, type DamagePart, attackHits } from "../engine/monsterRolls";
import { type UseDef, rollRecharge } from "../engine/monsterUses";
import { currentHp } from "../engine/play";
import { uuid } from "../engine/uuid";
import { ui } from "../i18n/ui";
import type { PlayerCard } from "../relay/protocol";
import { matchSeats, trackerViewOf } from "../relay/trackerView";
import {
  deleteCampaign,
  getCurrentCampaignId,
  listCampaigns,
  saveCampaign,
  setCurrentCampaignId,
} from "../storage/campaigns";
import { loadCharacter } from "../storage/characters";
import {
  deleteEncounter,
  getCurrentEncounterId,
  listEncounters,
  saveEncounter,
  setCurrentEncounterId,
} from "../storage/encounters";
import { damageName } from "../ui/damageName";
import { loadDmEffects } from "./dmEffects";
import { onlineSettings } from "./dmSettings";
import { encountersChanged, refreshEncounterCount } from "./encounterCount";
import { critMonsterDice, houseRules } from "./houseRules";
import { addLog, d20Parts, fromParts, rollMode } from "./play";
import { content } from "./store";
import {
  askInitiative,
  onCard,
  onInitiative,
  propose,
  publishTracker,
  seatOnline,
  switchTable,
  tableCode,
  tableOnline,
  tableState,
  tableView,
} from "./table";
import { type UndoOffer, dismissUndo, offerUndo, undoOffer } from "./undo";

/** All the encounters, the one changed last first (the open one is `encounter`). */
export const encounters = signal<Encounter[]>([]);
/** The encounter on screen. */
export const encounter = signal<Encounter | undefined>(undefined);
export const dmReady = signal(false);

/** All the campaigns, and the one open: its party and its encounters are what the page shows. */
export const campaigns = signal<Campaign[]>([]);
export const campaign = signal<Campaign | undefined>(undefined);
/** The part of the page on screen: the campaign and its party, or the fights. */
export type DmSection = "campaign" | "encounter" | "rules" | "settings";
export const dmSection = signal<DmSection>("encounter");
/** The window that offers to put the party in the open encounter. */
export const partyPrompt = signal(false);
/** The window was opened by pressing Start: the fight begins when it is answered. */
const startAfterParty = signal(false);
/** The encounters of the open campaign, the one changed last first. */
export const campaignEncounters = computed(() =>
  encounters.value.filter((e) => e.campaignId === campaign.value?.id),
);
/** The combatant whose details are open. */
export const infoFor = signal<string | undefined>(undefined);
/** The creature the window that adds a spell or an effect is open for. */
export const effectFor = signal<string | undefined>(undefined);
/** The window that adds creatures is open. */
export const adding = signal(false);
/** What the window added since it was opened, to show a running line ("3 Goblin"). */
export const addedLog = signal<{ name: string; count: number }[]>([]);
/** The characters whose player is at the online table now (a dot in the table of the fight). */
export const liveIds = computed<ReadonlySet<string>>(() => {
  if (tableState.value !== "online") return new Set();
  const players = tableView.value.players;
  const here = new Set(players.filter((p) => p.online).map((p) => p.seat));
  const seats = matchSeats(encounter.value?.combatants ?? [], players);
  return new Set([...seats].flatMap(([id, seat]) => (here.has(seat) ? [id] : [])));
});

// A transfer file brought fights in while this page was open: read them again.
effect(() => {
  void encountersChanged.value;
  if (dmReady.peek()) {
    dmReady.value = false;
    void loadDm();
  }
});

const RULESET_KEY = "dmRuleset";
export type DmRuleset = "srd51" | "srd52";

function savedRuleset(): DmRuleset {
  try {
    return localStorage.getItem(RULESET_KEY) === "srd52" ? "srd52" : "srd51";
  } catch {
    return "srd51";
  }
}

/** Which edition's monsters and conditions the DM picks from; the app follows the 2014 rules by default. */
export const dmRuleset = signal<DmRuleset>(savedRuleset());

export function setDmRuleset(next: DmRuleset) {
  dmRuleset.value = next;
  try {
    localStorage.setItem(RULESET_KEY, next);
  } catch {
    // Not remembered: it still holds for this visit.
  }
}

// ---- Saving: a change is kept a moment after the last one ----

const SAVE_DELAY_MS = 350;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

async function flush() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const current = encounter.value;
  if (current) await saveEncounter(current);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), SAVE_DELAY_MS);
}

if (typeof addEventListener === "function") {
  addEventListener("pagehide", () => void flush());
  addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flush();
  });
}

function show(next: Encounter) {
  encounter.value = next;
  encounters.value = [next, ...encounters.value.filter((e) => e.id !== next.id)];
}

const defaultName = (list: readonly Encounter[]) => ui("dm.encounterName", { n: list.length + 1 });

/**
 * Opens a campaign: the encounter that was open in it, or its newest, or a first empty one.
 * The campaign and the encounter are remembered.
 */
async function openCampaign(next: Campaign) {
  campaign.value = next;
  // Before its fight is on screen: the players of the table of before are not to see it.
  void switchTable(next.id);
  const mine = encounters.value.filter((e) => e.campaignId === next.id);
  const wanted = await getCurrentEncounterId();
  const open = mine.find((e) => e.id === wanted) ?? mine[0];
  if (open) encounter.value = open;
  else {
    const first = createEncounter(defaultName(mine), next.id);
    show(first);
    await saveEncounter(first);
  }
  const shown = encounter.value;
  if (shown) await setCurrentEncounterId(shown.id);
  await setCurrentCampaignId(next.id);
}

/**
 * Reads what is saved and opens the campaign that was open (the newest if none was, a first one if there
 * are none). Fights with no campaign, or with one that is not here (a file brought them), join the first.
 */
export async function loadDm() {
  if (dmReady.value) return;
  let camps = await listCampaigns();
  let list = await listEncounters();
  if (camps.length === 0) {
    const first = createCampaign(ui("dm.campaign.default"));
    await saveCampaign(first);
    camps = [first];
  }
  const home = camps[0];
  if (home) {
    const strays = new Set(
      list.filter((e) => !camps.some((c) => c.id === e.campaignId)).map((e) => e.id),
    );
    if (strays.size > 0) {
      list = list.map((e) => (strays.has(e.id) ? { ...e, campaignId: home.id } : e));
      for (const e of list) if (strays.has(e.id)) await saveEncounter(e);
    }
  }
  await loadDmEffects();
  campaigns.value = camps;
  encounters.value = list;
  const wanted = await getCurrentCampaignId();
  const current = camps.find((c) => c.id === wanted) ?? home;
  if (current) await openCampaign(current);
  dmReady.value = true;
}

/** Applies a change to the open encounter and keeps it. */
export function updateEncounter(edit: (e: Encounter) => Encounter) {
  const current = encounter.value;
  if (!current) return;
  show(edit(current));
  scheduleSave();
}

/** Changes one creature of the open encounter. */
export const editCombatant = (id: string, change: (c: Combatant) => Combatant) =>
  updateEncounter((e) => changeCombatant(e, id, change));

/** Where a run of changes to the hit points of one creature started, so one undo takes them all back. */
let hpAnchor: { offer: UndoOffer | undefined; id: string; hp: number; tempHp: number } | undefined;

/**
 * Changes the hit points of a creature and offers to take the change back. Changes made one after the
 * other while the offer is still showing (the quick steps) are taken back together.
 */
export function changeHp(id: string, change: (c: Combatant) => Combatant) {
  const before = encounter.value?.combatants.find((c) => c.id === id);
  if (!before) return;
  const running =
    hpAnchor?.id === id && hpAnchor.offer !== undefined && undoOffer.value === hpAnchor.offer;
  const start = running && hpAnchor ? hpAnchor : { hp: before.hp, tempHp: before.tempHp };
  editCombatant(id, change);
  const after = encounter.value?.combatants.find((c) => c.id === id);
  if (!after || (after.hp === before.hp && after.tempHp === before.tempHp)) return;
  const shown = (hp: number, temp: number) => (temp > 0 ? `${hp}+${temp}` : String(hp));
  offerUndo(
    ui("dm.hpChanged", {
      name: after.name,
      from: shown(start.hp, start.tempHp),
      to: shown(after.hp, after.tempHp),
    }),
    () => editCombatant(id, (c) => ({ ...c, hp: start.hp, tempHp: start.tempHp })),
  );
  const open = encounter.value;
  const seat = open && onlineSeatOf(open, after);
  const card = seat && tableView.value.players.find((p) => p.seat === seat)?.card;
  if (card && damageOwed(after, card) > 0) askSoon(id);
  hpAnchor = { offer: undoOffer.value, id, hp: start.hp, tempHp: start.tempHp };
}

// ---- Damage the DM writes on a player ----
// The hit points of a player are the ones of their sheet, which their device sends: a change written here alone
// would be gone with the next card. So the damage is asked of them, as the damage of an area is: what is missing
// from what their sheet last said (`sheetHp`), as soon as they are here to be asked.

const total = (c: Pick<Combatant, "hp" | "tempHp">) => c.hp + c.tempHp;

/** The damage written here that the player of this card has not been asked to take. */
function damageOwed(c: Combatant, card: PlayerCard): number {
  // A sheet that is as low as that already: the player wrote it down on their own.
  if (c.sheetHp === undefined || total(card) <= total(c)) return 0;
  return Math.max(0, c.sheetHp - total(c));
}

/**
 * How long to wait before a player is asked: the DM finishes a run of quick steps, and a player who comes back
 * sends the card of the character they have open now.
 */
const ASK_WAIT_MS = 1_500;
const asking = new Map<string, ReturnType<typeof setTimeout>>();

function askSoon(id: string) {
  clearTimeout(asking.get(id));
  asking.set(
    id,
    setTimeout(() => askOwed(id), ASK_WAIT_MS),
  );
}

function askOwed(id: string) {
  asking.delete(id);
  const e = encounter.value;
  const c = e?.combatants.find((x) => x.id === id);
  // Away again, or another fight is open: it is still owed.
  const seat = e && c && onlineSeatOf(e, c);
  const card = seat && tableView.value.players.find((p) => p.seat === seat)?.card;
  if (!c || !seat || !card) return;
  const amount = damageOwed(c, card);
  if (amount > 0) {
    const label = ui("dm.prop.damage", { name: c.name, amount });
    if (!propose(seat, { kind: "damage", amount }, label)) return;
    // It is the player's to take now: there is nothing left to undo here.
    if (hpAnchor?.id === id && undoOffer.value === hpAnchor.offer) dismissUndo();
  }
  takeCard(c, card);
}

/** The same fight from the start (see `resetFight`); it can be taken back for a few seconds. */
export function resetCurrentFight() {
  const before = encounter.value;
  if (!before) return;
  resetTurnHistory();
  infoFor.value = undefined;
  updateEncounter(resetFight);
  offerUndo(ui("dm.resetDone"), () => updateEncounter(() => before));
}

export async function selectEncounter(id: string) {
  await flush();
  const next = encounters.value.find((e) => e.id === id);
  if (!next) return;
  encounter.value = next;
  infoFor.value = undefined;
  turnHistory.length = 0;
  // The players at the table may have been hurt, or healed, in another fight meanwhile.
  applyAllCards();
  await setCurrentEncounterId(id);
}

export async function newEncounter() {
  await flush();
  const fresh = createEncounter(defaultName(campaignEncounters.value), campaign.value?.id);
  show(fresh);
  infoFor.value = undefined;
  turnHistory.length = 0;
  await saveEncounter(fresh);
  await setCurrentEncounterId(fresh.id);
  void refreshEncounterCount();
  // The party joins a new fight: the window asks who.
  if ((campaign.value?.party.length ?? 0) > 0) {
    startAfterParty.value = false;
    partyPrompt.value = true;
  }
}

/** A copy of the open encounter with the fight reset (no round, full hit points, no conditions): to use a prepared fight again. */
export async function duplicateEncounter() {
  const current = encounter.value;
  if (!current) return;
  await flush();
  const now = Date.now();
  const copy: Encounter = {
    ...current,
    id: uuid(),
    name: ui("dm.copyName", { name: current.name }),
    round: 0,
    combatants: current.combatants.map((c) => {
      return { ...freshCombatant(c), id: uuid(), hp: c.maxHp, tempHp: 0 };
    }),
    created: now,
    updated: now,
  };
  const { turn: _turn, ...fresh } = copy;
  show(fresh);
  turnHistory.length = 0;
  await saveEncounter(fresh);
  await setCurrentEncounterId(fresh.id);
  void refreshEncounterCount();
}

/**
 * Removes an encounter (the open one when no id is given); it can be brought back for a few seconds.
 * When it was the open one, another of the campaign opens, or a new empty one when it was the last.
 */
export async function removeEncounter(id?: string) {
  const open = encounter.value;
  if (id !== undefined && id !== open?.id) {
    const other = encounters.value.find((e) => e.id === id);
    if (!other) return;
    await deleteEncounter(other.id);
    encounters.value = encounters.value.filter((e) => e.id !== other.id);
    void refreshEncounterCount();
    offerUndo(ui("dm.removedEncounter", { name: other.name }), async () => {
      await saveEncounter(other);
      void refreshEncounterCount();
      encounters.value = [other, ...encounters.value.filter((e) => e.id !== other.id)];
    });
    return;
  }
  const current = open;
  if (!current) return;
  clearTimeout(saveTimer);
  await deleteEncounter(current.id);
  const rest = encounters.value.filter((e) => e.id !== current.id);
  encounters.value = rest;
  const next = rest.find((e) => e.campaignId === current.campaignId);
  if (next) {
    encounter.value = next;
    await setCurrentEncounterId(next.id);
  } else {
    const fresh = createEncounter(defaultName([]), current.campaignId);
    show(fresh);
    await saveEncounter(fresh);
    await setCurrentEncounterId(fresh.id);
  }
  infoFor.value = undefined;
  turnHistory.length = 0;
  void refreshEncounterCount();
  offerUndo(ui("dm.removedEncounter", { name: current.name }), async () => {
    await saveEncounter(current);
    void refreshEncounterCount();
    encounters.value = [current, ...encounters.value.filter((e) => e.id !== current.id)];
    encounter.value = current;
    await setCurrentEncounterId(current.id);
  });
}

// ---- Putting creatures in the fight ----

/** `count` creatures of a monster of the rules, numbered when there are several. */
export function addMonsters(entryId: string, count: number, rollHp: boolean) {
  const c = content.value;
  const entry = c?.index.get(entryId);
  if (!c || !entry) return;
  updateEncounter((e) => {
    const names = newNames(
      c.name(entryId),
      e.combatants.map((x) => x.name),
      Math.max(1, Math.min(count, 30)),
    );
    return addCombatants(
      e,
      names.map((name) => monsterCombatant(entry, name, { rollHp })),
    );
  });
  logAdded(c.name(entryId), Math.max(1, Math.min(count, 30)));
}

/** Puts an effect (a spell, a note, a concentration) on a creature. */
export function giveEffect(id: string, effect: Omit<TrackedEffect, "id">) {
  const e = encounter.value;
  const c = e?.combatants.find((x) => x.id === id);
  const seat = e && c ? onlineSeatOf(e, c) : undefined;
  // On a player at the table it is a proposal: it goes on their sheet when they accept, and on the order then.
  if (!c || !seat) return editCombatant(id, (x) => addEffect(x, effect));
  propose(
    seat,
    {
      kind: "effect",
      name: effect.name,
      ...(effect.note && { note: effect.note }),
      ...(effect.rounds && { rounds: effect.rounds }),
      ...(effect.effects && effect.effects.length > 0 && { effects: effect.effects }),
    },
    ui("dm.prop.effect", { name: c.name, effect: effect.name }),
    (accepted) => {
      if (accepted) editCombatant(id, (x) => addEffect(x, { ...effect, onSheet: true }));
    },
  );
}

/** Opens the window that adds creatures, with a fresh running line. */
export function openAdd() {
  addedLog.value = [];
  adding.value = true;
}

export function closeAdd() {
  adding.value = false;
}

/** Adds to the running line of what the window added. */
function logAdded(name: string, count: number) {
  const log = addedLog.value;
  const last = log.find((x) => x.name === name);
  addedLog.value = last
    ? log.map((x) => (x === last ? { ...x, count: x.count + count } : x))
    : [...log, { name, count }];
}

export function addManual(fields: {
  name: string;
  maxHp: number;
  ac: number;
  speed?: number;
  initiativeBonus: number;
}) {
  const name = fields.name.trim() || ui("dm.unnamed");
  updateEncounter((e) => addCombatants(e, [manualCombatant({ ...fields, name })]));
  logAdded(name, 1);
}

/** The numbers of the sheet of a character saved on this device, now. */
async function characterStats(characterId: string) {
  const c = content.value;
  if (!c) return undefined;
  const character = await loadCharacter(characterId);
  if (!character) return undefined;
  const sheet = deriveSheet(character, c.index, houseRules.value);
  const max = sheet.hitPoints.max;
  return {
    name: character.name.trim() || ui("dm.unnamed"),
    hp: currentHp(character.play, max),
    maxHp: max,
    tempHp: character.play.tempHp,
    ac: sheet.armorClass.value,
    ...(sheet.speed !== undefined && { speed: sheet.speed }),
    defenses: sheet.defenses,
    initiativeBonus: sheet.initiative,
  };
}

/** A character saved on this device, with the numbers of its sheet now. */
export async function addCharacter(characterId: string): Promise<boolean> {
  const stats = await characterStats(characterId);
  if (!stats) return false;
  updateEncounter((e) => addCombatants(e, [characterCombatant({ characterId, ...stats })]));
  logAdded(stats.name, 1);
  return true;
}

/** Takes a creature out of the fight; it can be put back where it was for a few seconds. */
export function removeFromFight(id: string) {
  const before = encounter.value;
  const gone = before?.combatants.find((c) => c.id === id);
  if (!before || !gone) return;
  const index = before.combatants.indexOf(gone);
  updateEncounter((e) => removeCombatant(e, id));
  const left = encounter.value;
  if (infoFor.value === id) infoFor.value = undefined;
  if (areaPicks.value[id]) {
    const { [id]: _gone, ...rest } = areaPicks.value;
    areaPicks.value = rest;
  }
  if (environmentFlow.value?.lairId === id) leaveArea();
  offerUndo(ui("dm.removedCombatant", { name: gone.name }), () =>
    putBack(gone, index, before, left),
  );
}

/** The turn and the round come back too, if the fight has not gone on since. */
function putBack(gone: Combatant, index: number, before: Encounter, left: Encounter | undefined) {
  updateEncounter((e) => {
    if (e.combatants.some((c) => c.id === gone.id)) return e;
    const list = [...e.combatants];
    list.splice(Math.min(index, list.length), 0, gone);
    const still = e.id === left?.id && e.turn === left.turn && e.round === left.round;
    return {
      ...e,
      combatants: list,
      ...(still && before.turn === gone.id && { turn: before.turn, round: before.round }),
    };
  });
}

// ---- Turns, with a way back ----

interface TurnStep {
  turn: string | undefined;
  round: number;
  /** The creature whose turn ended, as it was before and after: what ran out or went down with the turn comes back. */
  who: { before: Combatant; after: Combatant } | undefined;
}

/** A creature as it is now, with what the end of its turn took from it put back; what the DM did since stays. */
function withTurnBack(c: Combatant, { before, after }: { before: Combatant; after: Combatant }) {
  const lost = before.conditions.filter(
    (x) => !after.conditions.includes(x) && !c.conditions.includes(x),
  );
  const rounds = { ...c.rounds };
  for (const [id, left] of Object.entries(before.rounds))
    if (
      lost.includes(id) ||
      (after.conditions.includes(id) &&
        c.conditions.includes(id) &&
        c.rounds[id] === after.rounds[id])
    )
      rounds[id] = left;
  // One concentration at a time: the one the DM gave since stays.
  const concentrating = c.effects.some((x) => x.concentration);
  const gone = before.effects.filter(
    (x) =>
      !(x.concentration && concentrating) &&
      !after.effects.some((y) => y.id === x.id) &&
      !c.effects.some((y) => y.id === x.id),
  );
  return {
    ...c,
    conditions: [...c.conditions, ...lost],
    rounds,
    effects: [
      ...c.effects.map((now) => {
        const was = before.effects.find((x) => x.id === now.id);
        const then = after.effects.find((x) => x.id === now.id);
        return was?.rounds !== undefined && then && now.rounds === then.rounds
          ? { ...now, rounds: was.rounds }
          : now;
      }),
      ...gone,
    ],
  };
}

const turnHistory: TurnStep[] = [];
const MAX_HISTORY = 30;

/** What ended with the last turn, for the line under the buttons. */
export const lastTurn = signal<TurnReport["ended"] | undefined>(undefined);

export function advanceTurn() {
  const before = encounter.value;
  if (!before || !isStarted(before)) return;
  const report = nextTurn(before);
  const who = before.combatants.find((c) => c.id === before.turn);
  const after = report.encounter.combatants.find((c) => c.id === before.turn);
  turnHistory.push({
    turn: before.turn,
    round: before.round,
    who: who && after && { before: who, after },
  });
  if (turnHistory.length > MAX_HISTORY) turnHistory.shift();
  rechargeNote.value = undefined;
  lastTurn.value =
    report.ended.conditions.length + report.ended.effects.length > 0 ? report.ended : undefined;
  show(report.encounter);
  scheduleSave();
}

export const canGoBack = () => turnHistory.length > 0;

/** Takes the last turn back: the turn, the round, and what ran out with it. Hit points changed since stay changed. */
export function previousTurn() {
  const step = turnHistory.pop();
  if (!step) return;
  lastTurn.value = undefined;
  rechargeNote.value = undefined;
  updateEncounter((e) => ({
    ...e,
    turn: e.combatants.some((c) => c.id === step.turn) ? step.turn : e.turn,
    round: step.round,
    combatants: e.combatants.map((c) =>
      step.who && c.id === step.who.before.id ? withTurnBack(c, step.who) : c,
    ),
  }));
}

export function resetTurnHistory() {
  turnHistory.length = 0;
  lastTurn.value = undefined;
}

// ---- Rolling initiative for a group of the same kind ----

const GROUP_KEY = "dmGroupInit";

function savedGroup(): boolean {
  try {
    return localStorage.getItem(GROUP_KEY) === "1";
  } catch {
    return false;
  }
}

/** Roll once for the creatures of one kind (the goblins act together) instead of one die each. */
export const groupInitiative = signal(savedGroup());

export function setGroupInitiative(on: boolean) {
  groupInitiative.value = on;
  try {
    localStorage.setItem(GROUP_KEY, on ? "1" : "0");
  } catch {
    // Not remembered: it still holds for this visit.
  }
}

// ---- Damage by kind, and to several creatures at once ----

/** What a creature defends against: its entry's lists (a monster), its sheet's (a character) and its effects. */
export function defensesFor(c: Combatant): DefenseLine[] {
  const entry = c.kind === "monster" && c.source ? content.value?.index.get(c.source) : undefined;
  return defensesOf(c, entry ? innateDefenses(entry.data) : []);
}

/** The conditions a monster is immune to, by slug (`poisoned`). */
export function conditionImmunities(c: Combatant): string[] {
  const entry = c.kind === "monster" && c.source ? content.value?.index.get(c.source) : undefined;
  const list = (entry?.data as { conditionImmunities?: unknown } | undefined)?.conditionImmunities;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
}

/** The area-damage mode: who is hit and how, the amount and the kind. */
export const areaMode = signal(false);
export const areaPicks = signal<Record<string, AreaPick>>({});
export const areaAmount = signal(0);
export const areaType = signal<string | undefined>(undefined);

export function startArea() {
  environmentFlow.value = undefined;
  areaPicks.value = {};
  areaAmount.value = 0;
  areaType.value = undefined;
  areaMode.value = true;
}

export function leaveArea() {
  areaMode.value = false;
  areaPicks.value = {};
  environmentFlow.value = undefined;
}

/** An effect of the lair being applied: who is inside is marked in the table, as for the area damage. */
export interface EnvironmentFlow {
  encounterId: string;
  lairId: string;
  name: string;
  rule: EnvironmentRule;
  /** The saves rolled, by creature. */
  saves: Record<string, { total?: number; passed: boolean }>;
  /** The players at the table who were asked for their save and have not answered, with the request each awaits. */
  asked: Record<string, string>;
  effectId: string;
}

export const environmentFlow = signal<EnvironmentFlow | undefined>(undefined);

export function startEnvironment(lair: Combatant, effect: TrackedEffect) {
  const e = encounter.value;
  if (!e || !effect.environment) return;
  closeRoll();
  infoFor.value = undefined;
  startArea();
  dmSection.value = "encounter";
  environmentFlow.value = {
    encounterId: e.id,
    lairId: lair.id,
    name: effect.name,
    rule: effect.environment,
    saves: {},
    asked: {},
    effectId: effect.id,
  };
}

// Another fight came on screen: what was being applied belonged to the one before.
effect(() => {
  const flow = environmentFlow.value;
  if (flow && encounter.value?.id !== flow.encounterId) leaveArea();
});

/** Whether the players see the effect being applied, as the DM has it now. */
const effectShown = (flow: EnvironmentFlow): boolean =>
  encounter.value?.combatants
    .find((c) => c.id === flow.lairId)
    ?.effects.find((x) => x.id === flow.effectId)?.environment?.shown === true;

/** The relay lets a device send 20 messages a second: many proposals go in small groups. */
function sendInGroups(sends: readonly (() => void)[]) {
  const size = 8;
  sends.forEach((send, i) => {
    if (i < size) send();
    else setTimeout(send, Math.floor(i / size) * 1200);
  });
}

/** Writes down the save of a creature inside, if it is still marked. */
function markSave(id: string, total: number | undefined, passed: boolean) {
  const flow = environmentFlow.value;
  if (!flow || !areaPicks.value[id]) return;
  environmentFlow.value = {
    ...flow,
    saves: { ...flow.saves, [id]: { ...(total !== undefined && { total }), passed } },
  };
  areaPicks.value = { ...areaPicks.value, [id]: passed ? "save" : "fail" };
}

/**
 * Rolls the save of the monsters marked that have not rolled yet, and asks it of the players at the table;
 * the others are marked by hand.
 */
export function rollEnvironmentSaves() {
  const flow = environmentFlow.value;
  const e = encounter.value;
  const save = flow?.rule.save;
  if (!flow || !e || !save) return;
  const inside = e.combatants.filter((c) => areaPicks.value[c.id] && !flow.saves[c.id]);
  const monsters = inside.map((c) => ({
    id: c.id,
    bonus: saveBonus(monsterEntry(c)?.data, save.ability),
    ...saveHindrance(c, save.ability),
  }));
  for (const roll of rollSaves(monsters, save.dc)) markSave(roll.id, roll.total, roll.passed);
  const ability = content.value?.name(`srd51:ability/${save.ability}`) ?? save.ability;
  for (const c of inside) {
    const seat = onlineSeatOf(e, c);
    if (!seat || environmentFlow.value?.asked[c.id]) continue;
    // An answer counts only for the request it answers, and only while that one is still awaited.
    const request = uuid();
    const shown = effectShown(flow);
    const sent = propose(
      seat,
      {
        kind: "roll",
        test: "save",
        ability: save.ability,
        // What the DM keeps hidden keeps its name and its DC.
        ...(shown && { dc: save.dc, from: flow.name }),
      },
      ui("dm.prop.rollSave", { name: c.name, ability }) + ui("dm.prop.dc", { dc: save.dc }),
      (accepted, result) => {
        const now = environmentFlow.value;
        if (now?.asked[c.id] !== request) return;
        const { [c.id]: _answered, ...asked } = now.asked;
        environmentFlow.value = { ...now, asked };
        if (accepted && result !== undefined) markSave(c.id, result, result >= save.dc);
      },
    );
    const now = environmentFlow.value;
    if (sent && now) environmentFlow.value = { ...now, asked: { ...now.asked, [c.id]: request } };
  }
}

/** Rolls the damage of the effect; the amount can be changed before it is dealt. */
export function rollEnvironmentDamage() {
  const dice = environmentFlow.value?.rule.damage?.dice;
  const parsed = dice ? parseDice(dice) : undefined;
  if (parsed) areaAmount.value = Math.max(0, rollExpression(parsed).total);
}

/** Deals the damage and gives the condition to those inside, in one step that can be taken back. */
export function applyEnvironmentFlow() {
  const flow = environmentFlow.value;
  const e = encounter.value;
  if (!flow || !e || flow.encounterId !== e.id) return;
  const { rule } = flow;
  const before = new Map(e.combatants.map((c) => [c.id, c]));
  const out = applyEnvironment(
    e,
    rule,
    areaPicks.value,
    areaAmount.value,
    defensesFor,
    conditionImmunities,
  );
  // A player at the table decides on their own sheet: they get proposals, and nothing changes here until then.
  const seats = new Map(
    e.combatants.flatMap((c) => {
      const seat = areaPicks.value[c.id] ? onlineSeatOf(e, c) : undefined;
      return seat ? [[c.id, seat] as const] : [];
    }),
  );
  updateEncounter(() => ({
    ...out.encounter,
    combatants: out.encounter.combatants.map((c) =>
      seats.has(c.id) ? (before.get(c.id) ?? c) : c,
    ),
  }));
  const shown = effectShown(flow);
  const sends: (() => void)[] = [];
  for (const [id, seat] of seats) {
    const c = before.get(id);
    if (!c) continue;
    const dealt = out.taken.find((t) => t.id === id)?.dealt ?? 0;
    const kind = rule.damage?.type;
    if (dealt > 0)
      sends.push(() =>
        propose(
          seat,
          {
            kind: "damage",
            amount: dealt,
            ...(kind && { type: kind }),
            ...(shown && { from: flow.name }),
          },
          ui("dm.prop.damage", { name: c.name, amount: dealt }) +
            (kind ? ` (${damageName(kind)})` : ""),
        ),
      );
    const condition = rule.condition;
    // Nothing to propose when the condition is already there for as long or longer.
    if (!condition || !out.conditioned.includes(id)) continue;
    const given = giveCondition(c, condition.id, condition.rounds);
    if (
      c.conditions.includes(condition.id) &&
      given.rounds[condition.id] === c.rounds[condition.id]
    )
      continue;
    const name = content.value?.name(condition.id) ?? condition.id;
    sends.push(() =>
      propose(
        seat,
        {
          kind: "condition",
          condition: condition.id,
          name,
          ...(condition.rounds && { rounds: condition.rounds }),
          ...(shown && { from: flow.name }),
        },
        ui("dm.prop.condition", { name: c.name, condition: name }),
        (accepted) => {
          if (accepted) editCombatant(id, (y) => giveCondition(y, condition.id, condition.rounds));
        },
      ),
    );
  }
  sendInGroups(sends);
  const touched = new Set(
    [...out.taken.map((t) => t.id), ...out.conditioned].filter((id) => !seats.has(id)),
  );
  leaveArea();
  // What went to the players as a proposal is theirs to answer: there is nothing to take back here.
  if (touched.size === 0) return;
  offerUndo(ui("dm.env.done", { name: flow.name, n: touched.size }), () => {
    if (encounter.value?.id !== e.id) return;
    updateEncounter((x) => ({
      ...x,
      combatants: x.combatants.map((c) => {
        const was = touched.has(c.id) ? before.get(c.id) : undefined;
        return was
          ? {
              ...c,
              hp: was.hp,
              tempHp: was.tempHp,
              conditions: was.conditions,
              rounds: was.rounds,
            }
          : c;
      }),
    }));
  });
}

/** One tap on a creature: not hit, then hit in full, then half (it saved), then not hit again. */
export function cyclePick(id: string) {
  const { [id]: now, ...rest } = areaPicks.value;
  const flow = environmentFlow.value;
  // Marked by hand, whatever was rolled before counts no more.
  if (flow?.saves[id] || flow?.asked[id]) {
    const { [id]: _rolled, ...saves } = flow.saves;
    const { [id]: _asked, ...asked } = flow.asked;
    environmentFlow.value = { ...flow, saves, asked };
  }
  // With no save to make, a creature is inside or it is not.
  if (flow && !flow.rule.save) {
    areaPicks.value = now === undefined ? { ...rest, [id]: "fail" } : rest;
    return;
  }
  areaPicks.value =
    now === undefined
      ? { ...rest, [id]: "fail" }
      : now === "fail"
        ? { ...rest, [id]: "save" }
        : rest;
}

/** Marks every creature that is not a character as hit in full. */
export function pickCreatures() {
  const e = encounter.value;
  if (!e) return;
  const all = Object.fromEntries(
    e.combatants
      .filter((c) => c.kind !== "character" && !c.lair)
      .map((c) => [c.id, "fail" as const]),
  );
  // While an effect is applied, the ones already marked keep their mark and their save.
  areaPicks.value = environmentFlow.value ? { ...all, ...areaPicks.value } : all;
}

/**
 * Deals damage to everybody marked, each through its own defenses, and offers to take it back.
 * Gives what each creature took.
 */
/** The seat of the player whose character this is, when they are at the table now. */
function onlineSeatOf(e: Encounter, c: Combatant): string | undefined {
  const seat = matchSeats(e.combatants, tableView.value.players).get(c.id);
  return seat && seatOnline(seat) ? seat : undefined;
}

function dealDamage(
  picks: Record<string, AreaPick>,
  amount: number,
  kind: string | undefined,
  from?: string,
): { id: string; dealt: number }[] {
  const e = encounter.value;
  if (!e || amount <= 0 || Object.keys(picks).length === 0) return [];
  const before = new Map(e.combatants.filter((c) => picks[c.id]).map((c) => [c.id, c]));
  const out = areaDamage(e, picks, amount, kind, defensesFor);
  // A player who is at the table takes damage on their own sheet, and only if they accept: the character keeps
  // the hit points it had here, and the card the player sends brings the new ones.
  const asked = new Map(
    out.taken.flatMap((t) => {
      const c = e.combatants.find((x) => x.id === t.id);
      const seat = c && onlineSeatOf(e, c);
      return seat ? [[t.id, seat] as const] : [];
    }),
  );
  updateEncounter(() =>
    asked.size === 0
      ? out.encounter
      : {
          ...out.encounter,
          combatants: out.encounter.combatants.map((c) =>
            asked.has(c.id) ? (e.combatants.find((x) => x.id === c.id) ?? c) : c,
          ),
        },
  );
  for (const [id, seat] of asked) {
    const dealt = out.taken.find((t) => t.id === id)?.dealt ?? 0;
    const name = e.combatants.find((x) => x.id === id)?.name ?? "";
    if (dealt > 0)
      propose(
        seat,
        { kind: "damage", amount: dealt, ...(kind && { type: kind }), ...(from && { from }) },
        ui("dm.prop.damage", { name, amount: dealt }) + (kind ? ` (${damageName(kind)})` : ""),
      );
  }
  // What a player was asked to take is theirs to answer: it is not taken back here.
  for (const id of asked.keys()) before.delete(id);
  if (before.size === 0) return out.taken;
  const key = asked.size > 0 ? "dm.area.doneOthers" : "dm.area.done";
  offerUndo(ui(key, { n: out.taken.length }), () =>
    updateEncounter((x) => ({
      ...x,
      combatants: x.combatants.map((c) => {
        const was = before.get(c.id);
        // A player who came back meanwhile and took it on their sheet: the sheet says it now.
        return was && was.sheetHp === c.sheetHp ? { ...c, hp: was.hp, tempHp: was.tempHp } : c;
      }),
    })),
  );
  return out.taken;
}

/** Deals the area's damage to everybody marked. */
export function applyArea() {
  dealDamage(areaPicks.value, areaAmount.value, areaType.value);
  leaveArea();
}

// ---- Limited abilities, legendary actions, the lair ----

/** What the last roll for a recharge said, under the turn buttons. */
export const rechargeNote = signal<string | undefined>(undefined);

/** The entry of the monster a creature was made from. */
export const monsterEntry = (c: Combatant) =>
  c.kind === "monster" && c.source ? content.value?.index.get(c.source) : undefined;

/** The name of a limited ability of a monster, as its stat block writes it in the language. */
export function abilityName(c: Combatant, def: UseDef): string {
  const text = c.source
    ? content.value?.text(c.source, `${def.list}.${def.number}.name`)
    : undefined;
  return text ?? def.key;
}

/** Rolls the die for a recharge and says what came of it. */
export function rollRechargeFor(id: string, def: UseDef) {
  const c = encounter.value?.combatants.find((x) => x.id === id);
  if (!c) return;
  const out = rollRecharge(c, def);
  editCombatant(id, () => out.creature);
  rechargeNote.value = ui(out.recharged ? "dm.recharged" : "dm.notRecharged", {
    name: abilityName(c, def),
    total: out.total,
  });
}

/** Adds the lair as a creature of its own at initiative 20. */
export function addLair() {
  const name = ui("dm.lairName");
  updateEncounter((e) => addCombatants(e, [lairCombatant(name)]));
  logAdded(name, 1);
}

/** Opens the window that writes an effect of the lair, which is added to the fight when there is none. */
export function addEnvironment() {
  const here = () => encounter.value?.combatants.find((c) => c.lair);
  if (!here()) addLair();
  const lair = here();
  if (!lair) return;
  closeAdd();
  effectFor.value = lair.id;
}

/** The active creature delays its turn until after another; it can be taken back. */
export function delayActive(after: string) {
  const before = encounter.value;
  const active = before?.combatants.find((c) => c.id === before.turn);
  if (!before || !active) return;
  resetTurnHistory();
  updateEncounter((e) => delayTurn(e, after));
  offerUndo(ui("dm.delayed", { name: active.name }), () => updateEncounter(() => before));
}

// ---- Rolling an action of a creature against others ----

/** What an attack roll came to, for each creature it was made against. */
export interface AttackOutcome {
  natural: number;
  bonus: number;
  total: number;
  critical: boolean;
  fumble: boolean;
  results: { id: string; name: string; ac: number; hit: boolean }[];
}

/** The action being rolled: who is picked in the table, the attack and the damage. */
export interface RollFlow {
  attackerId: string;
  attackerName: string;
  action: string;
  /** The bonus of the attack; none when the action has only its damage. */
  bonus?: number;
  damage: DamagePart[];
  step: "attack" | "damage";
  /** The creatures picked in the table: attacked, then the ones the damage goes to. */
  targets: string[];
  attack?: AttackOutcome;
  /** What each damage roll came to, in the order they were rolled. */
  lines: string[];
  /** How many rolls were made, so the box can play the die again, and the total of the last one. */
  rolls: number;
  last?: number;
}

export const rollFlow = signal<RollFlow | undefined>(undefined);

/** Starts rolling an action of a creature: the table is shown to pick who is attacked. */
export function startRoll(attacker: Combatant, action: string, rolls: ActionRolls) {
  infoFor.value = undefined;
  leaveArea();
  rollFlow.value = {
    attackerId: attacker.id,
    attackerName: attacker.name,
    action,
    ...(rolls.attackBonus !== undefined && { bonus: rolls.attackBonus }),
    damage: rolls.damage,
    step: rolls.attackBonus === undefined ? "damage" : "attack",
    targets: [],
    lines: [],
    rolls: 0,
  };
}

export function closeRoll() {
  rollFlow.value = undefined;
}

export function toggleRollTarget(id: string) {
  const flow = rollFlow.value;
  if (!flow || id === flow.attackerId) return;
  rollFlow.value = {
    ...flow,
    targets: flow.targets.includes(id)
      ? flow.targets.filter((x) => x !== id)
      : [...flow.targets, id],
  };
}

/** One d20 for the attack, compared with the armor class of each creature picked; the ones it misses are let go. */
export function rollFlowAttack() {
  const flow = rollFlow.value;
  const e = encounter.value;
  if (!flow || !e || flow.bonus === undefined) return;
  const roll = rollD20(flow.bonus);
  const results = e.combatants
    .filter((c) => flow.targets.includes(c.id))
    .map((c) => {
      const ac = combatantNumbers(c).ac;
      return { id: c.id, name: c.name, ac, hit: attackHits(roll, ac) };
    });
  rollFlow.value = {
    ...flow,
    lines: [],
    rolls: flow.rolls + 1,
    last: roll.total,
    attack: {
      natural: roll.natural,
      bonus: flow.bonus,
      total: roll.total,
      critical: roll.critical,
      fumble: roll.fumble,
      results,
    },
    targets: results.length > 0 ? results.filter((r) => r.hit).map((r) => r.id) : [],
  };
}

export function rollFlowToDamage() {
  const flow = rollFlow.value;
  if (flow) rollFlow.value = { ...flow, step: "damage" };
}

const signedText = (n: number) => (n === 0 ? "" : n > 0 ? ` +${n}` : ` ${n}`);

/**
 * Rolls the damage of one kind once (the dice doubled after a critical hit) and deals it to everybody picked,
 * each through its own defenses. Rolling it is what confirms who was picked.
 */
export function rollFlowDamage(part: DamagePart, shown: (dice: string) => string) {
  const flow = rollFlow.value;
  const e = encounter.value;
  if (!flow || !e) return;
  const dice = flow.attack?.critical ? critMonsterDice(part.dice) : part.dice;
  const parsed = parseDice(dice);
  const rolled = parsed ? rollExpression(parsed) : undefined;
  const total = rolled?.total ?? 0;
  const picks = Object.fromEntries(flow.targets.map((id) => [id, "fail" as const]));
  const attacker = e.combatants.find((c) => c.id === flow.attackerId);
  // The players read who hit them: a name that is kept from them in the order is kept from them here too.
  const from =
    onlineSettings.value.hideNames && attacker?.kind !== "character" && !attacker?.lair
      ? ui("table.unknownCreature")
      : flow.attackerName;
  const taken = dealDamage(picks, total, part.type, from);
  const names = new Map(e.combatants.map((c) => [c.id, c.name]));
  const faces = rolled
    ? ` [${rolled.rolls.map((g) => g.join(", ")).join(" + ")}]${signedText(rolled.modifier)}`
    : "";
  const line = `${shown(dice)}${faces} = ${total}${taken.map((t) => ` · ${names.get(t.id) ?? ""} ${t.dealt}`).join("")}`;
  rollFlow.value = { ...flow, lines: [...flow.lines, line], rolls: flow.rolls + 1, last: total };
}

// ---- Campaigns and their parties ----

/** Changes the open campaign and keeps it. */
function updateCampaign(edit: (c: Campaign) => Campaign) {
  const current = campaign.value;
  if (!current) return;
  const next = edit(current);
  campaign.value = next;
  campaigns.value = campaigns.value.map((c) => (c.id === next.id ? next : c));
  void saveCampaign(next);
}

/** Opens another campaign: its own encounters are the ones shown. */
export async function selectCampaign(id: string) {
  await flush();
  const next = campaigns.value.find((c) => c.id === id);
  if (!next) return;
  infoFor.value = undefined;
  turnHistory.length = 0;
  await openCampaign(next);
}

export async function newCampaign(name: string) {
  const fresh = createCampaign(name.trim() || ui("dm.campaign.default"));
  await saveCampaign(fresh);
  campaigns.value = [fresh, ...campaigns.value];
  await selectCampaign(fresh.id);
}

export const renameOpenCampaign = (name: string) => updateCampaign((c) => renameCampaign(c, name));

/** True while a campaign is being removed: a second tap on the button waits for the first. */
let removingCampaign = false;

/** Removes the open campaign with its encounters; they can all be brought back for a few seconds. */
export async function removeCampaign() {
  const gone = campaign.value;
  if (!gone || removingCampaign) return;
  removingCampaign = true;
  try {
    await dropCampaign(gone);
  } finally {
    removingCampaign = false;
  }
}

async function dropCampaign(gone: Campaign) {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const fights = encounters.value.filter((e) => e.campaignId === gone.id);
  for (const f of fights) await deleteEncounter(f.id);
  await deleteCampaign(gone.id);
  encounters.value = encounters.value.filter((e) => e.campaignId !== gone.id);
  let rest = campaigns.value.filter((c) => c.id !== gone.id);
  if (rest.length === 0) {
    const fresh = createCampaign(ui("dm.campaign.default"));
    await saveCampaign(fresh);
    rest = [fresh];
  }
  campaigns.value = rest;
  infoFor.value = undefined;
  turnHistory.length = 0;
  // The page keeps showing the old encounter until the next campaign has one open: an empty
  // encounter in between would leave the page on "Loading" if opening the next one failed.
  const next = rest[0];
  try {
    if (next) await openCampaign(next);
  } catch (error) {
    console.error("Opening the next campaign failed", error);
  }
  const shown = encounter.value;
  if (next && (!shown || shown.campaignId !== next.id)) {
    campaign.value = next;
    const fresh = createEncounter(defaultName([]), next.id);
    show(fresh);
    void saveEncounter(fresh);
  }
  void refreshEncounterCount();
  offerUndo(ui("dm.campaign.removed", { name: gone.name }), async () => {
    await saveCampaign(gone);
    for (const f of fights) await saveEncounter(f);
    campaigns.value = [gone, ...campaigns.value];
    encounters.value = [...fights, ...encounters.value];
    await openCampaign(gone);
    void refreshEncounterCount();
  });
}

export const addPlayer = () =>
  updateCampaign((c) =>
    addMember(c, newMember({ name: ui("dm.party.newName", { n: c.party.length + 1 }), speed: 30 })),
  );

/** A player taken from a character of this device: their numbers now, and a link to the sheet. */
export async function addPlayerFromCharacter(characterId: string) {
  const stats = await characterStats(characterId);
  if (!stats) return;
  updateCampaign((c) =>
    addMember(
      c,
      newMember({
        name: stats.name,
        maxHp: stats.maxHp,
        ac: stats.ac,
        ...(stats.speed !== undefined && { speed: stats.speed }),
        initiativeBonus: stats.initiativeBonus,
        characterId,
      }),
    ),
  );
}

export const changePlayer = (id: string, change: (m: PartyMember) => PartyMember) =>
  updateCampaign((c) => changeMember(c, id, change));

export const removePlayer = (id: string) => updateCampaign((c) => removeMember(c, id));

/** What stands for a player in the table: the character they were taken from, or their own id. */
const sourceOf = (m: PartyMember) => m.characterId ?? m.id;

/** The players of the open campaign that are not in the open encounter yet. */
export function missingPlayers(): PartyMember[] {
  const inside = new Set(
    (encounter.value?.combatants ?? []).flatMap((c) =>
      c.kind === "character" && c.source ? [c.source] : [],
    ),
  );
  return (campaign.value?.party ?? []).filter((m) => !inside.has(sourceOf(m)));
}

/** Puts players of the party in the open encounter, at the numbers the party gives (a linked sheet adds its defenses). */
export async function addPlayersToFight(ids: readonly string[]) {
  const party = (campaign.value?.party ?? []).filter((m) => ids.includes(m.id));
  const made: Combatant[] = [];
  for (const m of party) {
    const live = m.characterId ? await characterStats(m.characterId) : undefined;
    made.push(
      characterCombatant({
        characterId: sourceOf(m),
        name: m.name,
        hp: m.maxHp,
        maxHp: m.maxHp,
        tempHp: 0,
        ac: m.ac,
        ...(m.speed !== undefined && { speed: m.speed }),
        ...(live?.defenses && { defenses: live.defenses }),
        initiativeBonus: m.initiativeBonus,
      }),
    );
  }
  updateEncounter((e) => {
    const inside = new Set(e.combatants.flatMap((c) => (c.source ? [c.source] : [])));
    return addCombatants(
      e,
      made.filter((c) => !c.source || !inside.has(c.source)),
    );
  });
  for (const m of party) logAdded(m.name, 1);
  applyAllCards();
  partyPrompt.value = false;
  if (startAfterParty.value) beginFight();
}

/** Closes the window that asks who joins; a fight that was being started goes on without the ones left out. */
export function closePartyPrompt() {
  if (!partyPrompt.value) return;
  partyPrompt.value = false;
  if (startAfterParty.value) beginFight();
}

/** Asks which players of the party join the open encounter, if some are missing. */
export function offerParty() {
  if (missingPlayers().length > 0) {
    startAfterParty.value = false;
    partyPrompt.value = true;
  }
}

/** The seats the DM is waiting on for an initiative, while the fight is held back to hear them. */
export const initiativeWait = signal<string[] | undefined>(undefined);
let waitTimer: ReturnType<typeof setTimeout> | undefined;
/** The fight each player was asked the initiative for. */
const askedFor = new Map<string, string>();
/** The fight that is being held back. */
let waitFor: string | undefined;
/** How long the start waits for the players' initiative before going on without it. */
const WAIT_MS = 30_000;

// Another fight was opened while the players were asked: its Start is not waiting for anybody.
effect(() => {
  const open = encounter.value?.id;
  if (initiativeWait.peek() === undefined || open === waitFor) return;
  clearTimeout(waitTimer);
  initiativeWait.value = undefined;
});

/** Really starts the fight: the first turn goes to whoever is first in the order now. */
export function startNow() {
  clearTimeout(waitTimer);
  initiativeWait.value = undefined;
  resetTurnHistory();
  updateEncounter(startCombat);
}

/** The players at the table, here now, whose character has no initiative yet. */
function seatsToAsk(e: Encounter): string[] {
  const players = tableView.value.players;
  const seats = matchSeats(e.combatants, players);
  return e.combatants.flatMap((c) => {
    const seat = seats.get(c.id);
    return seat && c.initiative === undefined && players.find((p) => p.seat === seat)?.online
      ? [seat]
      : [];
  });
}

function beginFight() {
  startAfterParty.value = false;
  const e = encounter.value;
  const seats = e && tableOnline() && onlineSettings.value.askInitiative ? seatsToAsk(e) : [];
  if (!e || seats.length === 0) return startNow();
  // The players at the table are asked by themselves; the fight starts when they have all answered, or after a while.
  askInitiative(seats);
  askedFor.clear();
  for (const seat of seats) askedFor.set(seat, e.id);
  waitFor = e.id;
  initiativeWait.value = seats;
  clearTimeout(waitTimer);
  waitTimer = setTimeout(() => {
    if (initiativeWait.value && encounter.value?.id === waitFor) startNow();
  }, WAIT_MS);
}

// A player's answer goes into the order, and the last one awaited starts the fight.
onInitiative((seat, value) => {
  const e = encounter.value;
  if (!e) return;
  const id = [...matchSeats(e.combatants, tableView.value.players)].find(
    ([, s]) => s === seat,
  )?.[0];
  if (!id) return;
  const wait = initiativeWait.value;
  const awaited = wait?.includes(seat) && waitFor === e.id;
  // After the wait it only fills a place still empty: the DM may have written it, and the fight goes on with that.
  const empty = e.combatants.find((c) => c.id === id)?.initiative === undefined;
  if (!awaited && !(empty && askedFor.get(seat) === e.id)) return;
  editCombatant(id, (c) => ({ ...c, initiative: value }));
  if (!wait?.includes(seat) || waitFor !== e.id) return;
  const rest = wait.filter((s) => s !== seat);
  if (rest.length === 0) startNow();
  else initiativeWait.value = rest;
});

/** The player of the party each seat of a table is, so that a name being typed or a player taken out is known again. */
interface SeatMember {
  /** The id in the party, which may be gone from it: the DM took the player out. */
  member: string;
  /** The name on the last card, in lower case. */
  name: string;
  /** The player was put in the party by their card, so a name still being written changes there too. */
  made: boolean;
  /** Names (in lower case) of who the DM took out of the party: their cards do not bring them back. */
  out?: string[];
}

/** The names of a character that has none yet, in every language: they say nothing of who the player is. */
export const DEFAULT_NAMES = ["player", "giocatore", "joueur", "spieler", "jugador"];

/** How many tables are remembered (the last ones). */
const MAX_TABLES = 5;
const SEATS_KEY = "dmSeatMembers";

/** The seats of each table, the last table first. */
function seatTables(): { code: string; seats: Record<string, SeatMember> }[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SEATS_KEY) ?? "null");
    if (Array.isArray(raw))
      return raw.filter((t) => t?.code && t.seats && typeof t.seats === "object");
  } catch {
    // Nothing that can be read was kept.
  }
  return [];
}

const seatMembers = (): Record<string, SeatMember> =>
  seatTables().find((t) => t.code === tableCode.peek())?.seats ?? {};

function keepSeatMember(seat: string, entry: SeatMember) {
  const code = tableCode.peek();
  if (!code) return;
  try {
    const table = { code, seats: { ...seatMembers(), [seat]: entry } };
    const others = seatTables().filter((t) => t.code !== code);
    localStorage.setItem(SEATS_KEY, JSON.stringify([table, ...others].slice(0, MAX_TABLES)));
  } catch {
    // Without storage the name alone says who a player is.
  }
}

/**
 * A player who comes to the table and is not in the party yet takes a place there, made from their own card (the
 * same name means the same player). The fight that starts afterwards asks about the party as usual and finds them.
 */
function ensureInParty(seat: string, card: PlayerCard) {
  const camp = campaign.value;
  const key = card.name.trim().toLocaleLowerCase();
  // Only someone who is here: a seat left behind by a player who went away makes nobody.
  if (!camp || !key || !tableView.value.players.some((p) => p.seat === seat && p.online)) return;
  if (DEFAULT_NAMES.includes(key)) return;
  const nameOf = (m: { name: string }) => m.name.trim().toLocaleLowerCase();
  const before = seatMembers()[seat];
  if (before?.name === key) return;
  const known = before && camp.party.find((m) => m.id === before.member);
  const out = [...new Set([...(before?.out ?? []), ...(before && !known ? [before.name] : [])])];
  const keep = (entry: SeatMember) =>
    keepSeatMember(seat, { ...entry, ...(out.length > 0 && { out }) });
  const same = camp.party.find((m) => nameOf(m) === key);
  if (same) {
    keep({ member: same.id, name: key, made: same.id === before?.member && before.made });
    return;
  }
  if (before && out.includes(key)) {
    keep({ ...before, name: key });
    return;
  }
  // The name is being written (one is the start of the other): the same player, not another one.
  const writing = before && (key.startsWith(before.name) || before.name.startsWith(key));
  if (writing && known && before.made && nameOf(known) === before.name) {
    keep({ ...before, name: key });
    const name = card.name.trim();
    changePlayer(known.id, (m) => ({ ...m, name }));
    for (const c of encounter.value?.combatants ?? [])
      if (c.kind === "character" && c.source === known.id && nameOf(c) === before.name)
        editCombatant(c.id, (x) => ({ ...x, name }));
    return;
  }
  const made = newMember({
    name: card.name.trim(),
    maxHp: card.maxHp,
    ac: card.ac,
    ...(card.speed !== undefined && { speed: card.speed }),
    initiativeBonus: card.initiativeBonus ?? 0,
  });
  updateCampaign((c) => addMember(c, made));
  if (campaign.value?.party.some((m) => m.id === made.id))
    keep({ member: made.id, name: key, made: true });
}

// What a player's card says of their character's numbers goes into the order, so the DM sees them as they are.
function applyCard(seat: string, card: PlayerCard) {
  const e = encounter.value;
  if (!e) return;
  const id = [...matchSeats(e.combatants, tableView.value.players)].find(
    ([, s]) => s === seat,
  )?.[0];
  const c = e.combatants.find((x) => x.id === id);
  if (!c) return;
  const here = seatOnline(seat);
  // The card of someone who is away is an old one: what the DM wrote since is newer.
  if (!here && c.sheetHp !== undefined) return;
  if (here && damageOwed(c, card) > 0) {
    if (!asking.has(c.id)) askSoon(c.id);
    return;
  }
  takeCard(c, card);
}

/** Puts the numbers of a card on the character. */
function takeCard(c: Combatant, card: PlayerCard) {
  const sheetHp = total(card);
  const same =
    c.hp === card.hp &&
    c.maxHp === card.maxHp &&
    c.tempHp === card.tempHp &&
    c.ac === card.ac &&
    c.sheetHp === sheetHp &&
    (card.speed === undefined || c.speed === card.speed);
  if (same) return;
  editCombatant(c.id, (x) => ({
    ...x,
    hp: card.hp,
    maxHp: card.maxHp,
    tempHp: card.tempHp,
    ac: card.ac,
    sheetHp,
    ...(card.speed !== undefined && { speed: card.speed }),
  }));
}

onCard((seat, card) => {
  ensureInParty(seat, card);
  applyCard(seat, card);
});

/** The numbers every player at the table last sent, put on their characters (when they have just joined the fight). */
function applyAllCards() {
  for (const p of tableView.value.players) if (p.card) applyCard(p.seat, p.card);
}

/**
 * Puts a condition on a creature, or takes it off. On a player at the table the condition is a proposal: it
 * goes on the character when they accept (taking it off is the DM's own note: the player's sheet is theirs).
 */
export function toggleConditionOf(c: Combatant, conditionId: string, rounds?: number) {
  const e = encounter.value;
  const seat = e && !c.conditions.includes(conditionId) ? onlineSeatOf(e, c) : undefined;
  if (!seat) {
    editCombatant(c.id, (y) => toggleCondition(y, conditionId));
    if (rounds) editCombatant(c.id, (y) => setConditionRounds(y, conditionId, rounds));
    return;
  }
  const name = content.value?.name(conditionId) ?? conditionId;
  propose(
    seat,
    { kind: "condition", condition: conditionId, name, ...(rounds && { rounds }) },
    ui("dm.prop.condition", { name: c.name, condition: name }),
    (accepted) => {
      if (accepted)
        editCombatant(c.id, (y) =>
          setConditionRounds(
            y.conditions.includes(conditionId) ? y : toggleCondition(y, conditionId),
            conditionId,
            rounds,
          ),
        );
    },
  );
}

/** Whether this creature is a player at the table now, who therefore takes what is proposed by accepting it. */
export function isPlayerHere(c: Combatant): boolean {
  const e = encounter.value;
  return Boolean(e && onlineSeatOf(e, c));
}

// The players see the fight as it is: the order, whose turn, how hurt the creatures look.
effect(() => {
  const e = encounter.value;
  const players = tableView.value.players;
  const hide = onlineSettings.value;
  // While another campaign opens, the fight of the one before is still here for a moment.
  if (e && (!e.campaignId || e.campaignId === campaign.value?.id))
    publishTracker(
      trackerViewOf(e, players, {
        order: hide.hideOrder,
        bands: hide.hideBands,
        ...(hide.hideNames && { names: ui("table.unknownCreature") }),
      }),
    );
});

/** Starts the fight; players of the party that are not in it yet are asked about first. */
export function startFight() {
  if (missingPlayers().length > 0) {
    startAfterParty.value = true;
    partyPrompt.value = true;
    return;
  }
  beginFight();
}

/** Ends the fight (no round, no turn); it can be taken back for a few seconds. */
export function endFight() {
  const before = encounter.value;
  if (!before) return;
  resetTurnHistory();
  updateEncounter(endCombat);
  offerUndo(ui("dm.endDone"), () => updateEncounter(() => before));
}

// ---- Checks and saves of a creature ----

/**
 * A check or a saving throw of a creature: a d20 with its bonus, in the way of rolling chosen with the dice
 * (advantage, disadvantage), into the history of rolls. Unlike the player's rolls, nothing of the character
 * open on this device counts (its exhaustion, its Bless).
 */
export function rollForCreature(label: string, bonus: number) {
  const parts = d20Parts(rollD20(bonus, rollMode.value));
  addLog({ label, ...fromParts(parts), parts });
}
