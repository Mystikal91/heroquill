import type { Content } from "../content/browser";
import type { Character } from "../engine/character";

/**
 * The feature a background gives: its own, or the optional one the character took in its place
 * (an option whose data says `backgroundFeature`, switched on in the optional rules), or the one of the
 * variant of the background that is switched on (a `featureName` of that option). An option that names a
 * background (`data.background`, `data.backgroundVariant`) counts only with it.
 */
export function backgroundFeature(
  ch: Pick<Character, "options" | "choices">,
  c: Content,
): { name: string | undefined; text: string | undefined } {
  const background = ch.choices.background;
  const options = ch.options ?? [];
  const chosen = options.find((id) => {
    const data = c.index.get(id)?.data;
    if (data?.backgroundFeature !== true || !c.text(id, "desc")) return false;
    return data.background === undefined || data.background === background;
  });
  if (chosen) return { name: c.name(chosen), text: c.text(chosen, "desc") };
  const variant = options.find(
    (id) => c.index.get(id)?.data.backgroundVariant === background && c.text(id, "featureName"),
  );
  if (background && variant)
    return { name: c.text(variant, "featureName"), text: c.text(variant, "featureDesc") };
  return {
    name: background ? c.text(background, "featureName") : undefined,
    text: background ? c.text(background, "featureDesc") : undefined,
  };
}

/**
 * The feat a 2024 background gives (its Origin feat): the first feat its effects give, with its name
 * and text. Nothing for a background that gives none (every 2014 one).
 */
export function originFeat(
  ch: Pick<Character, "choices">,
  c: Content,
): { name: string; text: string | undefined } | undefined {
  const background = ch.choices.background;
  const given = (background ? c.index.get(background)?.effects : undefined)?.find(
    (e): e is Extract<typeof e, { type: "trait" }> =>
      e.type === "trait" && c.index.get(e.id)?.kind === "feat",
  );
  const id = given?.id;
  if (!id) return undefined;
  return { name: c.name(id), text: c.text(id, "desc") };
}

/** Whether an entry of the kind `option` is an optional feature in place of a background's own. */
export const isBackgroundFeatureOption = (id: string, c: Content): boolean =>
  c.index.get(id)?.data.backgroundFeature === true;
