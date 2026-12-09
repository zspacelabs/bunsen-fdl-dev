/** The Flows view's preloads: annotated examples that are plain flow documents, and the example flows. */

export interface FlowPreset {
  /** The id in `#/flows?example=…`: an annotated example or an example flow. */
  readonly id: string;
  readonly title: string;
}

export const FLOW_PRESETS: readonly FlowPreset[] = [
  { id: "b5-flow", title: "Example 5: a flow (denoise, threshold)" },
  { id: "b6-flow", title: "Example 6: assembly" },
  { id: "b10-renames", title: "Example 10: renames, the identity and carry" },
  { id: "b12-flow", title: "Example 12: namespaces" },
  { id: "c4-row-process-flow-contract", title: "RowProcessFlowContract (blur, threshold)" },
  { id: "counter-source-sink", title: "Flow: a source, then a sink" },
  { id: "fdtd-leapfrog", title: "Flow: an FDTD leapfrog tick" },
  { id: "image-normalize", title: "Flow: image preprocessing" },
  { id: "namespace-meta", title: "Flow: a closed flow carrying an open namespace" },
  { id: "optional-scale", title: "Flow: an optional input filled with a default" },
];

/** The preset with `id`, if there is one. */
export function flowPreset(id: string | null): FlowPreset | undefined {
  return FLOW_PRESETS.find((p) => p.id === id);
}
