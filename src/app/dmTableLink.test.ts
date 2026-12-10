// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { characterCombatant, manualCombatant } from "../engine/encounter";
import type { LinkOptions } from "../relay/client";
import type { ClientMessage } from "../relay/protocol";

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

import {
  campaign,
  encounter,
  loadDm,
  newCampaign,
  rollFlow,
  rollFlowDamage,
  selectCampaign,
  updateEncounter,
} from "./dm";
import { onlineSettings } from "./dmSettings";
import { openTable } from "./table";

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
});
