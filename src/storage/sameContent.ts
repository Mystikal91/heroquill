/** A value with the keys of its objects in order, so that the same content gives the same text. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return Array.from(value, ordered);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, inner]) => [key, ordered(inner)]),
  );
}

/**
 * Whether two documents say the same, whatever the order their keys were written in (reading a character
 * puts them in the order of the schema, editing it adds them at the end).
 */
export const sameContent = (a: unknown, b: unknown): boolean =>
  JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
