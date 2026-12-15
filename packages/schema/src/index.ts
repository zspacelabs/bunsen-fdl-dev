/**
 * fdl's two JSON Schemas, and validation against them with Ajv (2020-12).
 *
 * - The **template schema** describes the form of a template, which every
 *   document is too: what `parse_template` accepts (`$definitions` and
 *   `{$ref}` slots where templates allow them, known keys, kinds, names,
 *   dtypes), no field rule and no name resolution.
 * - The **contract schema** describes resolved documents: what `doc_to_ir`
 *   accepts, the template form without slots or definitions, with the Doc
 *   types' field rules that JSON Schema can state; and the other written
 *   forms (descriptions, assembly rules, refusal records). Its Doc types
 *   `$ref` the template schema's and narrow them.
 *
 * Their one source is the snippets crate's `fdl-template.schema.yaml` and
 * `fdl-contract.schema.yaml`; this package's build generates
 * `src/generated/schemas.ts` from them.
 */
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import {
  CONTRACT_DEFINITION_NAMES,
  CONTRACT_SCHEMA,
  TEMPLATE_DEFINITION_NAMES,
  TEMPLATE_SCHEMA,
} from "./generated/schemas.js";

export { CONTRACT_DEFINITION_NAMES, CONTRACT_SCHEMA, TEMPLATE_DEFINITION_NAMES, TEMPLATE_SCHEMA };

/** A `$defs` entry of the template schema. */
export type TemplateDefinitionName = (typeof TEMPLATE_DEFINITION_NAMES)[number];

/** A `$defs` entry of the contract schema. */
export type ContractDefinitionName = (typeof CONTRACT_DEFINITION_NAMES)[number];

/** The two schemas, by name. */
export const SCHEMAS = { template: TEMPLATE_SCHEMA, contract: CONTRACT_SCHEMA } as const;

/** `template` or `contract`. */
export type SchemaName = keyof typeof SCHEMAS;

/** A `$defs` entry of the schema `S`. */
export type DefinitionName<S extends SchemaName> = S extends "template"
  ? TemplateDefinitionName
  : ContractDefinitionName;

/** The definition a whole flow is checked against, in each schema: its root. */
export const ROOT_DEFINITIONS = {
  template: "RowProcessFlowContractTemplateDoc",
  contract: "RowProcessFlowContractDoc",
} as const satisfies { readonly [S in SchemaName]: DefinitionName<S> };

/** One way a value fails a schema. */
export interface SchemaError {
  /** A JSON Pointer into the value (`""` for the value itself). */
  readonly instancePath: string;
  /** The schema keyword that failed, as a JSON Pointer into the schema. */
  readonly schemaPath: string;
  readonly message: string;
}

/**
 * A value as the schemas see it. JSON has no non-finite numbers, so a YAML
 * reader handing a document to a JSON Schema validator keeps them as their
 * YAML spellings, `.inf`, `-.inf` and `.nan`, as the schemas'
 * `ExtendedNumber` (no `.nan`) and `FloatNumber` expect (the Rust tests do
 * the same).
 */
export function toSchemaValue(value: unknown): unknown {
  if (typeof value === "number" && !Number.isFinite(value)) {
    return Number.isNaN(value) ? ".nan" : value > 0 ? ".inf" : "-.inf";
  }
  if (Array.isArray(value)) return value.map(toSchemaValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toSchemaValue(v)]));
  }
  return value;
}

let ajv: Ajv2020 | null = null;
const validators = new Map<string, ValidateFunction>();

function instance(): Ajv2020 {
  if (!ajv) {
    // Strict (unknown keywords and formats are errors), but for two checks
    // the schemas' style trips: they narrow shared definitions with
    // `properties` beside a `$ref`, leaving the type to the definition
    // (strictTypes), and require in a branch a property the branch doesn't
    // declare itself (strictRequired).
    ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
    ajv.addSchema(TEMPLATE_SCHEMA as object);
    ajv.addSchema(CONTRACT_SCHEMA as object);
  }
  return ajv;
}

/** A compiled validator for one `$defs` entry of `schema`. */
export function validator<S extends SchemaName>(schema: S, definition: DefinitionName<S>): ValidateFunction {
  const id = `${SCHEMAS[schema].$id}#/$defs/${definition}`;
  let v = validators.get(id);
  if (!v) {
    v = instance().getSchema(id);
    if (!v) throw new Error(`no definition ${definition} in the ${schema} schema`);
    validators.set(id, v);
  }
  return v;
}

function schemaError(e: ErrorObject): SchemaError {
  return { instancePath: e.instancePath, schemaPath: e.schemaPath, message: e.message ?? e.keyword };
}

/** Every way `value` fails the `$defs` entry `definition` of `schema`; empty if it validates. */
export function validate<S extends SchemaName>(
  schema: S,
  definition: DefinitionName<S>,
  value: unknown,
): SchemaError[] {
  const v = validator(schema, definition);
  return v(toSchemaValue(value)) ? [] : (v.errors ?? []).map(schemaError);
}

/** Whether `value` validates against the `$defs` entry `definition` of `schema`. */
export function isValid<S extends SchemaName>(schema: S, definition: DefinitionName<S>, value: unknown): boolean {
  return validator(schema, definition)(toSchemaValue(value));
}

/** Whether `schema` is itself a valid JSON Schema 2020-12. Its errors, if not. */
export function validateSchema(schema: SchemaName): SchemaError[] {
  const a = instance();
  return a.validateSchema(SCHEMAS[schema] as object) === true ? [] : (a.errors ?? []).map(schemaError);
}
