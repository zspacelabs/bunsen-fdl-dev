/**
 * The fdl JSON Schema, and validation against it with Ajv (2020-12).
 *
 * The schema describes the template form of fdl documents: shape only, as
 * `parse_template` checks it, no name resolution and no contract rule. Its
 * one source is the snippets crate's `fdl.schema.yaml`; this package's build
 * generates `src/generated/schema.ts` from it.
 */
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import { DEFINITION_NAMES, type DefinitionName, FDL_SCHEMA } from "./generated/schema.js";

export { DEFINITION_NAMES, type DefinitionName, FDL_SCHEMA };

/** The definition a whole fdl document is checked against. */
export const ROOT_DEFINITION: DefinitionName = "RowProcessFlowContractTemplateDoc";

/** One way a value fails the schema. */
export interface SchemaError {
  /** A JSON Pointer into the value (`""` for the value itself). */
  readonly instancePath: string;
  /** The schema keyword that failed, as a JSON Pointer into the schema. */
  readonly schemaPath: string;
  readonly message: string;
}

/**
 * A value as the schema sees it. JSON has no non-finite numbers, so a YAML
 * reader handing a document to a JSON Schema validator keeps them as their
 * YAML spellings, `.inf`, `-.inf` and `.nan`, as the schema's `ExtendedNumber`
 * (a limit: no `.nan`) and `FloatNumber` expect (the Rust tests' YAML reader
 * does the same).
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
const validators = new Map<DefinitionName, ValidateFunction>();

function instance(): Ajv2020 {
  if (!ajv) {
    // Strict (unknown keywords and formats are errors), but for two checks
    // the schema's style trips: it narrows shared definitions with
    // `properties` beside a `$ref`, leaving the type to the definition
    // (strictTypes), and requires in an `if`/`then` a property the branch
    // doesn't declare itself (strictRequired).
    ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
    ajv.addSchema(FDL_SCHEMA as object);
  }
  return ajv;
}

/** A compiled validator for one `$defs` entry. */
export function validator(definition: DefinitionName): ValidateFunction {
  let v = validators.get(definition);
  if (!v) {
    v = instance().getSchema(`${FDL_SCHEMA.$id}#/$defs/${definition}`);
    if (!v) throw new Error(`no definition ${definition} in the fdl schema`);
    validators.set(definition, v);
  }
  return v;
}

function schemaError(e: ErrorObject): SchemaError {
  return { instancePath: e.instancePath, schemaPath: e.schemaPath, message: e.message ?? e.keyword };
}

/** Every way `value` fails the `$defs` entry `definition`; empty if it validates. */
export function validate(definition: DefinitionName, value: unknown): SchemaError[] {
  const v = validator(definition);
  return v(toSchemaValue(value)) ? [] : (v.errors ?? []).map(schemaError);
}

/** Whether `value` validates against the `$defs` entry `definition`. */
export function isValid(definition: DefinitionName, value: unknown): boolean {
  return validator(definition)(toSchemaValue(value));
}

/** Whether the schema itself is a valid JSON Schema 2020-12. Its errors, if not. */
export function validateSchema(): SchemaError[] {
  const a = instance();
  return a.validateSchema(FDL_SCHEMA as object) === true ? [] : (a.errors ?? []).map(schemaError);
}
