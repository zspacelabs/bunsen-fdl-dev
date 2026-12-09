/** Where an editor's preloaded text comes from: an example file, or part of one. */
import { exampleText } from "../examples";
import { at, parseText, toYaml } from "./doc";

/**
 * A part of an annotated example or example flow: the whole file, or the
 * value at `key` (a dotted key path) in it. `wrap` makes a contract of a
 * single sig or column, as the one column `x` of a closed row.
 */
export interface SnippetSource {
  readonly example: string;
  readonly key?: string;
  readonly wrap?: "sig" | "column";
}

/** The YAML text a source stands for: the file as written, or the part, rewritten. */
export function sourceText(s: SnippetSource): string {
  const text = exampleText(s.example);
  if (s.key === undefined && s.wrap === undefined) return text;
  const parsed = parseText(text);
  if (!parsed.ok) throw new Error(`example '${s.example}' isn't YAML: ${parsed.error}`);
  let value = s.key === undefined ? parsed.value : at(parsed.value, s.key);
  if (value === undefined) throw new Error(`example '${s.example}' has no '${s.key}'`);
  if (s.wrap === "sig") value = { columns: { x: { type: { sig: value } } } };
  else if (s.wrap === "column") value = { columns: { x: value } };
  return toYaml(value);
}
