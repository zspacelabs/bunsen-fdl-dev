/**
 * The Templates view's results, as display data: a flow template's
 * interface, the document it resolves to with the caller's values, and its
 * signature. The interface and the signature are defined for a valid
 * template only: for an invalid one, the view has its validity problems
 * instead.
 */
import type { ReadError } from "@fdl/model";
import { ROOT_DEFINITIONS } from "@fdl/schema";
import { type InterfaceEntry, templateInterface, templateSignature, templateToDoc } from "@fdl/templates";
import { type Parsed, type Problem, parseText, readProblems, schemaProblems, toYaml } from "./doc";

/** An override of one public definition: whether it is set, and the YAML of its value. */
export interface Override {
  readonly on: boolean;
  readonly text: string;
}

/** One interface entry, with its override as the view holds it. */
export interface InterfaceView extends InterfaceEntry {
  /** The YAML of its default; empty if it is unbound. */
  readonly defaultText: string;
  /** The YAML of its bound; empty if it has none. */
  readonly boundText: string;
  /** The override's text, parsed; null when it isn't set. */
  readonly override: Parsed | null;
}

export interface TemplateView {
  readonly yamlError: string | null;
  /** The template against the template schema's root definition. */
  readonly schema: readonly Problem[];
  readonly entries: readonly InterfaceView[];
  /** Why the template has no interface and no signature: its validity problems; empty for a valid template. */
  readonly invalid: readonly Problem[];
  /** The resolved document, as YAML; null if the text isn't YAML. */
  readonly resolved: string | null;
  /** What `template_to_doc` refused, each with its path in the template. */
  readonly errors: readonly Problem[];
  /** The signature, as YAML; null if the text isn't YAML, or the template isn't valid. */
  readonly signature: string | null;
}

/** The YAML text an override starts from: the default, or nothing for an unbound definition. */
export function defaultText(e: InterfaceEntry): string {
  return e.value === undefined ? "" : toYaml(e.value);
}

/** The template's interface, its resolution with the overrides that are set and parse, and its signature. */
export function templateView(text: string, overrides: ReadonlyMap<string, Override>): TemplateView {
  const parsed = parseText(text);
  if (!parsed.ok) {
    return {
      yamlError: parsed.error,
      schema: [],
      entries: [],
      invalid: [],
      resolved: null,
      errors: [],
      signature: null,
    };
  }
  const invalid: ReadError[] = [];
  const entries = (templateInterface(parsed.value, invalid) ?? []).map((e): InterfaceView => {
    const o = overrides.get(e.name);
    return {
      ...e,
      defaultText: defaultText(e),
      boundText: e.bound === undefined ? "" : toYaml(e.bound),
      override: o?.on ? parseText(o.text) : null,
    };
  });
  const values: Record<string, unknown> = {};
  for (const e of entries) if (e.override?.ok) values[e.name] = e.override.value;
  const errs: ReadError[] = [];
  const doc = templateToDoc(parsed.value, values, errs);
  const signature = invalid.length ? null : templateSignature(parsed.value);
  return {
    yamlError: null,
    schema: schemaProblems("template", ROOT_DEFINITIONS.template, parsed.value),
    entries,
    invalid: readProblems(invalid),
    resolved: toYaml(doc),
    errors: readProblems(errs),
    signature: signature && toYaml(signature),
  };
}
