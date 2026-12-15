/**
 * Templates: `interface`, `template_to_doc` and `template_signature` on the
 * plain document form.
 *
 * A template's `$definitions` are grouped by kind (`sig`, `type`, `column`,
 * `row`, `config`), one namespace of names per block, scoped to the subtree
 * that holds the block; `{$ref: name}` at a slot of that kind refers to one.
 * Every definition is a record `{description?, value?, bound?, public?}`. The
 * document root's definitions marked `public` are the template's interface:
 * a caller's value replaces the definition's own. A value must fit the
 * definition's bound.
 */
import {
  fits,
  isMap,
  isName,
  type ReadError,
  type RowContract,
  readColumn,
  readRowContract,
  readSig,
  readValueType,
} from "@fdl/model";

/** The definition kinds. */
export const DEFINITION_KINDS = ["sig", "type", "column", "row", "config"] as const;

export type DefinitionKind = (typeof DEFINITION_KINDS)[number];

/** Why a definition's name is refused. A refused name is still defined, so its uses resolve and say nothing more. */
const NOT_A_NAME = "a definition name is a Name, an ASCII identifier: a letter or _, then letters, digits and _";

/** Values for a template's public definitions, by name. */
export type TemplateValues = Readonly<Record<string, unknown>>;

type DocMap = Record<string, unknown>;

interface Definition {
  readonly kind: DefinitionKind;
  /** Its value; undefined when it is unbound (already reported). */
  readonly body: unknown;
  readonly scope: Scope;
  readonly path: string;
  /** Where its value was given: `<path>.value`, or the name, for a caller's value. */
  readonly valuePath: string;
  /** An entry of an environment given from outside: its value is checked when a reference reaches it. */
  readonly outside?: true;
}

/** One definition given from outside the template: its kind and its value. */
export interface EnvEntry {
  readonly kind: DefinitionKind;
  readonly value: unknown;
}

/**
 * A definition environment: a map of definitions by name, falling through to
 * its parent. Definition names resolve through a lexical chain of them: a
 * template's nested blocks are the inner links, its root block the next, and
 * the environment its user gives the outer ones. An entry's references
 * resolve in its own environment, never in the template's. Process and check
 * names are other namespaces, and never looked up here.
 */
export interface DefinitionEnv {
  readonly defs: Readonly<Record<string, EnvEntry>>;
  readonly parent?: DefinitionEnv | null;
}

interface Scope {
  readonly parent: Scope | null;
  readonly defs: Map<string, Definition>;
  /** On the outermost scope: the definitions being expanded, to refuse one that depends on itself. */
  readonly active?: Set<Definition>;
}

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

function err(errs: ReadError[], path: string, message: string): void {
  errs.push({ path: path || "(root)", message });
}

function isKind(k: string): k is DefinitionKind {
  return (DEFINITION_KINDS as readonly string[]).includes(k);
}

/** `{$ref: name}`. */
function isRef(x: unknown): x is { $ref: string } {
  return isMap(x) && Object.keys(x).length === 1 && typeof x.$ref === "string";
}

/**
 * `template_to_doc(t, values)`: the document a template stands for, every
 * reference replaced by what it names and every `$definitions` block
 * removed. Problems are pushed onto `errs`, with their paths in the template.
 */
export function templateToDoc(
  doc: unknown,
  values: TemplateValues = {},
  errs: ReadError[] = [],
  env: DefinitionEnv | null = null,
): unknown {
  const from = errs.length;
  checkValues(doc, values, errs);
  const out = expandFlow(doc, envScope(env, errs), "", errs, values);
  dedupe(errs, from);
  return out;
}

/**
 * The scope chain an environment makes, outermost last, above an empty root
 * that holds the definitions being expanded. Level d (0 is the innermost)
 * reports its entries at `$env[d].<name>`. An entry of no definition kind is
 * refused; an entry's value is checked only when a reference reaches it.
 */
function envScope(env: DefinitionEnv | null, errs: ReadError[]): Scope {
  const levels: DefinitionEnv[] = [];
  for (let e = env; e; e = e.parent ?? null) levels.push(e);
  let scope: Scope = { parent: null, defs: new Map(), active: new Set() };
  for (let d = levels.length - 1; d >= 0; d--) {
    const level: Scope = { parent: scope, defs: new Map() };
    for (const [name, entry] of Object.entries((levels[d] as DefinitionEnv).defs)) {
      const path = `$env[${d}].${name}`;
      if (!isName(name)) err(errs, path, NOT_A_NAME);
      if (!isMap(entry) || !isKind(entry.kind as string) || !("value" in entry)) {
        err(errs, path, "an environment entry is {kind, value}, with a definition kind");
        continue;
      }
      const def: Definition = {
        kind: entry.kind,
        body: entry.value,
        scope: level,
        path,
        valuePath: path,
        outside: true,
      };
      level.defs.set(name, def);
    }
    scope = level;
  }
  return scope;
}

/** Refuses each name of `values` that isn't in the interface of `doc`. */
function checkValues(doc: unknown, values: TemplateValues, errs: ReadError[]): void {
  const block = isMap(doc) && isMap(doc.$definitions) ? doc.$definitions : {};
  for (const name of Object.keys(values)) {
    const kind = DEFINITION_KINDS.find((k) => isMap(block[k]) && name in block[k]);
    if (!kind) err(errs, name, `'${name}' is not in the template's interface`);
    else if ((block[kind] as Record<string, DocMap>)[name]?.public !== true) {
      err(errs, name, `'${name}' is private: not in the template's interface`);
    }
  }
}

/** Keeps each problem once: a definition reached from several places reports once. */
function dedupe(errs: ReadError[], from: number): void {
  const seen = new Set<string>();
  const kept = errs.slice(from).filter((e) => {
    const k = `${e.path}\u0000${e.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  errs.splice(from, errs.length - from, ...kept);
}

/** A public root definition: one entry of a template's interface. */
export interface InterfaceEntry {
  readonly name: string;
  readonly kind: DefinitionKind;
  readonly description: string | null;
  /** Its bound, as written; undefined if it has none. */
  readonly bound: unknown;
  /** Its default, as written (it may hold references); undefined if it is unbound. */
  readonly value: unknown;
  /** Its path in the template: `$definitions.<kind>.<name>`. */
  readonly path: string;
}

/**
 * `interface(t)`: the template's public root definitions, each one's name,
 * kind, description, bound and value, in the order they are written. Those
 * with no value are `unbound(t)`: a caller must give each one a value.
 * Malformed definitions are skipped; `templateToDoc` reports them.
 */
export function templateInterface(doc: unknown): InterfaceEntry[] {
  const block = isMap(doc) && isMap(doc.$definitions) ? doc.$definitions : {};
  const out: InterfaceEntry[] = [];
  for (const [kind, defs] of Object.entries(block)) {
    if (!isKind(kind) || !isMap(defs)) continue;
    for (const [name, d] of Object.entries(defs)) {
      if (!isMap(d) || d.public !== true) continue;
      out.push({
        name,
        kind,
        description: typeof d.description === "string" ? d.description : null,
        bound: d.bound,
        value: d.value,
        path: `$definitions.${kind}.${name}`,
      });
    }
  }
  return out;
}

/** A deep copy of plain data (non-finite numbers kept). */
function cloneDoc(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(cloneDoc);
  if (isMap(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, cloneDoc(v)]));
  return x;
}

/** The names a node refers to: every `{$ref: name}` in it. */
function refsIn(x: unknown, out: Set<string> = new Set()): Set<string> {
  if (isRef(x)) out.add(x.$ref);
  else if (Array.isArray(x)) for (const e of x) refsIn(e, out);
  else if (isMap(x)) for (const e of Object.values(x)) refsIn(e, out);
  return out;
}

/**
 * `template_signature(t)`: t without its stages, and without the private
 * root definitions nothing still reaches. What reaches a definition:
 * `accepts` and `yields`, the public definitions' value and bound, and every
 * definition kept, transitively.
 */
export function templateSignature(doc: unknown): DocMap {
  const out: DocMap = {};
  if (!isMap(doc)) return out;
  for (const k of ["label", "description", "$definitions", "accepts", "yields"]) {
    if (k in doc) out[k] = cloneDoc(doc[k]);
  }
  const block = out.$definitions;
  if (!isMap(block)) return out;
  const kindOf = new Map<string, string>();
  for (const [kind, defs] of Object.entries(block)) {
    if (isMap(defs)) for (const n of Object.keys(defs)) kindOf.set(n, kind);
  }
  const def = (n: string): DocMap => {
    const d = (block[kindOf.get(n) as string] as DocMap)[n];
    return isMap(d) ? d : {};
  };
  const keep = new Set<string>();
  const todo = [...refsIn(out.accepts), ...refsIn(out.yields)];
  for (const n of kindOf.keys()) if (def(n).public === true) todo.push(n);
  for (let n = todo.pop(); n !== undefined; n = todo.pop()) {
    if (keep.has(n) || !kindOf.has(n)) continue;
    keep.add(n);
    todo.push(...refsIn(def(n).value), ...refsIn(def(n).bound));
  }
  for (const [kind, defs] of Object.entries(block)) {
    if (isMap(defs)) for (const n of Object.keys(defs)) if (!keep.has(n)) delete defs[n];
    if (!isMap(defs) || !Object.keys(defs).length) delete block[kind];
  }
  if (!Object.keys(block).length) delete out.$definitions;
  return out;
}

/** Reads a node's `$definitions` block into a scope, or returns `parent` if it has none. */
function scopeOf(node: unknown, parent: Scope, path: string, errs: ReadError[], values: TemplateValues): Scope {
  if (!isMap(node) || !("$definitions" in node)) return parent;
  // The document's root block is the one at path "": every other block is nested.
  const isRoot = path === "";
  const scope: Scope = { parent, defs: new Map() };
  const block = isMap(node.$definitions) ? node.$definitions : {};
  const blockPath = join(path, "$definitions");
  const bounded: [Definition, unknown][] = [];
  for (const [kind, defs] of Object.entries(block)) {
    if (!isKind(kind)) {
      err(errs, join(blockPath, kind), `unknown definition kind; expected one of: ${DEFINITION_KINDS.join(", ")}`);
      continue;
    }
    for (const [name, d] of Object.entries(isMap(defs) ? defs : {})) {
      const p = join(join(blockPath, kind), name);
      if (!isName(name)) err(errs, p, NOT_A_NAME);
      if (scope.defs.has(name)) err(errs, p, `'${name}' is defined twice in this block`);
      if (!isMap(d) || Object.keys(d).some((k) => !["description", "value", "bound", "public"].includes(k))) {
        err(errs, p, "a definition is {description?, value?, bound?, public?}");
        continue;
      }
      if (kind === "config" && "bound" in d) err(errs, join(p, "bound"), "a config has no fit, so no bound");
      if (!isRoot && d.public === true) err(errs, join(p, "public"), "a nested definition is always private");
      const pub = isRoot && d.public === true;
      if (!pub && !("value" in d)) err(errs, p, "a private definition needs a value: mark it public, or give it one");
      const value = pub && name in values ? values[name] : d.value;
      if (value === undefined && pub) err(errs, p, `'${name}' is unbound: give it a value`);
      // An unbound definition still shadows: its uses resolve to it, and give nothing.
      const valuePath = pub && name in values ? name : join(p, "value");
      const def: Definition = { kind, body: value, scope, path: p, valuePath };
      scope.defs.set(name, def);
      if (value !== undefined && "bound" in d && kind !== "config") bounded.push([def, d.bound]);
    }
  }
  // Every definition is checked, used or not: each reference in it must
  // resolve, and its value must be of its group's kind. A value that is a
  // reference is checked where its definition is, so its problems are not
  // reported twice.
  const read = new Map<Definition, RowContract | null>();
  for (const def of scope.defs.values()) {
    if (def.body === undefined) continue;
    const before = errs.length;
    const v = slot(def.kind, def.body, scope, def.path, errs, values);
    // A value whose references failed is already refused; reading it would only repeat that.
    if (v === null || def.kind === "config" || errs.length > before) continue;
    read.set(def, asRow(def.kind, v, def.valuePath, isRef(def.body) ? [] : errs));
  }
  // value ≤ bound, on the two with their references resolved. A bound that
  // isn't of its group's kind is refused, never skipped.
  for (const [def, bound] of bounded) {
    if (def.kind === "config") continue;
    const boundPath = join(def.path, "bound");
    const b = slot(def.kind, bound, scope, boundPath, errs, values);
    const rb = b === null ? null : asRow(def.kind, b, boundPath, isRef(bound) ? [] : errs);
    const rv = read.get(def);
    if (rv && rb && fits(rv, rb).length) err(errs, def.path, "its value doesn't fit its bound");
  }
  return scope;
}

/**
 * A definition's value or bound, of `kind`, read as the row fit compares: a
 * row as itself, anything else as the one column `x` of a closed row. Read
 * problems are pushed onto `errs` at `path`.
 */
function asRow(
  kind: Exclude<DefinitionKind, "config">,
  x: unknown,
  path: string,
  errs: ReadError[],
): RowContract | null {
  if (kind === "row") return readRowContract(x, path, errs);
  let c: ReturnType<typeof readColumn> = null;
  if (kind === "column") c = readColumn(x, path, errs);
  else {
    const sig = kind === "sig" ? readSig(x, path, errs) : null;
    const type = kind === "type" ? readValueType(x, path, errs) : sig && { kind: "leaf" as const, sig, checks: [] };
    c = type && { occurs: "always", type };
  }
  return c && { undeclared: "deny", columns: new Map([["x", c]]) };
}

function lookup(scope: Scope | null, name: string): Definition | null {
  for (let s = scope; s; s = s.parent) {
    const d = s.defs.get(name);
    if (d) return d;
  }
  return null;
}

type Expand = (x: unknown, scope: Scope, path: string, errs: ReadError[], values: TemplateValues) => unknown;

const EXPAND: Readonly<Record<DefinitionKind, Expand>> = {
  sig: (x) => x,
  config: (x) => x,
  type: (x, sc, p, e, v) => expandType(x, sc, p, e, v),
  column: (x, sc, p, e, v) => expandColumn(x, sc, p, e, v),
  row: (x, sc, p, e, v) => expandRow(x, sc, p, e, v),
};

/**
 * A slot of `kind`: a reference, or a value written in place. In a config, a
 * map whose key is `$$ref` is the escape for a literal `$ref` key.
 */
function slot(
  kind: DefinitionKind,
  x: unknown,
  scope: Scope,
  path: string,
  errs: ReadError[],
  values: TemplateValues,
): unknown {
  if (kind === "config" && isMap(x) && "$$ref" in x) {
    const { $$ref, ...rest } = x;
    return { ...rest, $ref: $$ref };
  }
  if (!isRef(x)) return EXPAND[kind](x, scope, path, errs, values);
  const def = lookup(scope, x.$ref);
  if (!def) {
    err(errs, join(path, "$ref"), `no definition '${x.$ref}' in scope`);
    return null;
  }
  if (def.kind !== kind) {
    err(errs, join(path, "$ref"), `'${x.$ref}' is a ${def.kind}; this slot takes a ${kind}`);
    return null;
  }
  if (def.body === undefined) return null;
  // A definition reached again while it is being expanded depends on itself,
  // directly or through the definitions its value refers to. Its body goes
  // through `slot`, so a config's `$$ref` escape is undone there too.
  const active = outermost(scope).active ?? new Set<Definition>();
  if (active.has(def)) {
    err(errs, def.path, `'${x.$ref}' depends on itself`);
    return null;
  }
  active.add(def);
  const before = errs.length;
  const out = slot(kind, def.body, def.scope, def.path, errs, values);
  active.delete(def);
  // An environment's entry is checked against its kind where it is used, as a
  // template's own definitions are where they are defined.
  if (def.outside && out !== null && kind !== "config" && errs.length === before) {
    asRow(kind, out, def.valuePath, errs);
  }
  return out;
}

function outermost(scope: Scope): Scope {
  let s = scope;
  while (s.parent) s = s.parent;
  return s;
}

function withoutDefs(x: DocMap): DocMap {
  const { $definitions: _, ...y } = x;
  return y;
}

function expandRow(x: unknown, scope: Scope, path: string, errs: ReadError[], values: TemplateValues): unknown {
  if (!isMap(x)) return x;
  const sc = scopeOf(x, scope, path, errs, values);
  const y = withoutDefs(x);
  if (isMap(y.columns)) {
    const cols: DocMap = {};
    for (const [c, col] of Object.entries(y.columns)) {
      cols[c] = slot("column", col, sc, join(join(path, "columns"), c), errs, values);
    }
    y.columns = cols;
  }
  return y;
}

function expandColumn(x: unknown, scope: Scope, path: string, errs: ReadError[], values: TemplateValues): unknown {
  if (!isMap(x)) return x;
  const y = { ...x };
  if ("type" in y) y.type = slot("type", y.type, scope, join(path, "type"), errs, values);
  return y;
}

function expandType(x: unknown, scope: Scope, path: string, errs: ReadError[], values: TemplateValues): unknown {
  if (!isMap(x)) return x;
  const y = { ...x };
  if ("sig" in y) y.sig = slot("sig", y.sig, scope, join(path, "sig"), errs, values);
  if ("row" in y) y.row = slot("row", y.row, scope, join(path, "row"), errs, values);
  if (isMap(y.list) && "of" in y.list) {
    y.list = { ...y.list, of: slot("type", y.list.of, scope, join(join(path, "list"), "of"), errs, values) };
  }
  if (Array.isArray(y.checks)) {
    y.checks = y.checks.map((c: unknown, i) =>
      isMap(c) && "config" in c
        ? { ...c, config: slot("config", c.config, scope, `${join(path, "checks")}[${i}].config`, errs, values) }
        : c,
    );
  }
  return y;
}

function expandTransaction(x: unknown, scope: Scope, path: string, errs: ReadError[], values: TemplateValues): unknown {
  if (!isMap(x)) return x;
  const sc = scopeOf(x, scope, path, errs, values);
  const y = withoutDefs(x);
  if (isMap(y.op)) {
    const op = { ...y.op };
    const opPath = join(path, "op");
    for (const k of ["accepts", "yields"]) {
      if (k in op) op[k] = slot("row", op[k], sc, join(opPath, k), errs, values);
    }
    if ("config" in op) op.config = slot("config", op.config, sc, join(opPath, "config"), errs, values);
    y.op = op;
  }
  return y;
}

function expandFlow(x: unknown, scope: Scope, path: string, errs: ReadError[], values: TemplateValues): unknown {
  if (!isMap(x)) return x;
  const sc = scopeOf(x, scope, path, errs, values);
  const y = withoutDefs(x);
  for (const k of ["accepts", "yields"]) {
    if (k in y) y[k] = slot("row", y[k], sc, join(path, k), errs, values);
  }
  if (Array.isArray(y.stages)) {
    y.stages = y.stages.map((t: unknown, i) => expandTransaction(t, sc, `${join(path, "stages")}[${i}]`, errs, values));
  }
  return y;
}
