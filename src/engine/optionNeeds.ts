import type { Entry } from "../data/schema";
import type { PendingChoice } from "./choices";
import { evaluateRequirements, wantedWords } from "./requirements";
import { type Warning, warn } from "./warnings";

/** `[level:9]`: the word that asks for a level of the class (of the character, for a feat). */
const LEVEL_WORD = /^\[level:(\d+)\]$/;
/** `[str:13]`: the word that asks for a minimum score. */
const SCORE_WORD = /^\[(str|dex|con|int|wis|cha):(\d+)\]$/;

/** What the character has when an option is checked: the level, the scores and everything held. */
export interface NeedState {
  level: number;
  /** Ids of the features, traits, spells, class and subclass the character has, and the flags set. */
  held: ReadonlySet<string>;
  /** The ability scores by id (`str`...). Without them a score minimum is not checked. */
  scores?: Readonly<Record<string, number>>;
}

/** One thing an option asks for that can be told: a level, a minimum score, or an entry. */
export type NeedWord = { level: number } | { ability: string; minimum: number } | { id: string };

/** What one option of a choice asks for, and whether the character has it. */
export interface OptionNeed {
  /** The requirement as an expression: `[level:9],srd51:feature/pact-of-the-blade`. */
  expression: string;
  met: boolean;
}

/**
 * What an option (an eldritch invocation, a feat) asks of the character, as one expression. The
 * SRD writes it as a list in `data.prerequisites` (`level`, `feature`, `spell`, or a minimum
 * `ability` score), Aurora in the `requirements` of the element, which the importer keeps as
 * `data.requires`. Empty when it asks for nothing.
 */
export function needsOf(entry: Entry | undefined): string {
  const data = entry?.data as { requires?: unknown; prerequisites?: unknown } | undefined;
  if (!data) return "";
  // Aurora's own words say all of it, the score minimums included.
  if (typeof data.requires === "string" && data.requires.trim()) return data.requires.trim();
  const parts: string[] = [];
  if (Array.isArray(data.prerequisites)) {
    for (const need of data.prerequisites as {
      type?: string;
      level?: unknown;
      feature?: unknown;
      spell?: unknown;
      ability?: unknown;
      minimum?: unknown;
    }[]) {
      if (need.type === "level" && typeof need.level === "number")
        parts.push(`[level:${need.level}]`);
      else if (need.type === "feature" && typeof need.feature === "string")
        parts.push(need.feature);
      else if (need.type === "spell" && typeof need.spell === "string") parts.push(need.spell);
      else if (typeof need.ability === "string" && typeof need.minimum === "number")
        parts.push(`[${need.ability}:${need.minimum}]`);
    }
  }
  return parts.join(",");
}

/** Whether the character holds what the expression asks for. */
export function needsMet(expression: string, state: NeedState): boolean {
  return evaluateRequirements(expression, (word) => {
    const level = LEVEL_WORD.exec(word);
    if (level) return state.level >= Number(level[1]);
    const score = SCORE_WORD.exec(word);
    if (score) return state.scores ? (state.scores[score[1] ?? ""] ?? 0) >= Number(score[2]) : true;
    // Any other condition written in brackets (`[type:spell]`) is not one of these.
    if (word.startsWith("[")) return true;
    return state.held.has(word);
  });
}

/**
 * The words of the expression that can be shown: levels, minimum scores and entries the app knows, of those it asks to
 * be held (a word it asks not to be held, `!B`, is never something to get).
 * Words that are not an entry the app has (the 2024 twin of a feature, which is not imported) are
 * left out, since the person could never hold them.
 */
export function needWords(expression: string, knows: (id: string) => boolean): NeedWord[] {
  const seen = new Set<string>();
  const out: NeedWord[] = [];
  for (const word of wantedWords(expression)) {
    if (seen.has(word)) continue;
    seen.add(word);
    const level = LEVEL_WORD.exec(word);
    const score = SCORE_WORD.exec(word);
    if (level) out.push({ level: Number(level[1]) });
    else if (score) out.push({ ability: score[1] ?? "", minimum: Number(score[2]) });
    else if (!word.startsWith("[") && knows(word)) out.push({ id: word });
  }
  return out;
}

/**
 * Whether the character has what an option asks for, and what is missing that can be told. An
 * expression that fails only on words the app does not know (a flag of the book, the 2024 twin of
 * a feature) counts as met: the person could never fix it, so it must not shut an option.
 */
export function checkNeeds(
  expression: string,
  state: NeedState,
  knows: (id: string) => boolean,
): { met: boolean; missing: NeedWord[] } {
  if (needsMet(expression, state)) return { met: true, missing: [] };
  const missing = needWords(expression, knows).filter((w) => {
    if ("level" in w) return state.level < w.level;
    if ("ability" in w) return state.scores ? (state.scores[w.ability] ?? 0) < w.minimum : false;
    return !state.held.has(w.id);
  });
  return { met: missing.length === 0, missing };
}

/** A minimum score an expression asks for and the character does not have. */
export interface ScoreNeed {
  ability: string;
  minimum: number;
}

/**
 * What an expression asks of the ability scores, when they fall short. `either` when any one of the scores in `needs`
 * would do (Grappler 2024: Strength or Dexterity 13); otherwise every score in `needs` is wanted. Undefined when the
 * scores are enough. The other words in brackets (a level) are taken as they should be: they are checked elsewhere.
 * An entry or a flag counts as `held` says, so that what can stand in for the scores (Aurora's
 * `||ID_WOTC_PHB_GRANTS_FEAT_UNLOCKER`) counts only when the character has it; without `held` it counts as met.
 */
export function unmetScores(
  expression: string,
  scores: Readonly<Record<string, number>>,
  held?: (word: string) => boolean,
): { either: boolean; needs: ScoreNeed[] } | undefined {
  const holds = (granted?: string) =>
    evaluateRequirements(expression, (word, negated) => {
      const score = SCORE_WORD.exec(word);
      if (score) return word === granted || (scores[score[1] ?? ""] ?? 0) >= Number(score[2]);
      // Taken as it should be: held, or not held where the expression asks for it not to be. A word under `!` is an
      // exclusion (not the other edition's twin of the feat), never something that stands in for the scores.
      if (word.startsWith("[") || !held || negated) return !negated;
      return held(word);
    });
  if (holds()) return undefined;
  const missing = [...new Set(wantedWords(expression))].flatMap((word) => {
    const score = SCORE_WORD.exec(word);
    if (!score || (scores[score[1] ?? ""] ?? 0) >= Number(score[2])) return [];
    return [{ word, ability: score[1] ?? "", minimum: Number(score[2]) }];
  });
  const plain = (list: typeof missing) =>
    list.map(({ ability, minimum }) => ({ ability, minimum }));
  // The scores each of which, reached alone, would be enough.
  const alone = missing.filter((m) => holds(m.word));
  if (alone.length > 1) return { either: true, needs: plain(alone) };
  return { either: false, needs: plain(alone.length === 1 ? alone : missing) };
}

/**
 * What an option asks of the character (an invocation: a level, a pact, a cantrip): each option of a choice of
 * features or feats says whether it is met (`choice.needs`), and one picked without it is warned about. A feat is
 * asked for the level of the character, a feature of a class for the level in it.
 */
export function markOptionNeeds(
  choices: PendingChoice[],
  index: ReadonlyMap<string, Entry>,
  state: { level: number; held: ReadonlySet<string>; scores: Record<string, number> },
  levelOf: (source: string) => number,
  warnings: Warning[],
): void {
  for (const choice of choices) {
    if (choice.grants !== "trait" && choice.grants !== "feat") continue;
    const at = {
      level: choice.grants === "feat" ? state.level : levelOf(choice.source),
      held: state.held,
      scores: state.scores,
    };
    const needs: Record<string, OptionNeed> = {};
    for (const option of choice.options) {
      const expression = needsOf(index.get(option));
      if (expression)
        needs[option] = { expression, met: checkNeeds(expression, at, (w) => index.has(w)).met };
    }
    if (Object.keys(needs).length > 0) choice.needs = needs;
    for (const id of choice.selected) {
      const need = needs[id];
      if (!need || need.met) continue;
      for (const word of checkNeeds(need.expression, at, (w) => index.has(w)).missing) {
        if ("level" in word) {
          warn(warnings, "optionLevel", { option: id, level: word.level });
        } else if ("ability" in word) {
          // A score a feat asks for is warned about as `featPrerequisite`.
        } else {
          const isSpell = index.get(word.id)?.kind === "spell";
          warn(warnings, isSpell ? "optionSpell" : "optionFeature", {
            option: id,
            ...(isSpell ? { spell: word.id } : { feature: word.id }),
          });
        }
      }
    }
  }
}
