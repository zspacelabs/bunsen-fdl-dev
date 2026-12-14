/**
 * Key trees, as display rows: a row contract's paths, one row per path,
 * namespaces before what they hold, each with how it changed from the state
 * before; and plain YAML data (a definition's value) as keys and scalars.
 */
import {
  type Occurs,
  type PathChange,
  type PathChangeKind,
  type RowContract,
  rowDiff,
  type ValueId,
  valueIdText,
} from "@fdl/model";

/** One path of a row state. */
export interface TreeRow {
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  readonly namespace: boolean;
  /** A namespace that allows undeclared columns. */
  readonly open: boolean;
  /** As declared in the later state (the earlier one, for a released path). */
  readonly occurs: Occurs;
  readonly type: string;
  readonly change: PathChangeKind;
  readonly occursChange: "strengthened" | "weakened" | null;
  /** The type before, when it changed. */
  readonly beforeType: string | null;
  readonly from: string | null;
  readonly to: string | null;
  /** The value id it holds (a leaf), as `birth/name`. */
  readonly id: string | null;
  /** The value id it held before, when that differs. */
  readonly idBefore: string | null;
  /** Whether any row lies under it. */
  readonly hasChildren: boolean;
}

const idText = (id: ValueId | null) => (id ? valueIdText(id) : null);

/** A diff as tree rows. */
export function treeRows(changes: readonly PathChange[]): TreeRow[] {
  return changes.map((c, i) => {
    const col = c.after ?? c.before;
    const next = changes[i + 1];
    const inner = col?.type.kind === "row" ? col.type.row : null;
    return {
      path: c.path,
      name: c.name,
      depth: c.depth,
      namespace: c.namespace,
      open: inner?.undeclared === "allow",
      occurs: col?.occurs ?? "always",
      type: (c.afterType ?? c.beforeType) as string,
      change: c.kind,
      occursChange: c.occurs,
      beforeType: c.typeChanged ? c.beforeType : null,
      from: c.from,
      to: c.to,
      id: idText(c.idAfter ?? c.idBefore),
      idBefore: c.idBefore && c.idAfter && idText(c.idBefore) !== idText(c.idAfter) ? idText(c.idBefore) : null,
      hasChildren: next !== undefined && next.depth > c.depth,
    };
  });
}

/** A contract's paths as tree rows, all unchanged, with the value ids of `ids` where given. */
export function contractRows(R: RowContract, ids?: ReadonlyMap<string, ValueId>): TreeRow[] {
  return treeRows(rowDiff(R, R, ids ? { before: ids, after: ids } : undefined));
}

/** Which rows to show. */
export interface TreeFilter {
  /** Only changed rows, with the namespaces above them for context. */
  readonly changesOnly: boolean;
  /** Paths whose contents are hidden. */
  readonly collapsed: ReadonlySet<string>;
}

/** Whether path p lies inside path q: `q.x` or `q[0]`. */
export function inside(q: string, p: string): boolean {
  return p.startsWith(`${q}.`) || p.startsWith(`${q}[`);
}

/** The rows not inside a collapsed path. */
export function expandedRows<R extends { readonly path: string }>(
  rows: readonly R[],
  collapsed: ReadonlySet<string>,
): R[] {
  return rows.filter((r) => ![...collapsed].some((q) => inside(q, r.path)));
}

/** The rows a filter shows, in order. */
export function visibleRows(rows: readonly TreeRow[], f: TreeFilter): TreeRow[] {
  let shown = rows;
  if (f.changesOnly) {
    const changed = rows.filter((r) => r.change !== "unchanged");
    shown = rows.filter((r) => r.change !== "unchanged" || changed.some((c) => inside(r.path, c.path)));
  }
  return expandedRows(shown, f.collapsed);
}

/** A change kind's symbol, so the tree doesn't rest on colour alone; its name; and what it means. */
export interface ChangeLegend {
  readonly kind: PathChangeKind;
  readonly symbol: string;
  readonly label: string;
  readonly meaning: string;
}

export const CHANGE_LEGEND: readonly ChangeLegend[] = [
  { kind: "added", symbol: "+", label: "added", meaning: "written, or a namespace made" },
  { kind: "released", symbol: "−", label: "released", meaning: "dropped, replaced, or moved away" },
  { kind: "renamed", symbol: "→", label: "renamed", meaning: "the same value, at a new path" },
  { kind: "updated", symbol: "↻", label: "updated", meaning: "the same path, a new value" },
  { kind: "type_changed", symbol: "≠", label: "type changed", meaning: "the same value, another type" },
  { kind: "strengthened", symbol: "▲", label: "strengthened", meaning: "Maybe to Always" },
  { kind: "weakened", symbol: "▼", label: "weakened", meaning: "Always to Maybe" },
  { kind: "edited_inside", symbol: "◆", label: "edited inside", meaning: "a namespace, changed within" },
  { kind: "unchanged", symbol: "·", label: "unchanged", meaning: "carried as it was" },
];

export function legendOf(kind: PathChangeKind): ChangeLegend {
  return CHANGE_LEGEND.find((l) => l.kind === kind) as ChangeLegend;
}

// ── plain data ───────────────────────────────────────────────────────────────

/** One key of plain YAML data: a map or list (with its size), or a scalar, as text. */
export interface ValueRow {
  readonly path: string;
  /** The key, or `[i]` for a list item; empty for the root. */
  readonly key: string;
  readonly depth: number;
  readonly container: "map" | "list" | null;
  /** A scalar as YAML writes it; for a container, `{}` or `[]` when empty, else null. */
  readonly text: string | null;
  readonly hasChildren: boolean;
}

function scalarText(x: unknown): string {
  if (x === null || x === undefined) return "null";
  if (typeof x === "string") return /^[\w.:/-]+$/.test(x) && x !== "" ? x : JSON.stringify(x);
  if (typeof x === "number")
    return Number.isNaN(x) ? ".nan" : x === Infinity ? ".inf" : x === -Infinity ? "-.inf" : String(x);
  return String(x);
}

/** Plain data as key rows, depth first; the root itself is not a row unless it is a scalar. */
export function valueRows(x: unknown, path = "", depth = 0, out: ValueRow[] = []): ValueRow[] {
  const entries: [string, string, unknown][] = Array.isArray(x)
    ? x.map((v, i) => [`[${i}]`, `${path}[${i}]`, v])
    : x !== null && typeof x === "object"
      ? Object.entries(x).map(([k, v]) => [k, path ? `${path}.${k}` : k, v])
      : [];
  if (depth === 0 && !entries.length) {
    out.push({
      path: "",
      key: "",
      depth: 0,
      container: null,
      text: Array.isArray(x) ? "[]" : x !== null && typeof x === "object" ? "{}" : scalarText(x),
      hasChildren: false,
    });
    return out;
  }
  for (const [key, p, v] of entries) {
    const container = Array.isArray(v) ? "list" : v !== null && typeof v === "object" ? "map" : null;
    const size = container === "list" ? (v as unknown[]).length : container ? Object.keys(v as object).length : 0;
    out.push({
      path: p,
      key,
      depth,
      container,
      text: container === null ? scalarText(v) : size === 0 ? (container === "list" ? "[]" : "{}") : null,
      hasChildren: size > 0,
    });
    if (size > 0) valueRows(v, p, depth + 1, out);
  }
  return out;
}
