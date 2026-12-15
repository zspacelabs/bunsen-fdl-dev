// Generates src/generated/schemas.ts from the one source of fdl's two JSON
// Schemas: the snippets crate's fdl-template.schema.yaml and
// fdl-contract.schema.yaml, which the book includes and the Rust tests
// check. The generated file is not committed.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
const dir = "crates/dev/fdl-book-snippets/snippets/schema";
const read = (file) =>
  parse(readFileSync(join(here, "../../..", dir, file), "utf8"), { schema: "core", uniqueKeys: true });
const template = read("fdl-template.schema.yaml");
const contract = read("fdl-contract.schema.yaml");

const out = join(here, "../src/generated/schemas.ts");
mkdirSync(dirname(out), { recursive: true });
// The one schema of earlier builds.
rmSync(join(here, "../src/generated/schema.ts"), { force: true });
writeFileSync(
  out,
  `// Generated from ${dir}/ by scripts/generate.mjs. Do not edit.

/** The template schema (2020-12): the form of an fdl template, what parse_template accepts. */
export const TEMPLATE_SCHEMA = ${JSON.stringify(template, null, 2)} as const;

/** The contract schema (2020-12): fdl's resolved documents, what doc_to_ir accepts, and the other written forms. */
export const CONTRACT_SCHEMA = ${JSON.stringify(contract, null, 2)} as const;

/** The names of the template schema's \`$defs\`. */
export const TEMPLATE_DEFINITION_NAMES = ${JSON.stringify(Object.keys(template.$defs))} as const;

/** The names of the contract schema's \`$defs\`. */
export const CONTRACT_DEFINITION_NAMES = ${JSON.stringify(Object.keys(contract.$defs))} as const;
`,
);
