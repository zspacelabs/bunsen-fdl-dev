// Test helpers: the snippets crate's files, YAML, and readers that must not fail.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Column,
  type Flow,
  type ReadError,
  type Row,
  type RowContract,
  readFlow,
  readRow,
  readRowContract,
  readTransaction,
  type Transaction,
  type ValueType,
} from "@fdl/model";
import { parseYaml } from "@fdl/yaml";
import { expect } from "vitest";

/** The snippets crate's YAML: the book's annotated examples, its schema, and the example flows. */
export const SNIPPETS = fileURLToPath(new URL("../../../crates/dev/fdl-book-snippets/snippets/", import.meta.url));

/** Parsed YAML, as tests take it apart and change it. */
// biome-ignore lint/suspicious/noExplicitAny: tests take documents apart freely.
export type Doc = any;

/** The parsed YAML of annotated example `id`. */
export function example(id: string): Doc {
  const file = join(SNIPPETS, "examples", `${id}.yaml`);
  expect(existsSync(file), `no example ${id}`).toBe(true);
  return parseYaml(readFileSync(file, "utf8"));
}

/** The example flow files, sorted. */
export function flowFiles(): string[] {
  return readdirSync(join(SNIPPETS, "flows"))
    .filter((f) => f.endsWith(".yaml"))
    .sort();
}

/** The parsed YAML of example flow `file`. */
export function flowFile(file: string): Doc {
  return parseYaml(readFileSync(join(SNIPPETS, "flows", file), "utf8"));
}

export const y = (text: string): Doc => parseYaml(text);

/** Runs `reader` on a document (or YAML text), expecting no errors. */
function strict<T>(reader: (x: unknown, path: string, errs: ReadError[]) => T | null) {
  return (x: unknown): T => {
    const errs: ReadError[] = [];
    const v = reader(typeof x === "string" ? parseYaml(x) : x, "", errs);
    expect(errs).toEqual([]);
    expect(v).not.toBeNull();
    return v as T;
  };
}

export const contract: (x: unknown) => RowContract = strict(readRowContract);
export const row: (x: unknown) => Row = strict(readRow);
export const transaction: (x: unknown) => Transaction = strict(readTransaction);
export const flow: (x: unknown) => Flow = strict(readFlow);

/** The paths of a reader's errors on `x`. */
export function errorPaths(reader: (x: unknown, path: string, errs: ReadError[]) => unknown, x: unknown, path = "") {
  const errs: ReadError[] = [];
  reader(typeof x === "string" ? parseYaml(x) : x, path, errs);
  return errs.map((e) => e.path);
}

/** The column `name` of R. */
export function col(R: RowContract | null, name: string): Column {
  const c = R?.columns.get(name);
  if (!c) throw new Error(`no column ${name}`);
  return c;
}

/** The row of a namespace type. */
export function nsRow(t: ValueType): RowContract {
  if (t.kind !== "row") throw new Error(`expected a namespace, got a ${t.kind}`);
  return t.row;
}

/** A closed row of one column, `x`. */
export function one(c: Column): RowContract {
  return { undeclared: "deny", columns: new Map([["x", c]]) };
}

/** The names of R's columns, in order. */
export function names(R: RowContract | null): string[] {
  return [...(R?.columns.keys() ?? [])];
}
