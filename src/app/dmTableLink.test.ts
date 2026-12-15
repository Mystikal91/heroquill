// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { combatantNumbers } from "../engine/combatantNumbers";
import { characterCombatant, hurt, manualCombatant, readEncounter } from "../engine/encounter";
import type { LinkOptions } from "../relay/client";
import type { ClientMessage, PlayerCard, ServerMessage } from "../relay/protocol";

/** Every line opened to the relay, with what was sent on it. */
const lines = vi.hoisted(() => [] as { options: unknown; sent: unknown[]; open: boolean }[]);

vi.mock("../relay/client", () => ({
  connectRelay: (options: unknown) => {
    const line = { options, sent: [] as unknown[], open: true };
    lines.push(line);
    return {
      send: (msg: unknown) => {
        if (line.open) line.sent.push(msg);
        return line.open;
      },
      close: () => {
        line.open = false;
      },
      state: () => (line.open ? "online" : "ended"),
    };
  },
}));

import { dbGet, dbPut } from "../storage/db";
import {
  DEFAULT_NAMES,
  addPlayersToFight,
  advanceTurn,
  applyArea,
  areaAmount,
  areaPicks,
  campaign,
  changeHp,
  changePlayer,
  closePartyPrompt,
  editCombatant,
  encounter,
  giveEffect,
  initiativeWait,
  liveIds,
  loadDm,
  newCampaign,
  newEncounter,
  previousTurn,
  removePlayer,
  rollFlow,
  rollFlowDamage,
  selectCampaign,
  selectEncounter,
  startFight,
  startNow,
  updateEncounter,
} from "./dm";
import { onlineSettings } from "./dmSettings";
import { closeTable, openTable, switchTable, tableCode, tableExpired } from "./table";
import { takeUndo, undoOffer } from "./undo";

const dmLine = () =>
  lines[lines.length - 1] as { options: LinkOptions; sent: ClientMessage[]; open: boolean };
const hear = (msg: ServerMessage) => dmLine().options.onMessage(msg);
const CARD: PlayerCard = { name: "Aria", hp: 30, maxHp: 30, tempHp: 0, ac: 15, conditions: [] };
const aria = () => {
  const c = encounter.value?.combatants.find((x) => x.name === "Aria");
  if (!c) throw new Error("not in the fight");
  return c;
};
const hit = (n: number) => changeHp(aria().id, (c) => hurt(c, n));
const proposals = () =>
  dmLine().sent.flatMap((m) => (m.t === "propose" ? [{ ...m.proposal, id: m.id }] : []));

const sentOn = (n: number) => (lines[n]?.sent ?? []) as ClientMessage[];

describe("what the DM's screen sends to the players", () => {
  let first = "";
  const settings = onlineSettings.value;
  afterEach(() => {
    onlineSettings.value = settings;
  });

  beforeAll(async () => {
    await loadDm();
    first = campaign.value?.id ?? "";
    const aria = characterCombatant({
      characterId: "a",
      name: "Aria",
      hp: 30,
      maxHp: 30,
      tempHp: 0,
      ac: 15,
      initiativeBonus: 0,
    });
    const lich = manualCombatant({ name: "Lich", maxHp: 100, ac: 17 });
    updateEncounter((e) => ({ ...e, round: 1, turn: lich.id, combatants: [aria, lich] }));
    await openTable(first);
    (lines[0]?.options as LinkOptions).onMessage({
      t: "welcome",
      v: 1,
      role: "dm",
      players: [{ seat: "p1", name: "Aria", online: true }],
      dmOnline: true,
    });
    rollFlow.value = {
      attackerId: lich.id,
      attackerName: "Lich",
      action: "Touch",
      damage: [],
      step: "damage",
      targets: [aria.id],
      lines: [],
      rolls: 0,
    };
  });

  it("keeps the name of a hidden creature out of the damage", () => {
    onlineSettings.value = { ...settings, hideNames: true };
    rollFlowDamage({ dice: "1d6+3", type: "cold" }, (d) => d);
    const asked = sentOn(0).filter((m) => m.t === "propose");
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked)).not.toContain("Lich");
    onlineSettings.value = settings;
    rollFlowDamage({ dice: "1d6+3", type: "cold" }, (d) => d);
    expect(JSON.stringify(sentOn(0))).toContain('"from":"Lich"');
  });

  describe("the hit points of a player", () => {
    beforeEach(() => {
      dmLine().sent.length = 0;
      hear({ t: "presence", seat: "p1", name: "Aria", online: true });
      hear({ t: "card", seat: "p1", card: CARD });
      dmLine().sent.length = 0;
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.advanceTimersByTime(1000);
      vi.useRealTimers();
    });

    it("are asked of a player who comes back, for what the DM took off meanwhile", () => {
      hear({ t: "presence", seat: "p1", name: "Aria", online: false });
      hit(10);
      vi.advanceTimersByTime(5000);
      // The DM's line drops and comes back: the old card of who is away changes nothing.
      hear({
        t: "welcome",
        v: 1,
        role: "dm",
        players: [{ seat: "p1", name: "Aria", online: false, card: CARD }],
        dmOnline: true,
      });
      expect(aria().hp).toBe(20);
      expect(proposals()).toEqual([]);
      hear({ t: "presence", seat: "p1", name: "Aria", online: true });
      hear({ t: "card", seat: "p1", card: CARD });
      vi.advanceTimersByTime(5000);
      expect(proposals()).toMatchObject([{ kind: "damage", amount: 10 }]);
      hear({ t: "card", seat: "p1", card: { ...CARD, hp: 20 } });
      vi.advanceTimersByTime(5000);
      expect(proposals()).toHaveLength(1);
      expect(aria().hp).toBe(20);
    });

    it("are not asked of another character the player opened meanwhile, but of the one when it is back", () => {
      hear({ t: "presence", seat: "p1", name: "Aria", online: false });
      hit(10);
      hear({ t: "presence", seat: "p1", name: "Aria", online: true });
      hear({ t: "card", seat: "p1", card: CARD });
      hear({ t: "card", seat: "p1", card: { ...CARD, name: "Borin" } });
      vi.advanceTimersByTime(5000);
      expect(proposals()).toEqual([]);
      expect(aria().hp).toBe(20);
      hear({ t: "card", seat: "p1", card: CARD });
      vi.advanceTimersByTime(5000);
      expect(proposals()).toMatchObject([{ kind: "damage", amount: 10 }]);
    });

    it("stay while others join the fight, and are not asked when the player wrote them down", async () => {
      hear({ t: "presence", seat: "p1", name: "Aria", online: false });
      hit(10);
      await addPlayersToFight([]);
      expect(aria().hp).toBe(20);
      hear({ t: "presence", seat: "p1", name: "Aria", online: true });
      hear({ t: "card", seat: "p1", card: { ...CARD, hp: 20 } });
      vi.advanceTimersByTime(5000);
      expect(proposals()).toEqual([]);
      expect(readEncounter(encounter.value)?.combatants[0]?.sheetHp).toBe(20);
    });

    it("are asked after the line of the DM dropped", () => {
      hit(1);
      dmLine().open = false;
      dmLine().options.onState("retrying");
      hit(3);
      vi.advanceTimersByTime(5000);
      dmLine().open = true;
      dmLine().options.onState("online");
      hear({
        t: "welcome",
        v: 1,
        role: "dm",
        players: [{ seat: "p1", name: "Aria", online: true, card: CARD }],
        dmOnline: true,
      });
      vi.advanceTimersByTime(5000);
      expect(proposals()).toMatchObject([{ kind: "damage", amount: 4 }]);
      expect(aria().hp).toBe(30);
    });

    it("are asked of a player who is here, a run of steps as one, whatever card comes meanwhile", () => {
      hit(5);
      hear({ t: "card", seat: "p1", card: { ...CARD, conditions: ["Prone"] } });
      hit(1);
      expect(proposals()).toEqual([]);
      vi.advanceTimersByTime(2000);
      expect(proposals()).toMatchObject([{ kind: "damage", amount: 6 }]);
      expect(aria().hp).toBe(30);
    });

    it("stay as their sheet says when the DM takes back the damage of an area", async () => {
      const lich = encounter.value?.combatants.find((c) => c.name === "Lich");
      areaPicks.value = { [aria().id]: "fail", [lich?.id ?? ""]: "fail" };
      areaAmount.value = 10;
      applyArea();
      const hpOf = () => encounter.value?.combatants.map((c) => c.hp);
      expect(proposals()).toMatchObject([{ kind: "damage", amount: 10 }]);
      const whole = lich?.hp ?? 0;
      hear({ t: "answer", seat: "p1", id: proposals()[0]?.id ?? "", accepted: true });
      hear({ t: "card", seat: "p1", card: { ...CARD, hp: 20 } });
      expect(hpOf()).toEqual([20, whole - 10]);
      await takeUndo();
      expect(hpOf()).toEqual([20, whole]);
      // With only players inside there is nothing to take back.
      hear({ t: "card", seat: "p1", card: CARD });
      areaPicks.value = { [aria().id]: "fail" };
      undoOffer.value = undefined;
      applyArea();
      expect(undoOffer.value).toBeUndefined();
    });

    it("are not asked when the DM takes the change back", async () => {
      hit(5);
      await takeUndo();
      vi.advanceTimersByTime(5000);
      expect(proposals()).toEqual([]);
      expect(aria().hp).toBe(30);
    });
  });

  it("counts an effect the player accepted once", () => {
    hear({ t: "presence", seat: "p1", name: "Aria", online: true });
    hear({ t: "card", seat: "p1", card: CARD });
    dmLine().sent.length = 0;
    giveEffect(aria().id, {
      name: "Shield of Faith",
      effects: [{ type: "modifier", target: "ac", value: 2 }],
    });
    const id = proposals()[0]?.id ?? "";
    hear({ t: "answer", seat: "p1", id, accepted: true });
    hear({ t: "card", seat: "p1", card: { ...CARD, ac: 17 } });
    expect(aria().effects).toHaveLength(1);
    expect(combatantNumbers(aria()).ac).toBe(17);
    expect(readEncounter(encounter.value)?.combatants[0]?.effects[0]?.onSheet).toBe(true);
    hear({ t: "card", seat: "p1", card: CARD });
  });

  it("does not give the numbers of one character to another of the same player", () => {
    hear({ t: "card", seat: "p1", card: { ...CARD, name: "Borin", hp: 3, maxHp: 8, ac: 10 } });
    expect(aria()).toMatchObject({ hp: 30, maxHp: 30, ac: 15 });
    hear({ t: "card", seat: "p1", card: CARD });
  });

  it("sends a run of changes to the fight as few messages, the last included", async () => {
    await new Promise((r) => setTimeout(r, 800));
    vi.useFakeTimers();
    dmLine().sent.length = 0;

    for (let n = 1; n <= 30; n++)
      updateEncounter((e) => ({
        ...e,
        combatants: e.combatants.map((c) =>
          c.name.startsWith("Lich") ? { ...c, name: `Lich ${n}` } : c,
        ),
      }));
    vi.advanceTimersByTime(1000);
    const views = dmLine().sent.filter((m) => m.t === "tracker");
    expect(views).toHaveLength(2);
    expect(JSON.stringify(views[1])).toContain("Lich 30");

    vi.useRealTimers();
  });

  it("keeps the way back to the room unless the room is gone", async () => {
    const saved = () => dbGet("meta", `table:${first}`);
    dmLine().options.onState("ended", "too-fast");
    await new Promise((r) => setTimeout(r, 20));
    expect(await saved()).toBeDefined();
    dmLine().options.onState("online");
  });

  it("does not call the table closed when the room could not hear it", async () => {
    dmLine().open = false;
    expect(await closeTable(first)).toBe(false);
    expect(await dbGet("meta", `table:${first}`)).toBeDefined();
    expect(tableCode.value).toBeDefined();
    dmLine().open = true;
    // A dead line that still looks alive: the room does not answer.
    vi.useFakeTimers();
    const closing = closeTable(first);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await closing).toBe(false);
    vi.useRealTimers();
    expect(await dbGet("meta", `table:${first}`)).toBeDefined();
  });

  describe("the initiative of a player", () => {
    const start = () => {
      hear({ t: "presence", seat: "p1", name: "Aria", online: true });
      updateEncounter((e) => ({
        ...e,
        round: 0,
        turn: undefined,
        combatants: e.combatants.map((c) => ({ ...c, initiative: undefined })),
      }));
      onlineSettings.value = { ...settings, askInitiative: true };
      startFight();
      closePartyPrompt();
      expect(initiativeWait.value).toEqual(["p1"]);
    };
    const say = (value: number) => hear({ t: "initiative", seat: "p1", value });

    it("counts while it is awaited, and later only where the DM wrote none", () => {
      start();
      say(9);
      expect(aria().initiative).toBe(9);
      expect(encounter.value?.round).toBe(1);
      start();
      startNow();
      editCombatant(aria().id, (c) => ({ ...c, initiative: 14 }));
      say(20);
      expect(aria().initiative).toBe(14);
      editCombatant(aria().id, (c) => ({ ...c, initiative: undefined }));
      say(20);
      expect(aria().initiative).toBe(20);
    });

    it("is no longer awaited when the DM opens another fight", async () => {
      const id = encounter.value?.id ?? "";
      start();
      await newEncounter();
      closePartyPrompt();
      expect(initiativeWait.value).toBeUndefined();
      await selectEncounter(id);
      expect(initiativeWait.value).toBeUndefined();
    });
  });

  describe("going back a turn", () => {
    it("puts back what ran out, and keeps what the DM did since", () => {
      const id = aria().id;
      updateEncounter((e) => ({ ...e, round: 1, turn: id }));
      editCombatant(id, (c) => ({
        ...c,
        conditions: ["stunned", "poisoned"],
        rounds: { stunned: 1, poisoned: 3 },
        effects: [
          { id: "bless", name: "Bless", rounds: 1 },
          { id: "bane", name: "Bane", rounds: 5 },
        ],
      }));
      advanceTurn();
      expect(aria()).toMatchObject({ conditions: ["poisoned"], rounds: { poisoned: 2 } });
      editCombatant(id, (c) => ({
        ...c,
        conditions: [...c.conditions, "prone"],
        effects: [...c.effects, { id: "haste", name: "Haste", rounds: 9 }],
      }));
      previousTurn();
      expect(encounter.value?.turn).toBe(id);
      expect([...aria().conditions].sort()).toEqual(["poisoned", "prone", "stunned"]);
      expect(aria().rounds).toEqual({ stunned: 1, poisoned: 3 });
      expect(Object.fromEntries(aria().effects.map((x) => [x.id, x.rounds]))).toEqual({
        bless: 1,
        bane: 5,
        haste: 9,
      });
    });

    it("does not bring back a concentration beside another", () => {
      const id = aria().id;
      updateEncounter((e) => ({ ...e, round: 1, turn: id }));
      const spell = (name: string, rounds: number) => ({
        id: name,
        name,
        rounds,
        concentration: true,
      });
      editCombatant(id, (c) => ({ ...c, effects: [spell("Bless", 1)] }));
      advanceTurn();
      editCombatant(id, (c) => ({ ...c, effects: [spell("Haste", 9)] }));
      previousTurn();
      expect(aria().effects.map((x) => x.name)).toEqual(["Haste"]);
    });

    it("does not bring back what the DM took off since, nor rounds written since", () => {
      const id = aria().id;
      updateEncounter((e) => ({ ...e, round: 1, turn: id }));
      editCombatant(id, (c) => ({
        ...c,
        conditions: ["prone", "poisoned"],
        rounds: { poisoned: 3 },
        effects: [{ id: "bane", name: "Bane", rounds: 5 }],
      }));
      advanceTurn();
      editCombatant(id, (c) => ({
        ...c,
        conditions: ["poisoned"],
        rounds: { poisoned: 8 },
        effects: [],
      }));
      previousTurn();
      expect(aria().conditions).toEqual(["poisoned"]);
      expect(aria().rounds).toEqual({ poisoned: 8 });
      expect(aria().effects).toEqual([]);
    });
  });

  describe("the party and the players who come to the table", () => {
    const names = () => campaign.value?.party.map((m) => m.name) ?? [];
    const come = (seat: string, name: string) => {
      hear({ t: "presence", seat, name, online: true });
      hear({ t: "card", seat, card: { ...CARD, name } });
    };

    it("follows a name while it is written, in the party and in the fight", async () => {
      come("p7", "Ul");
      const id = campaign.value?.party.find((m) => m.name === "Ul")?.id ?? "";
      await addPlayersToFight([id]);
      come("p7", "Ulric");
      expect(names()).toContain("Ulric");
      expect(names()).not.toContain("Ul");
      expect(encounter.value?.combatants.map((c) => c.name)).toContain("Ulric");
      // Another character is another player.
      come("p7", "Zed");
      expect(names()).toEqual(expect.arrayContaining(["Ulric", "Zed"]));
    });

    it("does not bring back a player the DM took out", () => {
      come("p8", "Cael");
      const id = campaign.value?.party.find((m) => m.name === "Cael")?.id ?? "";
      removePlayer(id);
      come("p8", "Cael");
      hear({ t: "card", seat: "p8", card: { ...CARD, name: "Cael", hp: 3 } });
      expect(names()).not.toContain("Cael");
      // Another name is another matter, and going back to the first is not.
      come("p8", "Caelum");
      expect(names()).toContain("Caelum");
      come("p8", "Cael");
      expect(names()).not.toContain("Cael");
    });

    it("makes nobody of a character without a name, in any language", () => {
      for (const lang of ["en", "it", "fr", "de", "es"]) {
        const file = readFileSync(`locales/${lang}/ui.json`, "utf8");
        const name = JSON.parse(file)["table.defaultName"] as string;
        expect(DEFAULT_NAMES).toContain(name.toLocaleLowerCase());
        come("p10", name);
        expect(names()).not.toContain(name);
      }
      come("p10", "Finn");
      expect(names()).toContain("Finn");
    });

    it("leaves alone the name the DM gave", () => {
      come("p9", "Dara");
      const id = campaign.value?.party.find((m) => m.name === "Dara")?.id ?? "";
      changePlayer(id, (m) => ({ ...m, name: "Dara the Bold" }));
      come("p9", "Dara");
      expect(names()).toContain("Dara the Bold");
      expect(names()).not.toContain("Dara");
    });
  });

  it("marks the characters whose player is at the table", () => {
    hear({ t: "presence", seat: "p1", name: "Aria", online: true });
    expect([...liveIds.value]).toEqual([aria().id]);
    hear({ t: "presence", seat: "p1", name: "Aria", online: false });
    expect([...liveIds.value]).toEqual([]);
  });

  it("takes the numbers of the players here when a fight is opened again", async () => {
    const id = encounter.value?.id ?? "";
    hear({ t: "presence", seat: "p1", name: "Aria", online: true });
    hear({ t: "card", seat: "p1", card: CARD });
    await newEncounter();
    closePartyPrompt();
    hear({ t: "card", seat: "p1", card: { ...CARD, hp: 11 } });
    await selectEncounter(id);
    expect(aria().hp).toBe(11);
  });

  it("does not show the fight of another campaign to the players of this one", async () => {
    await newCampaign("Second");
    const second = campaign.value?.id ?? "";
    updateEncounter((e) => ({
      ...e,
      round: 1,
      combatants: [manualCombatant({ name: "Secret dragon", maxHp: 9, ac: 9 })],
    }));
    expect(encounter.value?.campaignId).toBe(second);
    await selectCampaign(first);
    await vi.waitFor(() => expect(lines).toHaveLength(2));
    await selectCampaign(second);
    for (let n = 0; n < lines.length; n++)
      expect(JSON.stringify(sentOn(n))).not.toContain("Secret dragon");
  });

  it("says that the last table expired, until a new one is opened", async () => {
    const opened = lines.length;
    const old = { code: "ABCDEF", secret: "s", touched: Date.now() - 13 * 3_600_000 };
    await dbPut("meta", old, "table:away");
    await switchTable("away");
    expect(tableExpired.value).toBe(true);
    await switchTable("never");
    expect(tableExpired.value).toBe(false);
    await switchTable("away");
    expect(tableExpired.value).toBe(true);
    expect(lines).toHaveLength(opened);
    await openTable("away");
    expect(tableExpired.value).toBe(false);
    expect(tableCode.value).not.toBe("ABCDEF");
  });
});
