/**
 * Paths into a row contract: a column is reached by a path, Names joined by
 * `.`; a column whose type is a row is a namespace.
 */
import { emptyRow } from "./read.js";
import type { Column, MarkedPath, RowContract } from "./types.js";

/** `p ⊑ q`: p contains q (p = q, or q = p.q′). */
export function contains(p: string, q: string): boolean {
  return q === p || q.startsWith(`${p}.`);
}

/** `overlap(p, q) ⇔ p ⊑ q or q ⊑ p`. */
export function overlap(p: string, q: string): boolean {
  return contains(p, q) || contains(q, p);
}

/** `R(p)`: the column at a path, or undefined. */
export function columnAt(R: RowContract, p: string): Column | undefined {
  const s = p.split(".");
  let row = R;
  for (let i = 0; i < s.length; i++) {
    const c = row.columns.get(s[i] as string);
    if (!c) return undefined;
    if (i === s.length - 1) return c;
    if (c.type.kind !== "row") return undefined;
    row = c.type.row;
  }
  return undefined;
}

/** The parent of a path: the row holding its last name, and whether every namespace on the way is Always. */
export interface Parent {
  readonly row: RowContract;
  readonly always: boolean;
}

/**
 * `parent(p)`: R itself for a name, or the namespace's row. Null when a
 * prefix of p is not a declared namespace.
 */
export function parentOf(R: RowContract, p: string): Parent | null {
  const s = p.split(".");
  let row = R;
  let always = true;
  for (let i = 0; i < s.length - 1; i++) {
    const c = row.columns.get(s[i] as string);
    if (c?.type.kind !== "row") return null;
    if (c.occurs !== "always") always = false;
    row = c.type.row;
  }
  return { row, always };
}

/**
 * The first namespace above p, outermost first, that R declares Maybe: one
 * that may be absent, so an edit at p could leave it holding only that edit.
 * Only the declared prefix of p is walked. Null when every declared
 * namespace above p is Always.
 */
export function weakNamespace(R: RowContract, p: string): string | null {
  const s = p.split(".");
  let row = R;
  for (let i = 0; i < s.length - 1; i++) {
    const c = row.columns.get(s[i] as string);
    if (c?.type.kind !== "row") return null;
    if (c.occurs !== "always") return s.slice(0, i + 1).join(".");
    row = c.type.row;
  }
  return null;
}

/** `R(p)` as read: Maybe if any namespace above it is Maybe, since that namespace may be absent. */
export function readColumnAt(R: RowContract, p: string): Column | undefined {
  const c = columnAt(R, p);
  if (!c || c.occurs === "maybe") return c;
  const parent = parentOf(R, p);
  return parent && !parent.always ? { occurs: "maybe", type: c.type } : c;
}

/** `paths(R)`: every path R declares, namespaces and what they hold. */
export function paths(R: RowContract, prefix?: string): string[] {
  const out: string[] = [];
  for (const [name, c] of R.columns) {
    const p = prefix ? `${prefix}.${name}` : name;
    out.push(p);
    if (c.type.kind === "row") out.push(...paths(c.type.row, p));
  }
  return out;
}

/** `leaves(R, p)`: the paths under p (all of R's, without p) whose column is not a namespace. */
export function leaves(R: RowContract, p?: string): string[] {
  return paths(R).filter((q) => (p === undefined || contains(p, q)) && columnAt(R, q)?.type.kind !== "row");
}

/**
 * R with the column at p set to `col` (or removed, `col` null); each row's
 * `undeclared` is kept. With `create`, missing namespaces on the way are
 * created closed and Always (a project's nested out path).
 */
export function withColumn(R: RowContract, p: string, col: Column | null, create = false): RowContract {
  const s = p.split(".");
  const head = s[0] as string;
  const cols = new Map(R.columns);
  if (s.length === 1) {
    if (col) cols.set(head, col);
    else cols.delete(head);
    return { undeclared: R.undeclared, columns: cols };
  }
  let c = cols.get(head);
  let inner: RowContract;
  if (c && c.type.kind === "row") inner = c.type.row;
  else {
    if (!create || !col) return R;
    c = { occurs: "always", type: { kind: "row", row: emptyRow() } };
    inner = emptyRow();
  }
  cols.set(head, {
    occurs: c.occurs,
    type: { kind: "row", row: withColumn(inner, s.slice(1).join("."), col, create) },
  });
  return { undeclared: R.undeclared, columns: cols };
}

// ── marks ────────────────────────────────────────────────────────────────────

/** `a?.b`: a marked path as it is written. */
export function markedText(p: MarkedPath): string {
  return p.links.map((l) => (l.maybe ? `${l.name}?` : l.name)).join(".");
}

/** The path `p` with no link marked. */
export function unmarkedPath(p: string): MarkedPath {
  return { path: p, links: p.split(".").map((name) => ({ name, maybe: false })) };
}

/** The path to `p`'s link `i`: its first i + 1 names. */
export function linkPath(p: MarkedPath, i: number): string {
  return p.links
    .slice(0, i + 1)
    .map((l) => l.name)
    .join(".");
}

/** `p` with the links at `prefixes` (each a path to one of p's links) marked too. */
export function withMarks(p: MarkedPath, prefixes: readonly string[]): MarkedPath {
  return {
    path: p.path,
    links: p.links.map((l, i) => ({ name: l.name, maybe: l.maybe || prefixes.includes(linkPath(p, i)) })),
  };
}

/**
 * The links of `p` that R declares Maybe and `p` doesn't mark, each as the
 * path to it: a column is only as present as its namespaces, so each Maybe
 * link needs its own `?`. Only the declared prefix of p is walked.
 */
export function unmarkedLinks(R: RowContract, p: MarkedPath): string[] {
  const out: string[] = [];
  let row = R;
  for (const [i, l] of p.links.entries()) {
    const c = row.columns.get(l.name);
    if (!c) break;
    if (c.occurs === "maybe" && !l.maybe) out.push(linkPath(p, i));
    if (c.type.kind !== "row") break;
    row = c.type.row;
  }
  return out;
}
