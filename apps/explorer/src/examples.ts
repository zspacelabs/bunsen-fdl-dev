/**
 * The book's YAML, bundled at build time: the annotated examples and the
 * example flows of the snippets crate, by id (the file name without `.yaml`).
 */

function byId(files: Record<string, string>): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [path, text] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const id = path.slice(path.lastIndexOf("/") + 1).replace(/\.yaml$/, "");
    out.set(id, text);
  }
  return out;
}

/** The annotated examples (`snippets/examples/*.yaml`), by id. */
export const EXAMPLES: ReadonlyMap<string, string> = byId(
  import.meta.glob<string>("../../../crates/dev/fdl-book-snippets/snippets/examples/*.yaml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

/** The example flows (`snippets/flows/*.yaml`), by id. */
export const FLOWS: ReadonlyMap<string, string> = byId(
  import.meta.glob<string>("../../../crates/dev/fdl-book-snippets/snippets/flows/*.yaml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

/** The YAML text of an annotated example or example flow; throws if there is none. */
export function exampleText(id: string): string {
  const text = EXAMPLES.get(id) ?? FLOWS.get(id);
  if (text === undefined) throw new Error(`no example '${id}'`);
  return text;
}
