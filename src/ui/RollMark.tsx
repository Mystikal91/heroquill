import type { D20Mode } from "../engine/dice";
import { combineModes } from "../engine/exhaustion";
import { ui } from "../i18n/ui";

/** A small arrow beside a check the character makes with advantage (up) or disadvantage (down). */
export function RollMark({ modes }: { modes?: readonly D20Mode[] | undefined }) {
  const mode = combineModes(...(modes ?? []));
  if (mode === "normal") return null;
  const words = ui(mode === "advantage" ? "play.rollWithAdvantage" : "play.rollWithDisadvantage");
  return (
    <span class="roll-mark" data-mode={mode} title={words}>
      <span aria-hidden="true">{mode === "advantage" ? "\u25b2" : "\u25bc"}</span>
      <span class="sr-only">{words}</span>
    </span>
  );
}
