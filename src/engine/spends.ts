import type { SpendPool } from "../data/schema";
import type { PlayState } from "./character";
import type { SourcedEffect } from "./choices";
import { resourceLeft, setResourceUsed } from "./play";
import type { ClassResource } from "./resources";
import { countedBy } from "./uses";

/** What a feature takes from a pool of the class when it is used, and which counter that is. */
export interface Spend {
  /** The entry (feature, trait, feat) that is used. */
  entry: string;
  pool: SpendPool | undefined;
  /** The reserve of the pack it takes from, when it is not a pool of a class. */
  reserve?: string;
  /** The entry whose uses it takes, when it is neither a pool of a class nor a reserve. */
  from?: string;
  /** How many points or uses it takes. */
  cost: number;
  /** The counter of the character it takes them from (`ClassResource.id`). */
  resource: string;
  /**
   * The feature's own counter, when it counts too: `first` takes one of its uses while any is left and the
   * cost only after, `too` takes one of its uses and the cost each time.
   */
  own?: { mode: "first" | "too"; resource: string };
}

/**
 * The pool each feature spends from. The counter is the one of the class that gives the feature
 * (a cleric and a paladin each have their own Channel Divinity), or else the first of that kind; a
 * feature whose pool the character does not have gives nothing.
 */
export function deriveSpends(
  sourced: SourcedEffect[],
  resources: ClassResource[],
  classOf: (entry: string) => string | undefined,
): Record<string, Spend> {
  const found: Record<string, Spend> = {};
  for (const { effect, source } of sourced) {
    if (effect.type !== "spends" || found[source]) continue;
    // What a 2014 book takes from the ki of a monk, a 2024 monk takes from the Focus Points.
    const pool =
      effect.pool === "ki" && !resources.some((r) => r.kind === "ki") ? "focus" : effect.pool;
    const ofKind = effect.entry
      ? resources.filter((r) => r.entry === effect.entry && r.spell === undefined)
      : effect.reserve
        ? resources.filter((r) => r.reserve === effect.reserve)
        : resources.filter((r) => r.kind === pool);
    const own = classOf(source);
    const resource = ofKind.find((r) => r.classId === own) ?? ofKind[0];
    if (!resource) continue;
    // Its own counter: without one (taken away in the sheet) it only spends from the pool.
    const mine = effect.own ? countedBy(resources, source) : undefined;
    found[source] = {
      entry: source,
      pool: effect.entry ? undefined : pool,
      ...(effect.entry && { from: effect.entry }),
      ...(effect.reserve && { reserve: effect.reserve }),
      cost: effect.cost ?? 1,
      resource: resource.id,
      ...(effect.own &&
        mine &&
        mine.id !== resource.id && { own: { mode: effect.own, resource: mine.id } }),
    };
  }
  return found;
}

/** How many uses or points a counter has left; 0 for a counter the character does not have. */
function leftIn(play: PlayState, resources: ClassResource[], id: string): number {
  const r = resources.find((x) => x.id === id);
  return r ? resourceLeft(play, r.id, r.max) : 0;
}

/** Whether the next use takes one of the feature's own uses instead of the cost (`own: "first"`). */
export function spendsOwnFirst(play: PlayState, spend: Spend, resources: ClassResource[]): boolean {
  return spend.own?.mode === "first" && leftIn(play, resources, spend.own.resource) > 0;
}

/** Whether the counters hold enough for one use of the feature. */
export function canSpend(play: PlayState, spend: Spend, resources: ClassResource[]): boolean {
  if (spendsOwnFirst(play, spend, resources)) return true;
  if (spend.own?.mode === "too" && leftIn(play, resources, spend.own.resource) < 1) return false;
  return leftIn(play, resources, spend.resource) >= spend.cost;
}

/** Takes the cost of one use from the counters; nothing changes when they do not hold enough. */
export function spendPool(play: PlayState, spend: Spend, resources: ClassResource[]): PlayState {
  if (!canSpend(play, spend, resources)) return play;
  const take = (p: PlayState, id: string, n: number) => {
    const r = resources.find((x) => x.id === id);
    return r ? setResourceUsed(p, r.id, (p.resourcesUsed?.[r.id] ?? 0) + n, r.max) : p;
  };
  const own = spend.own;
  if (own && spendsOwnFirst(play, spend, resources)) return take(play, own.resource, 1);
  const paid = take(play, spend.resource, spend.cost);
  return own?.mode === "too" ? take(paid, own.resource, 1) : paid;
}
