// Generates src/generated/schema.ts from the one source of the fdl JSON
// Schema: the snippets crate's fdl.schema.yaml, which the book includes and
// the Rust tests check. The generated file is not committed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
const source = "crates/dev/fdl-book-snippets/snippets/schema/fdl.schema.yaml";
const schema = parse(readFileSync(join(here, "../../..", source), "utf8"), { schema: "core", uniqueKeys: true });
const names = Object.keys(schema.$defs);

const out = join(here, "../src/generated/schema.ts");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `// Generated from ${source} by scripts/generate.mjs. Do not edit.

/** The fdl JSON Schema (2020-12). */
export const FDL_SCHEMA = ${JSON.stringify(schema, null, 2)} as const;

/** The names of the schema's \`$defs\`. */
export const DEFINITION_NAMES = ${JSON.stringify(names)} as const;

/** A \`$defs\` entry of the schema. */
export type DefinitionName = (typeof DEFINITION_NAMES)[number];
`,
);
