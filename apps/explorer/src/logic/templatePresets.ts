/** The Templates view's preloads: the annotated examples that are flow templates. */

export interface TemplatePreset {
  /** The id in `#/templates?example=…`: an annotated example. */
  readonly id: string;
  readonly title: string;
}

export const TEMPLATE_PRESETS: readonly TemplatePreset[] = [
  { id: "b5-template", title: "Example 5: the flow, as a template" },
  { id: "intro-flow-template", title: "Introduction: the flow, written out in full" },
  { id: "b12-template", title: "Example 12: namespaces, as a template" },
  { id: "sig-flow-template", title: "Templates: a flow template and its signature" },
];

/** The preset with `id`, if there is one. */
export function templatePreset(id: string | null): TemplatePreset | undefined {
  return TEMPLATE_PRESETS.find((p) => p.id === id);
}
