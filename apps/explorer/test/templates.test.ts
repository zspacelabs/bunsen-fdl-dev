import { describe, expect, test } from "vitest";
import { EXAMPLES, exampleText } from "../src/examples";
import { parseText } from "../src/logic/doc";
import { checkFlowValue, flowView } from "../src/logic/flows";
import { TEMPLATE_PRESETS } from "../src/logic/templatePresets";
import { type Override, templateView } from "../src/logic/templates";

const none = new Map<string, Override>();

describe("Templates presets", () => {
  test("every preset is an example, once", () => {
    const ids = TEMPLATE_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(EXAMPLES.has(id), id).toBe(true);
  });

  test("every preset resolves cleanly to a well-formed flow", () => {
    for (const p of TEMPLATE_PRESETS) {
      const v = templateView(exampleText(p.id), none);
      expect([v.yamlError, v.schema, v.invalid, v.errors], p.id).toEqual([null, [], [], []]);
      const doc = parseText(v.resolved ?? "");
      expect(doc.ok).toBe(true);
      if (doc.ok) expect(flowView(checkFlowValue(doc.value)).wellFormed, p.id).toBe(true);
    }
  });
});

describe("a template", () => {
  test("its interface, with each default and bound as YAML", () => {
    const v = templateView(exampleText("b5-template"), none);
    expect(v.entries.map((e) => [e.name, e.kind, e.defaultText])).toEqual([["smoothing", "config", "sigma: 1.5\n"]]);
    expect(v.entries[0]?.override).toBeNull();
    expect(v.signature).toContain("smoothing");
    expect(v.signature).not.toContain("stages");
  });

  test("an override that is set replaces the default; one that isn't set doesn't", () => {
    const text = exampleText("b5-template");
    expect(templateView(text, new Map([["smoothing", { on: true, text: "{sigma: 3}" }]])).resolved).toContain(
      "sigma: 3",
    );
    expect(templateView(text, new Map([["smoothing", { on: false, text: "{sigma: 3}" }]])).resolved).toContain(
      "sigma: 1.5",
    );
  });

  test("an override that isn't YAML is reported on its entry, and not applied", () => {
    const v = templateView(exampleText("b5-template"), new Map([["smoothing", { on: true, text: "{sigma: [" }]]));
    expect(v.entries[0]?.override?.ok).toBe(false);
    expect(v.resolved).toContain("sigma: 1.5");
  });

  test("a value that doesn't fit its bound, and an unbound definition, are refused with their paths", () => {
    const text = `
$definitions:
  sig:
    gain: {public: true, bound: {f64: {min: 0, max: 10}}, value: {f64: {min: 0, max: 4}}}
    feature: {public: true}
accepts: {columns: {g: {type: {sig: {$ref: gain}}}, f: {type: {sig: {$ref: feature}}}}}
`;
    const v = templateView(text, new Map([["gain", { on: true, text: "{f64: {max: 20}}" }]]));
    expect(v.entries.map((e) => [e.name, e.value === undefined, e.boundText])).toEqual([
      ["gain", false, "f64:\n  min: 0\n  max: 10\n"],
      ["feature", true, ""],
    ]);
    expect(v.errors.map((e) => [e.path, e.code])).toEqual([
      ["$definitions.sig.feature", "unbound"],
      ["$values.gain", "outside_bound"],
    ]);
    // Unbound is no validity problem: the template has its interface and its signature.
    expect(v.invalid).toEqual([]);
    expect(v.signature).not.toBeNull();
  });

  test("an invalid template shows its validity problems in place of its interface and signature", () => {
    const text = `
$definitions:
  sig: {x: {public: true, value: f64}}
  config: {x: {public: true, value: {}}}
accepts: {columns: {a: {type: {sig: {$ref: nowhere}}}}}
`;
    const v = templateView(text, none);
    expect(v.entries).toEqual([]);
    expect(v.signature).toBeNull();
    expect(v.invalid.map((e) => [e.path, e.code])).toEqual([
      ["$definitions", "duplicate_definition"],
      ["accepts.columns.a.type.sig.$ref", "unresolved_reference"],
    ]);
    expect(v.resolved).not.toBeNull();
  });

  test("YAML that doesn't parse", () => {
    const v = templateView("stages: [", none);
    expect(v.yamlError).not.toBeNull();
    expect(v.resolved).toBeNull();
  });
});
