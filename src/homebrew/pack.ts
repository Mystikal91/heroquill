import { PACK_FORMAT_VERSION } from "../storage/packFormat";
import type { UserPackRecord } from "../storage/packs";

/** The same pack under another id: everything in it that names one of its own entries names the new one. */
export function packUnderId(record: UserPackRecord, id: string): UserPackRecord {
  const own = new RegExp(
    `(?<![A-Za-z0-9-])${record.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(?=[a-z]+/)`,
    "g",
  );
  const copy = JSON.parse(JSON.stringify(record).replace(own, `${id}:`)) as UserPackRecord;
  return {
    ...copy,
    id,
    pack: { ...copy.pack, manifest: { ...copy.pack.manifest, id } },
  };
}

/**
 * A new homebrew pack with nothing in it yet. `lang` is the language its texts will be written in:
 * the language of the app for a person writing, English by default.
 */
export function newHomebrewPack(name: string, now = Date.now(), lang = "en"): UserPackRecord {
  const id = `hb${now.toString(36)}`;
  return {
    id,
    name: name.trim() || "My homebrew",
    origin: "homebrew",
    addedAt: now,
    lang,
    formatVersion: PACK_FORMAT_VERSION,
    pack: {
      manifest: {
        id,
        ruleset: "custom",
        version: "1",
        license: "Homebrew content written by its author",
        attribution: "Homebrew content written by the user.",
      },
      entries: [],
    },
    strings: {},
  };
}
