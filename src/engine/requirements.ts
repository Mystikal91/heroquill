import type { Effect } from "../data/schema";

/**
 * Evaluates a requirement written the way Aurora writes them: commas mean "and", `||` (or `|`)
 * means "or", brackets group, and `!` negates a word or a whole group, so `!(A||B)` holds when
 * neither is held. A word is held when `isHeld` says so.
 */
export function evaluateRequirements(
  requirements: string,
  isHeld: (word: string, negated: boolean) => boolean,
): boolean {
  const text = requirements.trim();
  if (!text) return true;
  let at = 0;
  const skip = () => {
    while (text[at] === " ") at++;
  };
  // `negated`: the word sits under an odd number of `!`, so the requirement asks for it not to be held.
  const term = (negated: boolean): boolean => {
    skip();
    if (text[at] === "!") {
      at++;
      return !term(!negated);
    }
    if (text[at] === "(") {
      at++;
      const inside = or(negated);
      skip();
      if (text[at] === ")") at++;
      return inside;
    }
    // A condition on a number of the sheet, `[str:13]`, is one word up to its closing bracket.
    const word = /^(?:\[[^\]]*\]|[^,()|!&]+)/.exec(text.slice(at));
    if (!word) {
      at++; // a stray character: skip it rather than loop
      return true;
    }
    at += word[0].length;
    return isHeld(word[0].trim(), negated);
  };
  const and = (negated: boolean): boolean => {
    let value = term(negated);
    skip();
    // Aurora writes "and" as a comma or as `&&`.
    while (text[at] === "," || text[at] === "&") {
      at += text.startsWith("&&", at) ? 2 : 1;
      const next = term(negated);
      value = value && next;
      skip();
    }
    return value;
  };
  const or = (negated: boolean): boolean => {
    let value = and(negated);
    skip();
    while (text[at] === "|") {
      at += text.startsWith("||", at) ? 2 : 1;
      const next = and(negated);
      value = value || next;
      skip();
    }
    return value;
  };
  return or(false);
}

/**
 * The effects as they stand when nothing is held yet: gated ones count when their requirement
 * holds with nothing. For showing what an entry gives before any choice is made.
 */
export function plainEffects(effects: Effect[], held: ReadonlySet<string> = new Set()): Effect[] {
  return effects.flatMap((e) =>
    e.type !== "when"
      ? [e]
      : evaluateRequirements(e.requires, (word) => held.has(word))
        ? plainEffects(e.effects, held)
        : [],
  );
}

/** The flags an entry sets by itself, with its own id: what it holds before anything else is known. */
export function heldBy(id: string, effects: Effect[]): Set<string> {
  const held = new Set([id]);
  const visit = (list: Effect[]) => {
    for (const e of list) {
      if (e.type === "flag") held.add(e.id);
      else if (e.type === "when") visit(e.effects);
    }
  };
  visit(effects);
  return held;
}

/** The words of a requirement, without the operators: what it asks to be held or not. */
export function requirementWords(requirements: string): string[] {
  const words: string[] = [];
  evaluateRequirements(requirements, (word) => {
    words.push(word);
    return false;
  });
  return words;
}

/**
 * The words a requirement asks to be held, without those it asks not to be held: in
 * `(A,!B)||C` they are A and C. What can be missing is only one of these.
 */
export function wantedWords(requirements: string): string[] {
  const words: string[] = [];
  evaluateRequirements(requirements, (word, negated) => {
    if (!negated) words.push(word);
    return false;
  });
  return words;
}
