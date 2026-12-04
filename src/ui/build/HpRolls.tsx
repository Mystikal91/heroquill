import { houseRules } from "../../app/houseRules";
import { updateCharacter } from "../../app/store";
import { cryptoRandomInt } from "../../engine/dice";
import { averageHp } from "../../engine/levelUp";
import { ui } from "../../i18n/ui";

/**
 * The hit points of the levels a class has when the character is made above the 1st: each level after the
 * character's very first adds the hit die, the average unless the person rolls it (here or with real dice). Without
 * it a character made at the 3rd level could only take the average, or force the number by hand.
 */
export function HpRolls({
  row,
  hitDie,
  first,
  level,
  rolls,
}: {
  /** The place of the class in `character.classes`. */
  row: number;
  hitDie: number;
  /** The character's first class: its 1st level gives the whole die, with nothing to roll. */
  first: boolean;
  level: number;
  rolls: readonly number[] | undefined;
}) {
  // The house rule of the highest hit points leaves nothing to roll.
  if (houseRules.value.maxHitPoints) return null;
  const from = first ? 2 : 1;
  if (level < from) return null;
  const average = averageHp(hitDie);
  const levels = Array.from({ length: level - from + 1 }, (_, n) => from + n);
  const set = (change: (rolls: number[]) => void) =>
    updateCharacter((d) => {
      const cl = d.classes[row];
      if (!cl) return;
      const next = [...(cl.hpRolls ?? [])];
      // A level never rolled is the average, as the sheet counts it; no hole is left (the 1st level too, as
      // `applyLevelUp` writes it), since a stored list is all numbers.
      for (let n = 0; n < level; n++) next[n] ??= average;
      change(next);
      cl.hpRolls = next;
    });
  const roll = () => 1 + cryptoRandomInt(hitDie);

  return (
    <fieldset class="hp-rolls">
      <legend>{ui("levelUp.hp")}</legend>
      <p class="muted">
        {ui(first ? "class.hpHint" : "class.hpHintMore", { die: hitDie, average })}
      </p>
      <div class="hp-rolls-grid">
        {levels.map((l) => (
          <label key={l} class="hp-roll">
            <span>{ui("class.hpLevel", { level: l })}</span>
            <input
              type="number"
              min={1}
              max={hitDie}
              value={rolls?.[l - 1] ?? average}
              onInput={(e) => {
                if (e.currentTarget.value === "") return;
                const value = Math.min(
                  hitDie,
                  Math.max(1, Number.parseInt(e.currentTarget.value, 10) || average),
                );
                set((next) => {
                  next[l - 1] = value;
                });
              }}
              onBlur={(e) => {
                e.currentTarget.value = String(rolls?.[l - 1] ?? average);
              }}
            />
          </label>
        ))}
      </div>
      <div class="btn-row">
        <button
          type="button"
          onClick={() =>
            set((next) => {
              for (const l of levels) next[l - 1] = roll();
            })
          }
        >
          {ui("class.hpRollAll", { die: hitDie })}
        </button>
        <button
          type="button"
          class="secondary"
          onClick={() =>
            set((next) => {
              for (const l of levels) next[l - 1] = average;
            })
          }
        >
          {ui("class.hpAverageAll", { average })}
        </button>
      </div>
    </fieldset>
  );
}
