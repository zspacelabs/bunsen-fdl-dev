/** Reading the editors' YAML, and the problems found in it, each with its path. */
import type { ReadError } from "@fdl/model";
import { type DefinitionName, type SchemaName, validate } from "@fdl/schema";
import { parseYaml, stringifyYaml } from "@fdl/yaml";

/** A problem, where it is (a dotted path, `(root)` for the document), and what it is. */
export interface Problem {
  readonly path: string;
  readonly message: string;
  /** Its problem code, for a reader's or a template's problem. */
  readonly code?: string;
}

/** An editor's text, parsed: the data, or why it isn't YAML fdl reads. */
export type Parsed = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

/** Parses YAML text; never throws. */
export function parseText(text: string): Parsed {
  try {
    return { ok: true, value: parseYaml(text) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** A JSON Pointer (`/columns/gain/0`) as a dotted path (`columns.gain[0]`); `(root)` for `""`. */
export function pointerToPath(pointer: string): string {
  if (!pointer) return "(root)";
  let out = "";
  for (const raw of pointer.split("/").slice(1)) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    out += /^\d+$/.test(key) ? `[${key}]` : out ? `.${key}` : key;
  }
  return out;
}

/**
 * Every way `value` fails `schema`'s `definition`, one problem per path
 * and message (Ajv reports each failed branch of a `oneOf`, often twice).
 */
export function schemaProblems<S extends SchemaName>(
  schema: S,
  definition: DefinitionName<S>,
  value: unknown,
): Problem[] {
  const seen = new Set<string>();
  const out: Problem[] = [];
  for (const e of validate(schema, definition, value)) {
    const p = { path: pointerToPath(e.instancePath), message: e.message };
    const key = `${p.path}\u0000${p.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}

/** A reader's errors as problems, with their codes; the reader already names `(root)`. */
export function readProblems(errors: readonly ReadError[]): Problem[] {
  return errors.map((e) => ({ path: e.path || "(root)", message: e.message, code: e.code }));
}

/** The value at a dotted key path of plain data (`sigs.narrow`), or undefined. */
export function at(value: unknown, keyPath: string): unknown {
  let x = value;
  for (const k of keyPath.split(".")) {
    if (x === null || typeof x !== "object" || Array.isArray(x)) return undefined;
    x = (x as Record<string, unknown>)[k];
  }
  return x;
}

/** Plain data as YAML text for an editor. */
export function toYaml(value: unknown): string {
  return stringifyYaml(value);
}
