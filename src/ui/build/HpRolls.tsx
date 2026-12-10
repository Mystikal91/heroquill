import { houseRules } from "../../app/houseRules";
import { printSheet, updateCharacter } from "../../app/store";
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
  // The character's own Constitution, also in the shape of a beast.
  const conMod = printSheet.value?.abilities.con.modifier ?? 0;
  const valueAt = (l: number) => rolls?.[l - 1] ?? average;
  const gained = (die: number) => Math.max(1, die + conMod);
  const total =
    (first ? gained(hitDie) : 0) + levels.reduce((sum, l) => sum + gained(valueAt(l)), 0);

  return (
    <fieldset class="hp-rolls">
      <legend>{ui("levelUp.hp")}</legend>
      <p class="muted">
        {ui(first ? "class.hpHint" : "class.hpHintMore", { die: hitDie, average })}
      </p>
      <table class="hp-rolls-table">
        <thead>
          <tr>
            <th scope="col">{ui("form.level")}</th>
            <th scope="col">d{hitDie}</th>
            <th scope="col">
              <span class="sr-only">{ui("play.roll")}</span>
            </th>
            <th scope="col">{ui("levelUp.hp")}</th>
          </tr>
        </thead>
        <tbody>
          {/* The very first level: the whole die, nothing to roll. */}
          {first && (
            <tr class="hp-rolls-fixed">
              <th scope="row">1</th>
              <td>{hitDie}</td>
              <td class="muted">{ui("class.hpMax")}</td>
              <td>+{gained(hitDie)}</td>
            </tr>
          )}
          {levels.map((l) => (
            <tr key={l}>
              <th scope="row">{l}</th>
              <td>
                <input
                  type="number"
                  min={1}
                  max={hitDie}
                  aria-label={ui("class.hpDieAt", { die: hitDie, level: l })}
                  value={valueAt(l)}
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
                    e.currentTarget.value = String(valueAt(l));
                  }}
                />
              </td>
              <td>
                <button
                  type="button"
                  class="secondary hp-roll-one"
                  aria-label={ui("class.hpRollAt", { die: hitDie, level: l })}
                  onClick={() =>
                    set((next) => {
                      next[l - 1] = roll();
                    })
                  }
                >
                  {ui("play.roll")}
                </button>
              </td>
              <td>+{gained(valueAt(l))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={3}>
              {ui("class.hpTotal")}
            </th>
            <td>{total}</td>
          </tr>
        </tfoot>
      </table>
      <div class="hp-rolls-actions">
        <button
          type="button"
          class="secondary"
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
