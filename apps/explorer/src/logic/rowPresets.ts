/**
 * The Rows view's preloads: which annotated examples it opens, and which
 * part of each fills which editor.
 */
import type { SnippetSource } from "./source";

/** The Rows view's two panels. */
export type RowsTab = "satisfy" | "compare";

export interface RowsPreset {
  /** The id in `#/rows?example=…`: the example it is drawn from. */
  readonly id: string;
  readonly title: string;
  /** The panel it opens. */
  readonly tab: RowsTab;
  /** A contract and a row for the satisfaction panel. */
  readonly satisfy?: { readonly contract: SnippetSource; readonly row: SnippetSource };
  /** Two contracts for the fit, meet and join panel. */
  readonly compare?: { readonly a: SnippetSource; readonly b: SnippetSource };
}

export const ROWS_PRESETS: readonly RowsPreset[] = [
  {
    id: "c1-row-contract",
    title: "A row contract, and a row of it (Introduction)",
    tab: "satisfy",
    satisfy: { contract: { example: "c1-row-contract" }, row: { example: "intro-row" } },
    compare: { a: { example: "c1-row-contract" }, b: { example: "b1-contract" } },
  },
  {
    id: "b1-contract",
    title: "Example 1: the row table",
    tab: "satisfy",
    satisfy: { contract: { example: "b1-contract" }, row: { example: "b1-row" } },
  },
  {
    id: "b2-contracts",
    title: "Example 2: fit (A and B)",
    tab: "compare",
    compare: { a: { example: "b2-contracts", key: "A" }, b: { example: "b2-contracts", key: "B" } },
  },
  {
    id: "b8-scalars",
    title: "Example 8: scalar kinds and limits",
    tab: "satisfy",
    satisfy: { contract: { example: "b8-scalars", key: "contract" }, row: { example: "b8-scalars", key: "row" } },
    compare: {
      a: { example: "b8-scalars", key: "sigs.narrow", wrap: "sig" },
      b: { example: "b8-scalars", key: "sigs.unfenced", wrap: "sig" },
    },
  },
  {
    id: "b9-meet",
    title: "Example 9: meet, restriction and descriptions",
    tab: "compare",
    satisfy: { contract: { example: "b9-meet", key: "contract" }, row: { example: "b9-meet", key: "row" } },
    compare: {
      a: { example: "b9-meet", key: "needs.a", wrap: "column" },
      b: { example: "b9-meet", key: "needs.b", wrap: "column" },
    },
  },
  {
    id: "b11-lists",
    title: "Example 11: lists",
    tab: "satisfy",
    satisfy: { contract: { example: "b11-lists", key: "contract" }, row: { example: "b11-lists", key: "row" } },
    compare: { a: { example: "b11-lists", key: "contract" }, b: { example: "b11-lists", key: "wider" } },
  },
  {
    id: "b13-shapes",
    title: "Example 13: tensor shapes",
    tab: "satisfy",
    satisfy: { contract: { example: "b13-shapes", key: "contract" }, row: { example: "b13-shapes", key: "row" } },
    compare: {
      a: { example: "b13-shapes", key: "sigs.rgb", wrap: "sig" },
      b: { example: "b13-shapes", key: "sigs.square", wrap: "sig" },
    },
  },
  {
    id: "b3-row-contract",
    title: "Example 3: the row before a transaction, and after it",
    tab: "compare",
    compare: { a: { example: "b3-row-contract" }, b: { example: "b3-result" } },
  },
];

/** The preset with `id`, if there is one. */
export function rowsPreset(id: string | null): RowsPreset | undefined {
  return ROWS_PRESETS.find((p) => p.id === id);
}
