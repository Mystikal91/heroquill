import { character, content, sheet, updateCharacter } from "../app/store";
import type { Content } from "../content/browser";
import type { PendingChoice } from "../engine/choices";
import { HOUSE_FEAT_SOURCE } from "../engine/houseRules";
import { ORIGIN_LANGUAGES_SOURCE } from "../engine/originLanguages";
import { heldOutsideChoice } from "../engine/spellsHeld";
import { type UiKey, signed, ui } from "../i18n/ui";
import { type ChoiceOrigin, characterOrigins, choiceOrigin } from "./choiceOrigin";
import { needLabel } from "./needLabel";
import { RuleInfoButton } from "./rules/EntryDetail";
import { RulesText } from "./sheet/parts";
import { SpellInfoButton } from "./spells/SpellInfo";

/** The name of what gives a choice; the feat of the house rule and the 2024 languages have no entry in the packs. */
const sourceName = (c: Content, id: string): string =>
  id === HOUSE_FEAT_SOURCE
    ? ui("house.levelOneFeat.choice")
    : id === ORIGIN_LANGUAGES_SOURCE
      ? ui("choice.originLanguages")
      : c.name(id);

/** The display name of one option of a choice, whatever it grants. */
function optionLabel(c: Content, ruleset: string, choice: PendingChoice, option: string): string {
  switch (choice.grants) {
    case "proficiency": {
      const [category, target = ""] = option.split(":");
      return category === "skill"
        ? c.name(`${ruleset}:skill/${target}`)
        : c.name(`${ruleset}:proficiency/${target}`);
    }
    case "language":
      return c.name(`${ruleset}:language/${option}`);
    case "abilityBonus":
    case "spellAbility":
      return c.name(`${ruleset}:ability/${option}`);
    case "spell":
    case "trait":
    case "feat":
    case "mastery":
      return c.name(option);
    case "increaseWay": {
      // Which abilities it is about, unless it is about all of them.
      const among = choice.among ?? [];
      const names = among.map((a) => c.name(`${ruleset}:ability/${a}`)).join(", ");
      const way = ui(option === "2-1" ? "choice.increase.two" : "choice.increase.three");
      return among.length < 6 ? `${way} (${names})` : way;
    }
    case "size":
      return ["tiny", "small", "medium", "large"].includes(option)
        ? ui(`hb.o.${option}` as UiKey)
        : option;
    case "expertise":
      return c.index.has(`${ruleset}:skill/${option}`)
        ? c.name(`${ruleset}:skill/${option}`)
        : c.name(`${ruleset}:proficiency/${option}`);
  }
}

/** A pick among many options (every feat): one menu per pick, with the text of what was picked. */
function MenuPicks({ choice }: { choice: PendingChoice }) {
  const c = content.value;
  const ruleset = character.value.ruleset;
  const s = sheet.value;
  if (!c || !s) return null;
  const name = (id: string) => c.name(id);
  const held = heldOutsideChoice(s, c.index, choice);
  const sorted = [...choice.options].sort((a, b) => name(a).localeCompare(name(b)));
  // What to explain under a pick: the entry itself, or for a weapon mastery the property of the weapon.
  const about = (id: string | undefined) =>
    id === undefined
      ? undefined
      : choice.grants === "mastery"
        ? (c.index.get(id)?.data as { weapon?: { mastery?: string } }).weapon?.mastery
        : id;
  const set = (slot: number, id: string) =>
    updateCharacter((d) => {
      const next = [...choice.selected];
      if (id) next[slot] = id;
      else next.splice(slot, 1);
      const kept = next.filter(Boolean);
      if (kept.length === 0) delete d.selections[choice.key];
      else d.selections[choice.key] = kept;
    });
  const slots = Array.from({ length: choice.choose }, (_, slot) => ({
    slot,
    id: `${choice.key}#${slot}`,
  }));
  return (
    <div class="menu-picks">
      {slots.map(({ slot, id }) => {
        const own = choice.selected[slot];
        const taken = new Set([...choice.selected, ...s.feats]);
        return (
          <div key={id}>
            <select
              aria-label={sourceName(c, choice.source)}
              value={own ?? ""}
              onChange={(e) => set(slot, e.currentTarget.value)}
            >
              <option value="">{ui("form.none")}</option>
              {sorted
                .filter((id) => id === own || !taken.has(id))
                .map((id) => {
                  // An option whose requirement is not met is there, greyed, with what it asks for.
                  const need = choice.needs?.[id];
                  const unmet = need !== undefined && !need.met && id !== own;
                  const asks = held.has(id)
                    ? ui("choice.alreadyHave")
                    : unmet
                      ? needLabel(c, ruleset, id, need.expression)
                      : "";
                  // A weapon says which mastery it gives: that is what the pick is about.
                  const gives = choice.grants === "mastery" ? about(id) : undefined;
                  const label = gives ? `${name(id)} · ${name(gives)}` : name(id);
                  return (
                    <option key={id} value={id} disabled={unmet || held.has(id)}>
                      {asks ? `${label} (${asks})` : label}
                    </option>
                  );
                })}
            </select>
            {about(own) && (
              <RulesText
                id={about(own) ?? ""}
                name={name(about(own) ?? "")}
                text={c.text(about(own) ?? "", "desc")}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The choices of the character. With `only`, the ones that come from one origin (the species,
 * the background, the classes), with no frame around them: the step that gave them asks them
 * on the spot. The Choices step shows them all, so nothing is missed.
 */
export function Choices({ only }: { only?: ChoiceOrigin }) {
  const c = content.value;
  const s = sheet.value;
  const ch = character.value;
  if (!c || !s) return null;

  const origins = characterOrigins(c.index, ch);
  const shown = only
    ? s.choices.filter((choice) => choiceOrigin(c.index, choice.source, origins) === only)
    : s.choices;
  if (only && shown.length === 0) return null;
  const pending = shown.reduce((sum, choice) => sum + choice.remaining, 0);

  const toggle = (choice: PendingChoice, option: string, on: boolean) => {
    updateCharacter((d) => {
      // From what the choice holds now: a stored pick that no longer counts (the +1 to the ability that the +2 has
      // taken since) has no box to untick, and would come back later.
      const current = choice.selected;
      const next = on ? [...current, option] : current.filter((o) => o !== option);
      if (next.length === 0) delete d.selections[choice.key];
      else d.selections[choice.key] = next;
    });
  };

  // Proficiencies, languages and spells already held (from fixed effects or other choices) cannot be
  // picked again for nothing; they stay visible but disabled.
  const alreadyHeld = (choice: PendingChoice, option: string) => {
    if (choice.selected.includes(option)) return false;
    // A feature picked in another choice (the maneuvers of an earlier level) would give nothing twice.
    if (choice.grants === "trait") return s.choices.some((o) => o.selected.includes(option));
    if (choice.grants === "language") return s.proficiencies.language.includes(option);
    if (choice.grants === "proficiency") {
      const [category, target = ""] = option.split(":");
      return (s.proficiencies[category as keyof typeof s.proficiencies] ?? []).includes(target);
    }
    if (choice.grants === "spell") return heldOutsideChoice(s, c.index, choice).has(option);
    return false;
  };

  return (
    <fieldset class={only ? "choices choices-inline" : "choices"}>
      {!only && <legend>{ui("choices.title")}</legend>}
      {only ? null : s.choices.length === 0 ? (
        <p class="muted">{ui("choices.none")}</p>
      ) : (
        <p class={pending > 0 ? "note" : "muted"}>
          {pending > 0 ? ui("choices.pending", { count: pending }) : ui("choices.done")}
        </p>
      )}
      {shown.map((choice) => (
        <fieldset class="choice" key={choice.key}>
          <legend>{sourceName(c, choice.source)}</legend>
          <p class="muted">
            {ui(`choice.kind.${choice.grants}` as UiKey)}
            {choice.grants === "abilityBonus" && choice.value !== undefined
              ? ` ${signed(choice.value)}`
              : ""}{" "}
            · {ui("choice.hint", { n: choice.choose, left: choice.remaining })}
          </p>
          {/* Expertise and weapon mastery offer only what the character is proficient in: before the other picks
              there may be fewer options than the picks left. */}
          {(choice.grants === "expertise" || choice.grants === "mastery") &&
            choice.options.length - choice.selected.length < choice.remaining && (
              <p class="note">{ui(`choice.${choice.grants}First`)}</p>
            )}
          {choice.grants === "feat" ||
          choice.grants === "mastery" ||
          (choice.grants === "spell" && choice.options.length > 40) ? (
            <MenuPicks choice={choice} />
          ) : (
            <ul class="options">
              {choice.options.map((option) => {
                const held = alreadyHeld(choice, option);
                const checked = choice.selected.includes(option);
                const full = !checked && choice.remaining === 0;
                const need = choice.needs?.[option];
                // An option whose requirement is not met cannot be picked; one already picked stays
                // so it can be taken off, and the sheet warns about it.
                const blocked = need !== undefined && !need.met && !checked;
                const asks = need ? needLabel(c, ch.ruleset, option, need.expression) : "";
                return (
                  <li key={option}>
                    <label class={held || blocked ? "disabled" : ""}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={held || full || blocked}
                        onChange={(e) => toggle(choice, option, e.currentTarget.checked)}
                      />
                      <span>
                        {optionLabel(c, ch.ruleset, choice, option)}
                        {held && <span class="muted"> ({ui("choice.alreadyHave")})</span>}
                        {asks && (
                          <small class="option-need" data-met={need?.met ? "true" : "false"}>
                            {asks}
                          </small>
                        )}
                      </span>
                    </label>
                    {choice.grants === "spell" && <SpellInfoButton id={option} />}
                    {choice.grants === "trait" && <RuleInfoButton id={option} />}
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
      ))}
    </fieldset>
  );
}
