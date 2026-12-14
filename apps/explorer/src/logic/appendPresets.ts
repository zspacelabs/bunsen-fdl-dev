/**
 * The Append view's preloads: a flow, split into its definitions, its input,
 * its output and its stages, each stage a layer; and Example 6's candidates,
 * appended under the rules that let them in.
 */
import { exampleText } from "../examples";
import type { AppendState, PolicyState } from "./append";
import { parseText, toYaml } from "./doc";

export interface AppendPreset {
  /** The id in `#/append?example=…`: an annotated example or an example flow. */
  readonly id: string;
  readonly title: string;
}

export const APPEND_PRESETS: readonly AppendPreset[] = [
  { id: "b6-appends", title: "Example 6: Assembly, its candidates appended (extend and strengthen allowed)" },
  { id: "b6-flow", title: "Example 6: the flow under construction" },
  { id: "b6-extend-open", title: "Example 6: Extend into an open namespace" },
  { id: "b5-flow", title: "Example 5: a flow (denoise, threshold)" },
  { id: "b5-template", title: "Example 5: the flow, as a template with definitions" },
  { id: "b12-flow", title: "Example 12: namespaces" },
  { id: "counter-source-sink", title: "Flow: a source, then a sink" },
  { id: "fdtd-leapfrog", title: "Flow: an FDTD leapfrog tick" },
  { id: "image-normalize", title: "Flow: image preprocessing" },
  { id: "namespace-meta", title: "Flow: a closed flow carrying an open namespace" },
  { id: "optional-scale", title: "Flow: an optional input filled with a default" },
];

/** The preset with `id`, if there is one. */
export function appendPreset(id: string | null): AppendPreset | undefined {
  return APPEND_PRESETS.find((p) => p.id === id);
}

type DocMap = Record<string, unknown>;

const DENY: PolicyState = { mode: "deny", names: "" };
const ALLOW: PolicyState = { mode: "allow", names: "" };

function parsed(id: string): DocMap {
  const p = parseText(exampleText(id));
  if (!p.ok || p.value === null || typeof p.value !== "object") throw new Error(`example '${id}' isn't a YAML map`);
  return p.value as DocMap;
}

/** A flow document (or template), split into the view's parts, with more layers after its stages. */
function split(
  doc: DocMap,
  more: readonly unknown[] = [],
  rules: [PolicyState, PolicyState] = [DENY, DENY],
): AppendState {
  const stages = Array.isArray(doc.stages) ? doc.stages : [];
  const layers = [...stages, ...more].map((t, key) => ({ key, text: toYaml(t) }));
  return {
    label: typeof doc.label === "string" ? doc.label : null,
    description: typeof doc.description === "string" ? doc.description : null,
    definitions: doc.$definitions === undefined ? "" : toYaml(doc.$definitions),
    input: toYaml(doc.accepts ?? { columns: {} }),
    yields: doc.yields === undefined ? null : toYaml(doc.yields),
    layers,
    extend: rules[0],
    strengthen: rules[1],
    nextKey: layers.length,
  };
}

/** Example 6's candidates appended in turn, each a layer: three the rules let in, then one no rule helps, then one never reached. */
const B6_CANDIDATES = ["read_c", "read_hint", "read_a_unit", "read_b", "read_a"];

/** The view's state for a preset. */
export function presetState(id: string): AppendState {
  if (id === "b6-appends") {
    const cands = parsed("b6-appends");
    return split(
      parsed("b6-flow"),
      B6_CANDIDATES.map((k) => ({ label: k, ...(cands[k] as DocMap) })),
      [ALLOW, ALLOW],
    );
  }
  if (id === "b6-extend-open") {
    const x = parsed("b6-extend-open");
    return split(x.flow as DocMap, [{ label: "read_bias", ...(x.read_bias as DocMap) }], [ALLOW, DENY]);
  }
  return split(parsed(id));
}
