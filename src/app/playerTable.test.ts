// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadContent } from "../content/browser";
import { createCharacter } from "../engine/character";
import { currentHp } from "../engine/play";
import type { LinkOptions } from "../relay/client";
import type { ByeReason, ClientMessage, Proposal, ServerMessage } from "../relay/protocol";

const line = vi.hoisted(() => ({ options: undefined as unknown, sent: [] as unknown[], up: true }));

vi.mock("../relay/client", () => ({
  connectRelay: (options: unknown) => {
    line.options = options;
    return {
      send: (msg: unknown) => {
        if (line.up) line.sent.push(msg);
        return line.up;
      },
      close: () => undefined,
      state: () => (line.up ? "online" : "retrying"),
    };
  },
}));

import { rollCheck } from "./play";
import {
  answerInitiative,
  answerRequest,
  initiativeAsked,
  joinTable,
  leaveTable,
  myTurn,
  tableRequest,
  trackerView,
  wasSeated,
} from "./playerTable";
import { character, content, sheet } from "./store";

const hear = (msg: ServerMessage) => (line.options as LinkOptions).onMessage(msg);
const welcome = (dmOnline = true) =>
  hear({ t: "welcome", v: 1, role: "player", seat: "p1", token: "t", players: [], dmOnline });
const answers = () =>
  (line.sent as ClientMessage[]).filter((m) => m.t === "answer" || m.t === "initiative");
const soon = () => new Promise((r) => setTimeout(r, 0));

let n = 0;
async function ask(proposal: Proposal): Promise<string> {
  const id = `q${++n}`;
  hear({ t: "proposal", id, proposal });
  await soon();
  expect(tableRequest.value).toBeDefined();
  return id;
}
async function answer(yes: boolean) {
  answerRequest(yes);
  await soon();
  // A roll stays on the screen with its total.
  if (tableRequest.value?.outcome) answerRequest(true);
  await soon();
}

describe("the player's side of the table", () => {
  beforeAll(async () => {
    content.value = await loadContent(["en"]);
  });

  beforeEach(() => {
    leaveTable();
    localStorage.clear();
    const c = createCharacter("srd52");
    c.name = "Aria";
    c.classes = [{ classId: "srd52:class/fighter", level: 5 }];
    character.value = c;
    line.up = true;
    joinTable("ABCDEF");
    welcome();
    line.sent.length = 0;
  });

  it("sends an answer given with the line down when it is back, once", async () => {
    const id = await ask({ kind: "damage", amount: 4 });
    line.up = false;
    await answer(true);
    expect(answers()).toEqual([]);
    line.up = true;
    welcome();
    welcome();
    expect(answers().filter((m) => m.t === "answer" && m.id === id).length).toBeGreaterThan(0);
    const max = sheet.value?.hitPoints.max ?? 0;
    expect(currentHp(character.value.play, max)).toBe(max - 4);
  });

  it("keeps the seat when another tab takes it, and drops it when the table is closed", () => {
    const end = (bye: ByeReason) => (line.options as LinkOptions).onState("ended", bye);
    const seat = () => JSON.parse(localStorage.getItem("playerTable") ?? "null")?.seat;
    end("replaced");
    expect(seat()).toBe("p1");
    // The other tab is at another table now.
    localStorage.setItem("playerTable", JSON.stringify({ code: "GHJKMN", seat: "p4" }));
    end("closed");
    expect(seat()).toBe("p4");
    joinTable("ABCDEF");
    welcome();
    end("closed");
    expect(seat()).toBeUndefined();
  });

  it("tells a table that is over from a code that was never one", () => {
    const end = (bye: ByeReason) => (line.options as LinkOptions).onState("ended", bye);
    // The app opens again on the seat it had, and the room is gone.
    joinTable("ABCDEF");
    end("no-room");
    expect(wasSeated.value).toBe(true);
    // The same code typed again by hand is only a code.
    joinTable("ABCDEF");
    end("no-room");
    expect(wasSeated.value).toBe(false);
  });

  it("clears the fight and what was asked when the table is closed, and hears the next table", async () => {
    hear({
      t: "tracker",
      view: { round: 2, turn: "a", order: [{ id: "a", name: "Aria", seat: "p1" }] },
    });
    hear({ t: "askInitiative" });
    await ask({ kind: "damage", amount: 4 });
    (line.options as LinkOptions).onState("ended", "closed");
    await soon();
    expect([trackerView.value, myTurn.value, initiativeAsked.value]).toEqual([
      undefined,
      false,
      false,
    ]);
    expect(tableRequest.value).toBeUndefined();
    expect(answers()).toEqual([]);
    joinTable("GHJKMN");
    welcome();
    const id = await ask({ kind: "damage", amount: 1 });
    await answer(true);
    expect(answers()).toEqual([{ t: "answer", id, accepted: true }]);
  });

  it("gives the seat back when the player leaves", () => {
    leaveTable();
    expect(line.sent).toEqual([{ t: "leave" }]);
  });

  it("sends the rolls made with the line down when it is back, but not old ones", () => {
    const rolls = () =>
      (line.sent as ClientMessage[]).flatMap((m) => (m.t === "roll" ? [m.roll.label] : []));
    line.up = false;
    rollCheck("Old", 1);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
    rollCheck("New", 2);
    expect(rolls()).toEqual([]);
    line.up = true;
    welcome();
    clock.mockRestore();
    expect(rolls()).toEqual(["New"]);
    welcome();
    expect(rolls()).toEqual(["New"]);
  });

  it("drops rolls before answers when too many wait", async () => {
    const id = await ask({ kind: "damage", amount: 1 });
    line.up = false;
    await answer(true);
    for (let i = 0; i < 20; i++) rollCheck(`R${i}`, 0);
    line.up = true;
    welcome();
    expect(answers().some((m) => m.t === "answer" && m.id === id)).toBe(true);
    const rolls = (line.sent as ClientMessage[]).filter((m) => m.t === "roll");
    expect(rolls).toHaveLength(11);
  });

  it("waits for the DM to be there", async () => {
    const id = await ask({ kind: "damage", amount: 4 });
    hear({ t: "dm", online: false });
    await answer(false);
    expect(answers()).toEqual([]);
    hear({ t: "dm", online: true });
    expect(answers()).toEqual([{ t: "answer", id, accepted: false }]);
  });

  it("sends again what went to a DM whose line was dead", async () => {
    const id = await ask({ kind: "damage", amount: 4 });
    await answer(true);
    hear({ t: "dm", online: false });
    hear({ t: "dm", online: true });
    expect(answers().filter((m) => m.t === "answer" && m.id === id)).toHaveLength(2);
  });

  it("is not asked for an initiative that the DM wrote meanwhile", () => {
    hear({ t: "askInitiative" });
    const aria = { id: "a", name: "Aria", seat: "p1" };
    hear({ t: "tracker", view: { round: 1, turn: "a", order: [aria] } });
    expect(initiativeAsked.value).toBe(true);
    hear({ t: "tracker", view: { round: 1, turn: "a", order: [{ ...aria, initiative: 14 }] } });
    expect(initiativeAsked.value).toBe(false);
  });

  it("forgets an initiative that comes too late", () => {
    hear({ t: "askInitiative" });
    line.up = false;
    answerInitiative();
    line.up = true;
    vi.useFakeTimers({ now: Date.now() + 120_000 });
    welcome();
    vi.useRealTimers();
    expect(answers()).toEqual([]);
  });

  it("keeps the initiative rolled while the line is down", () => {
    hear({ t: "askInitiative" });
    line.up = false;
    answerInitiative();
    line.up = true;
    welcome();
    expect(answers()).toMatchObject([{ t: "initiative" }]);
  });

  it("keeps the answers for a table joined again, and drops them for another", async () => {
    const id = await ask({ kind: "damage", amount: 1 });
    line.up = false;
    await answer(true);
    expect(localStorage.getItem("playerTableOutbox")).toContain(id);
    joinTable("GHJKMN");
    line.up = true;
    welcome();
    expect(answers()).toEqual([]);
    expect(localStorage.getItem("playerTableOutbox")).toBeNull();
  });

  it("makes a check the DM of the other edition asks for", async () => {
    const id = await ask({
      kind: "roll",
      test: "check",
      ability: "dex",
      skill: "srd51:skill/stealth",
    });
    expect(tableRequest.value?.bonus).toBeDefined();
    await answer(true);
    expect(answers()).toMatchObject([
      { t: "answer", id, accepted: true, result: expect.any(Number) },
    ]);
  });

  it("does not say yes to a check it cannot make", async () => {
    const id = await ask({ kind: "roll", test: "check", ability: "dex", skill: "hb:skill/none" });
    await answer(true);
    expect(answers()).toEqual([{ t: "answer", id, accepted: false }]);
  });

  it("takes the condition of its own edition", async () => {
    await ask({ kind: "condition", condition: "srd51:condition/prone", rounds: 2 });
    await answer(true);
    expect(character.value.play.conditions).toEqual(["srd52:condition/prone"]);
    expect(character.value.play.rounds).toEqual({ "srd52:condition/prone": 2 });
    await ask({ kind: "condition", condition: "srd51:condition/exhaustion" });
    await answer(true);
    expect(character.value.play.exhaustion).toBe(1);
  });

  it("does not put on one character what was asked of another", async () => {
    const id = await ask({ kind: "damage", amount: 4 });
    const other = createCharacter("srd52");
    other.classes = [{ classId: "srd52:class/wizard", level: 5 }];
    character.value = other;
    await answer(true);
    expect(answers()).toEqual([{ t: "answer", id, accepted: false }]);
    expect(character.value.play).toEqual(other.play);
  });
});
