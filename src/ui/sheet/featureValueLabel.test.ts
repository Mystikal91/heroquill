// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { featureValueLabel } from "./parts";

describe("the label of a number a feature shows", () => {
  it("shows the size of a die as a die, and other numbers as they are", () => {
    expect(featureValueLabel({ name: "rogue:psionic power:dice size", value: "8" })).toBe(
      "Rogue psionic power dice size: d8",
    );
    expect(featureValueLabel({ name: "psionic power:dice:size", value: "6" })).toBe(
      "Psionic power dice size: d6",
    );
    expect(featureValueLabel({ name: "wrath of the sea:size", value: "10" })).toBe(
      "Wrath of the sea size: 10",
    );
  });
});
