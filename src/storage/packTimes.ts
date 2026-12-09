import { dbGet, dbPut } from "./db";

/** When each homebrew pack was last changed on this device or where it came from (by id, in milliseconds). */
export type PackTimes = Record<string, number>;

const KEY = "packTimes";

export const loadPackTimes = async (): Promise<PackTimes> =>
  (await dbGet<PackTimes>("meta", KEY)) ?? {};

/** One write at a time: two that overlap would lose one of the dates. */
let writing: Promise<unknown> = Promise.resolve();

/** Notes when a pack changed; with no date (a file that does not say) the one it had is forgotten. */
export function notePackTime(id: string, at: number | undefined): Promise<void> {
  const write = async () => {
    const { [id]: _old, ...rest } = await loadPackTimes();
    await dbPut("meta", at === undefined ? rest : { ...rest, [id]: at }, KEY);
  };
  const done = writing.then(write, write);
  writing = done.catch(() => undefined);
  return done;
}
