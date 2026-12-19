// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { expect, it } from "vitest";
import { rollDamage, rollLog } from "./play";

it("records the plain number of an unarmed strike as damage", () => {
  expect(rollDamage("Unarmed", "1+3")).toBe(true);
  expect(rollLog.value[0]).toMatchObject({ label: "Unarmed", total: 4 });
  expect(rollDamage("Unarmed", "1-2")).toBe(true);
  expect(rollLog.value[0]?.total).toBe(0);
  expect(rollDamage("Club", "1d4+2")).toBe(true);
  expect(rollLog.value[0]?.total).toBeGreaterThanOrEqual(3);
  const before = rollLog.value.length;
  expect(rollDamage("Net", "see text")).toBe(false);
  expect(rollLog.value).toHaveLength(before);
});
