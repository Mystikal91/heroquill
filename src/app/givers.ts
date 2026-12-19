import type { Effect, Entry } from "../data/schema";

type Index = ReadonlyMap<string, Entry>;

/** The kinds of entry that hand out traits and features: what a trait with no class of its own belongs to. */
const GIVERS = new Set(["species", "subspecies", "background", "feat", "class", "subclass"]);

const holdersByIndex = new WeakMap<object, Map<string, string[]>>();

/** For each trait or feature, the ids of the entries whose effects give it or, for a trait, offer it in a choice. */
function holdersOf(index: Index): Map<string, string[]> {
  const known = holdersByIndex.get(index);
  if (known) return known;
  const map = new Map<string, string[]>();
  const add = (owner: string, id: string) => {
    const list = map.get(id);
    if (!list) map.set(id, [owner]);
    else if (!list.includes(owner)) list.push(owner);
  };
  const walk = (owner: string, effects: readonly Effect[]) => {
    for (const effect of effects) {
      if (effect.type === "when") walk(owner, effect.effects);
      else if (effect.type === "trait") add(owner, effect.id);
      else if (effect.type === "choice" && effect.grants === "trait")
        for (const id of effect.from ?? []) add(owner, id);
    }
  };
  for (const entry of index.values())
    if (GIVERS.has(entry.kind) || entry.kind === "trait" || entry.kind === "feature")
      walk(entry.id, entry.effects);
  holdersByIndex.set(index, map);
  return map;
}

/**
 * The ids of the entries that a trait or a feature belongs to: the species or the feat that gives it or offers it
 * (the "Wisdom" of Telekinetic). A trait that holds it is looked through, up to what gives that one: the option of a
 * kender's Taunt is the Kender's. A holder that nothing gives (a dark gift) stands for itself. A feat belongs to nothing:
 * anyone can take it, whatever background or invocation also gives it.
 */
export function giversOf(index: Index, id: string): string[] {
  if (index.get(id)?.kind === "feat") return [];
  const holders = holdersOf(index);
  const found = new Set<string>();
  const seen = new Set([id]);
  const climb = (of: string) => {
    for (const holder of holders.get(of) ?? []) {
      if (seen.has(holder)) continue;
      seen.add(holder);
      if (index.get(holder)?.kind === "trait" && holders.has(holder)) climb(holder);
      else found.add(holder);
    }
  };
  climb(id);
  return [...found];
}
