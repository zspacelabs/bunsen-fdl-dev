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
 *
 * A caller's value is a plain document of its definition's kind: it holds no
 * references and no definitions, and is read as its kind before it is
 * substituted. Its problems are reported at `values.<name>`.
 */
import {
  fits,
  isMap,
  isName,
  type ReadError,
  type RowContract,
  readColumn,
  readConfig,
  readRowContract,
  readSig,
  readValueType,
} from "@fdl/model";

/** The definition kinds, in their canonical order. */
export const DEFINITION_KINDS = ["sig", "type", "column", "row", "config"] as const;

export type DefinitionKind = (typeof DEFINITION_KINDS)[number];

/** Why a definition's name is refused. */
const NOT_A_NAME = "a definition name is a Name, an ASCII identifier: a letter or _, then letters, digits and _";

/** Values for a template's public definitions, by name. */
export type TemplateValues = Readonly<Record<string, unknown>>;

type DocMap = Record<string, unknown>;

/** The keys of a definition record. */
const RECORD_KEYS = ["description", "value", "bound", "public"];

/** Where a caller's value `name` is reported. */
function valuesPath(name: string): string {
  return `values.${name}`;
}

interface Definition {
  readonly kind: DefinitionKind;
  readonly name: string;
  /** Its value; undefined when it is unbound (already reported). */
  readonly body: unknown;
  readonly scope: Scope;
  readonly path: string;
  /** Where its value was given: `<path>.value`, or `values.<name>`, for a caller's value. */
  readonly valuePath: string;
  /** An entry of an environment given from outside: its value is checked when a reference reaches it. */
  readonly outside?: true;
  /** A name defined in several groups of one block: already reported, so a reference to it gives nothing. */
  readonly ambiguous?: true;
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
  /**
   * On the outermost scope: how many references gave nothing, quietly, since
   * what they name is already reported (unbound, refused or defined twice).
   * A value holding one is not read as its kind: that would report it again.
   */
  readonly nothing?: { count: number };
  /** On the outermost scope of a caller's value: it is a plain document, so a reference or a block in it is refused. */
  readonly callerValue?: true;
}

/** The caller's values for the interface, read before any is substituted. */
interface GivenValues {
  /** The values read as their kind, as the caller wrote them. */
  readonly accepted: ReadonlyMap<string, unknown>;
  /** The names whose values were refused: their definitions give nothing. */
  readonly refused: ReadonlySet<string>;
  /** Template validity alone: a public definition with no value is not a problem. */
  readonly unboundAllowed?: true;
}

const NO_VALUES: GivenValues = { accepted: new Map(), refused: new Set() };

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

function err(errs: ReadError[], path: string, message: string): void {
  errs.push({ path: path || "(root)", message });
}

function isKind(k: string): k is DefinitionKind {
  return (DEFINITION_KINDS as readonly string[]).includes(k);
}

/** `{$ref: name}`: a map whose only key is `$ref`, whatever its name holds (a name that isn't text is refused). */
function isRef(x: unknown): x is { $ref: unknown } {
  return isMap(x) && Object.keys(x).length === 1 && "$ref" in x;
}

/**
 * `template_to_doc(t, values)`: the document a template stands for, every
 * reference replaced by what it names and every `$definitions` block
 * removed. Problems are pushed onto `errs`, with their paths in the template,
 * a caller's value's at `values.<name>`, and an environment entry's at
 * `$env[d].<name>`.
 */
export function templateToDoc(
  doc: unknown,
  values: TemplateValues = {},
  errs: ReadError[] = [],
  env: DefinitionEnv | null = null,
): unknown {
  const from = errs.length;
  const given = readValues(doc, values, errs);
  const out = expandFlow(doc, envScope(env, errs), "", errs, given);
  dedupe(errs, from);
  return out;
}

/**
 * Template validity: the problems that make a template invalid, with their
 * paths in the template (an environment entry's at `$env[d].<name>`); empty
 * when it is valid. Validity is about names only: every reference resolves,
 * in every definition, used or not; no name is defined twice in a block; no
 * definition depends on itself; every value and bound is of its group's
 * kind; private definitions have values; and each value fits its bound. A
 * public definition with no value is not a problem: a template with unbound
 * definitions is valid, though it can't yet become a document.
 */
export function templateValidity(doc: unknown, env: DefinitionEnv | null = null): ReadError[] {
  const errs: ReadError[] = [];
  expandFlow(doc, envScope(env, errs), "", errs, { ...NO_VALUES, unboundAllowed: true });
  dedupe(errs, 0);
  return errs;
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
  let scope: Scope = { parent: null, defs: new Map(), active: new Set(), nothing: { count: 0 } };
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
        name,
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

/**
 * Reads the caller's values, before any is substituted. Each must name a
 * public root definition of `doc`, and be a plain document of its kind: no
 * reference and no `$definitions` in it, and read as its kind. A config keeps
 * the documents' escape: `$$ref` is a literal `$ref` key. Problems are
 * reported at `values.<name>`; a refused value is not substituted.
 */
function readValues(doc: unknown, values: TemplateValues, errs: ReadError[]): GivenValues {
  const block = isMap(doc) && isMap(doc.$definitions) ? doc.$definitions : {};
  const accepted = new Map<string, unknown>();
  const refused = new Set<string>();
  for (const [name, value] of Object.entries(values)) {
    const path = valuesPath(name);
    const kinds = DEFINITION_KINDS.filter((k) => isMap(block[k]) && Object.hasOwn(block[k], name));
    const kind = kinds[0];
    if (!kind) err(errs, path, `'${name}' is not in the template's interface`);
    else if ((block[kind] as Record<string, DocMap>)[name]?.public !== true) {
      err(errs, path, `'${name}' is private: not in the template's interface`);
    }
    // A name defined in several groups is reported where it is defined; its value goes nowhere.
    if (!kind || kinds.length > 1 || (block[kind] as Record<string, DocMap>)[name]?.public !== true) continue;
    const before = errs.length;
    const v = slot(kind, value, callerScope(), path, errs, NO_VALUES);
    if (errs.length === before) readAsKind(kind, v, path, errs);
    if (errs.length > before) refused.add(name);
    else accepted.set(name, value);
  }
  return { accepted, refused };
}

/** The scope a caller's value is read in: none of the template's names, and no references at all. */
function callerScope(): Scope {
  return { parent: null, defs: new Map(), callerValue: true };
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
 * kind, description, bound and value, in the canonical group order (sig,
 * type, column, row, config), and within a group in the order they are
 * written. Those with no value are `unbound(t)`: a caller must give each one
 * a value. Malformed definitions are skipped; `templateToDoc` reports them.
 */
export function templateInterface(doc: unknown): InterfaceEntry[] {
  const block = isMap(doc) && isMap(doc.$definitions) ? doc.$definitions : {};
  const out: InterfaceEntry[] = [];
  for (const kind of DEFINITION_KINDS) {
    const defs = block[kind];
    if (!isMap(defs)) continue;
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
  if (isRef(x)) {
    if (typeof x.$ref === "string") out.add(x.$ref);
  } else if (Array.isArray(x)) for (const e of x) refsIn(e, out);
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
function scopeOf(node: unknown, parent: Scope, path: string, errs: ReadError[], given: GivenValues): Scope {
  if (!isMap(node) || !("$definitions" in node)) return parent;
  const blockPath = join(path, "$definitions");
  if (outermost(parent).callerValue) {
    err(errs, blockPath, "a caller's value is a plain document of its kind: it holds no definitions");
    return parent;
  }
  // The document's root block is the one at path "": every other block is nested.
  const isRoot = path === "";
  const scope: Scope = { parent, defs: new Map() };
  const block = isMap(node.$definitions) ? node.$definitions : {};
  for (const kind of Object.keys(block)) {
    if (!isKind(kind)) {
      err(errs, join(blockPath, kind), `unknown definition kind; expected one of: ${DEFINITION_KINDS.join(", ")}`);
    }
  }
  // Every definition, in the canonical group order.
  const all: Definition[] = [];
  const bounded: [Definition, unknown][] = [];
  for (const kind of DEFINITION_KINDS) {
    const defs = block[kind];
    for (const [name, d] of Object.entries(isMap(defs) ? defs : {})) {
      const def = readDefinition(kind, name, d, scope, join(join(blockPath, kind), name), isRoot, errs, given);
      all.push(def);
      if (def.body !== undefined && isMap(d) && "bound" in d && kind !== "config") bounded.push([def, d.bound]);
    }
  }
  // A name is defined once in a block, whatever its group. One defined in
  // several groups is one problem, listing every definition of it in the
  // canonical group order, none singled out; a reference to it gives nothing.
  const byName = new Map<string, Definition[]>();
  for (const def of all) byName.set(def.name, [...(byName.get(def.name) ?? []), def]);
  for (const [name, defs] of byName) {
    const first = defs[0] as Definition;
    if (defs.length === 1) {
      scope.defs.set(name, first);
      continue;
    }
    const where = defs.map((d) => d.path).join(", ");
    err(
      errs,
      blockPath,
      `'${name}' is defined in ${defs.length} groups of one block: ${where}; a name is defined once`,
    );
    scope.defs.set(name, { ...first, body: undefined, ambiguous: true });
  }
  // Every definition is checked, used or not: each reference in it must
  // resolve, and its value must be of its group's kind. A value that is a
  // reference is checked where its definition is, so its problems are not
  // reported twice.
  const read = new Map<Definition, RowContract | null>();
  for (const def of all) {
    if (def.body === undefined) continue;
    const before = errs.length;
    const quiet = nothingCount(def.scope);
    const v = slot(def.kind, def.body, def.scope, def.valuePath, errs, given);
    // A value whose references failed, or gave nothing, is already refused; reading it would only repeat that.
    if (v === null || errs.length > before || nothingCount(def.scope) > quiet) continue;
    read.set(def, readAsKind(def.kind, v, def.valuePath, isRef(def.body) ? [] : errs));
  }
  // value ≤ bound, on the two with their references resolved. A bound that
  // isn't of its group's kind is refused, never skipped.
  for (const [def, bound] of bounded) {
    const boundPath = join(def.path, "bound");
    const quiet = nothingCount(scope);
    const b = slot(def.kind, bound, scope, boundPath, errs, given);
    const rb =
      b === null || nothingCount(scope) > quiet ? null : readAsKind(def.kind, b, boundPath, isRef(bound) ? [] : errs);
    const rv = read.get(def);
    if (rv && rb && fits(rv, rb).length) err(errs, def.path, "its value doesn't fit its bound");
  }
  return scope;
}

/**
 * One definition of a block: a record `{description?, value?, bound?,
 * public?}`. A public root definition takes the caller's value, if given. A
 * definition that isn't a well-formed record is refused, and gives nothing.
 */
function readDefinition(
  kind: DefinitionKind,
  name: string,
  d: unknown,
  scope: Scope,
  p: string,
  isRoot: boolean,
  errs: ReadError[],
  given: GivenValues,
): Definition {
  // A definition refused here is already reported: its uses give nothing.
  const broken: Definition = { kind, name, body: undefined, scope, path: p, valuePath: join(p, "value") };
  // A refused name is still defined, so its uses resolve and say nothing more.
  if (!isName(name)) err(errs, p, NOT_A_NAME);
  const keys = isMap(d) ? Object.keys(d) : [];
  // A bare value written where a record stands: one problem, at the definition.
  if (!isMap(d) || (keys.length > 0 && !keys.some((k) => RECORD_KEYS.includes(k)))) {
    err(errs, p, `a definition is a record; to give it a value, write \`${name}: {value: …}\``);
    return broken;
  }
  const unknown = keys.filter((k) => !RECORD_KEYS.includes(k));
  for (const k of unknown) {
    err(errs, join(p, k), `unknown key '${k}'; a definition is {${RECORD_KEYS.join("?, ")}?}`);
  }
  if (unknown.length) return broken;
  if (kind === "config" && "bound" in d) err(errs, join(p, "bound"), "a config has no fit, so no bound");
  if (!isRoot && d.public === true) err(errs, join(p, "public"), "a nested definition is always private");
  const pub = isRoot && d.public === true;
  if (!pub && !("value" in d)) err(errs, p, "a private definition needs a value: mark it public, or give it one");
  // A caller's value replaces the default; one that was refused gives nothing.
  if (pub && given.refused.has(name)) return { ...broken, valuePath: valuesPath(name) };
  if (pub && given.accepted.has(name)) {
    const body = given.accepted.get(name);
    return { kind, name, body, scope: callerScope(), path: p, valuePath: valuesPath(name) };
  }
  if (d.value === undefined && pub && !given.unboundAllowed) err(errs, p, `'${name}' is unbound: give it a value`);
  // An unbound definition still shadows: its uses resolve to it, and give nothing.
  return { kind, name, body: d.value, scope, path: p, valuePath: join(p, "value") };
}

/**
 * A value of `kind`, read as its kind: a config as a `ConfigValue`, and the
 * others as the row fit compares them ({@link asRow}). Read problems are
 * pushed onto `errs` at `path`.
 */
function readAsKind(kind: DefinitionKind, x: unknown, path: string, errs: ReadError[]): RowContract | null {
  if (kind === "config") {
    readConfig(x, path, errs);
    return null;
  }
  return asRow(kind, x, path, errs);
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

type Expand = (x: unknown, scope: Scope, path: string, errs: ReadError[], given: GivenValues) => unknown;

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
  given: GivenValues,
): unknown {
  if (kind === "config" && isMap(x) && "$$ref" in x) {
    const { $$ref, ...rest } = x;
    return { ...rest, $ref: $$ref };
  }
  if (!isRef(x)) return EXPAND[kind](x, scope, path, errs, given);
  const refPath = join(path, "$ref");
  if (outermost(scope).callerValue) {
    err(errs, refPath, "a caller's value is a plain document of its kind: it holds no references");
    return null;
  }
  if (typeof x.$ref !== "string") {
    err(errs, refPath, "a reference's name is text");
    return null;
  }
  const def = lookup(scope, x.$ref);
  if (!def) {
    err(errs, refPath, `no definition '${x.$ref}' in scope`);
    return null;
  }
  if (def.ambiguous) return gaveNothing(scope);
  if (def.kind !== kind) {
    err(errs, refPath, `'${x.$ref}' is a ${def.kind}; this slot takes a ${kind}`);
    return null;
  }
  // A definition with no value (unbound, or refused) is already reported: its uses give nothing.
  if (def.body === undefined) return gaveNothing(scope);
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
  const quiet = nothingCount(def.scope);
  const out = slot(kind, def.body, def.scope, def.valuePath, errs, given);
  active.delete(def);
  // An environment's entry is checked against its kind where it is used, as a
  // template's own definitions are where they are defined.
  if (def.outside && out !== null && errs.length === before && nothingCount(def.scope) === quiet) {
    readAsKind(kind, out, def.valuePath, errs);
  }
  return out;
}

/** A reference to a definition already reported gives nothing, and is counted, so no value holding it is read again. */
function gaveNothing(scope: Scope): null {
  const n = outermost(scope).nothing;
  if (n) n.count++;
  return null;
}

function nothingCount(scope: Scope): number {
  return outermost(scope).nothing?.count ?? 0;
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

function expandRow(x: unknown, scope: Scope, path: string, errs: ReadError[], given: GivenValues): unknown {
  if (!isMap(x)) return x;
  const sc = scopeOf(x, scope, path, errs, given);
  const y = withoutDefs(x);
  if (isMap(y.columns)) {
    const cols: DocMap = {};
    for (const [c, col] of Object.entries(y.columns)) {
      cols[c] = slot("column", col, sc, join(join(path, "columns"), c), errs, given);
    }
    y.columns = cols;
  }
  return y;
}

function expandColumn(x: unknown, scope: Scope, path: string, errs: ReadError[], given: GivenValues): unknown {
  if (!isMap(x)) return x;
  const y = { ...x };
  if ("type" in y) y.type = slot("type", y.type, scope, join(path, "type"), errs, given);
  return y;
}

function expandType(x: unknown, scope: Scope, path: string, errs: ReadError[], given: GivenValues): unknown {
  if (!isMap(x)) return x;
  const y = { ...x };
  if ("sig" in y) y.sig = slot("sig", y.sig, scope, join(path, "sig"), errs, given);
  if ("row" in y) y.row = slot("row", y.row, scope, join(path, "row"), errs, given);
  if (isMap(y.list) && "of" in y.list) {
    y.list = { ...y.list, of: slot("type", y.list.of, scope, join(join(path, "list"), "of"), errs, given) };
  }
  if (Array.isArray(y.checks)) {
    y.checks = y.checks.map((c: unknown, i) =>
      isMap(c) && "config" in c
        ? { ...c, config: slot("config", c.config, scope, `${join(path, "checks")}[${i}].config`, errs, given) }
        : c,
    );
  }
  return y;
}

function expandTransaction(x: unknown, scope: Scope, path: string, errs: ReadError[], given: GivenValues): unknown {
  if (!isMap(x)) return x;
  const sc = scopeOf(x, scope, path, errs, given);
  const y = withoutDefs(x);
  if (isMap(y.op)) {
    const op = { ...y.op };
    const opPath = join(path, "op");
    for (const k of ["accepts", "yields"]) {
      if (k in op) op[k] = slot("row", op[k], sc, join(opPath, k), errs, given);
    }
    if ("config" in op) op.config = slot("config", op.config, sc, join(opPath, "config"), errs, given);
    y.op = op;
  }
  return y;
}

function expandFlow(x: unknown, scope: Scope, path: string, errs: ReadError[], given: GivenValues): unknown {
  if (!isMap(x)) return x;
  const sc = scopeOf(x, scope, path, errs, given);
  const y = withoutDefs(x);
  for (const k of ["accepts", "yields"]) {
    if (k in y) y[k] = slot("row", y[k], sc, join(path, k), errs, given);
  }
  if (Array.isArray(y.stages)) {
    y.stages = y.stages.map((t: unknown, i) => expandTransaction(t, sc, `${join(path, "stages")}[${i}]`, errs, given));
  }
  return y;
}
