export interface Named {
  id: string;
  label: string;
}

export interface About {
  /** The names of what the entry belongs to: the feat or the species that gives it. */
  owners: (id: string) => string[];
  /** Its edition and its book. */
  source: (id: string) => string;
  /** The words it says, to fall back on. */
  text: (id: string) => string;
}

const OWNERS = 3;
const WORDS = 60;

const short = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > WORDS ? `${line.slice(0, WORDS).trimEnd()}…` : line;
};

/** The items that have the same key, together. */
function alike<T>(items: readonly T[], key: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups.values()].filter((group) => group.length > 1);
}

/**
 * The options of a menu, with what tells apart those that have the same name: what each belongs to
 * ("Wisdom (Telekinetic)"), then its book, then the start of its text, then a number. Each is added only to those
 * that still read the same, and only when it tells them apart. A name that comes once stays as it is.
 */
export function tellApart<T extends Named>(options: readonly T[], about: About): T[] {
  const details = new Map<string, string>();
  for (const group of alike(options, (o) => o.label)) {
    const parts = new Map(
      group.map((o) => {
        const names = [...new Set(about.owners(o.id))];
        const more = names.length > OWNERS ? "…" : "";
        return [o.id, names.length > 0 ? [names.slice(0, OWNERS).join(", ") + more] : []];
      }),
    );
    const said = (o: T) => (parts.get(o.id) ?? []).join(" — ");
    const text = (o: T) => short(about.text(o.id));
    for (const more of [(o: T) => about.source(o.id), text])
      for (const same of alike(group, said))
        if (new Set(same.map(more)).size > 1)
          for (const o of same) if (more(o)) parts.get(o.id)?.push(more(o));
    for (const o of group) if (!said(o)) parts.get(o.id)?.push(text(o) || about.source(o.id));
    for (const same of alike(group, said))
      same.forEach((o, i) => parts.get(o.id)?.push(String(i + 1)));
    for (const o of group) details.set(o.id, said(o));
  }
  return options.map((o) => {
    const detail = details.get(o.id);
    return detail ? { ...o, label: `${o.label} (${detail})` } : o;
  });
}
