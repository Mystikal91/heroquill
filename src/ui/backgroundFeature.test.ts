import { describe, expect, it } from "vitest";
import type { Content } from "../content/browser";
import { backgroundFeature } from "./backgroundFeature";

const data: Record<string, Record<string, unknown>> = {
  "p:option/variant": { backgroundVariant: "p:background/noble" },
  "p:option/other": { backgroundFeature: true, background: "p:background/noble" },
};
const texts: Record<string, string> = {
  "p:background/noble.featureName": "Privilege",
  "p:background/sailor.featureName": "Passage",
  "p:option/variant.featureName": "Retainers",
  "p:option/other.desc": "Words",
};
const content = {
  index: new Map(Object.entries(data).map(([id, d]) => [id, { id, data: d }])),
  text: (id: string, field: string) => texts[`${id}.${field}`],
  name: (id: string) => id,
} as unknown as Content;

const nameFor = (background: string, ...options: string[]) =>
  backgroundFeature({ options, choices: { background } }, content).name;

describe("the feature of a background", () => {
  it("is its own, or the variant's, or the one taken in its place", () => {
    const noble = "p:background/noble";
    expect(nameFor(noble)).toBe("Privilege");
    expect(nameFor(noble, "p:option/variant")).toBe("Retainers");
    expect(nameFor(noble, "p:option/variant", "p:option/other")).toBe("p:option/other");
  });

  it("ignores what belongs to another background", () => {
    expect(nameFor("p:background/sailor", "p:option/variant", "p:option/other")).toBe("Passage");
  });
});
