/**
 * YAML for fdl documents: YAML 1.2's core schema, as the Rust crates read it.
 *
 * - Only `true` and `false` are booleans (`y` is a name).
 * - `.inf`, `-.inf` and `.nan` are numbers.
 * - A date such as `2026-12-07` is a string.
 * - A key written twice is refused.
 *
 * The result is plain data: null, booleans, numbers, strings, arrays, and
 * objects with string keys.
 */
import { parse, stringify } from "yaml";

/** A YAML text fdl can't read: its syntax, or a key written twice. */
export class YamlError extends Error {
  override name = "YamlError";
}

/** Parses one YAML document into plain data. Throws a {@link YamlError}. */
export function parseYaml(text: string): unknown {
  try {
    return parse(text, { schema: "core", version: "1.2", uniqueKeys: true, merge: false });
  } catch (e) {
    throw new YamlError(e instanceof Error ? e.message : String(e));
  }
}

/** Writes plain data as YAML, non-finite numbers as `.inf`, `-.inf` and `.nan`. */
export function stringifyYaml(value: unknown): string {
  return stringify(value, { schema: "core", version: "1.2", lineWidth: 0 });
}
