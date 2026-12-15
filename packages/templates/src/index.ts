/**
 * Templates: `interface`, `unbound`, `template_to_doc` and
 * `template_signature` on the plain document form, and template validity.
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
 * substituted. Its problems are reported under `$values.<name>`.
 *
 * Every problem carries its code (`@fdl/model`'s `PROBLEM_CODES`). A
 * reference to a value that failed (a refused caller's value, an unbound
 * definition, a name defined twice, a definition whose own value is refused)
 * adds no problem of its own: its slot is poisoned, and the rest of the value
 * that holds it is still checked, so one run reports every independent
 * problem, once.
 */
import {
  fits,
  formProblems,
  isMap,
  isName,
  type ProblemCode,
  type ReadError,
  type RowContract,
  readColumn,
  readConfig,
  readFlow,
  readRowContract,
  readSig,
  readValueType,
} from "@fdl/model";

/** The definition kinds, in their canonical order. */
export const DEFINITION_KINDS = ["sig", "type", "column", "row", "config"] as const;

export type DefinitionKind = (typeof DEFINITION_KINDS)[number];

/** Why a definition's name is refused. */
const NOT_A_NAME = "a definition name is a Name, an ASCII identifier: a letter or _, then letters, digits and _";

/** Why a caller's value with a reference or a block in it is refused. */
const PLAIN_VALUE = "a caller's value is a plain document of its kind: it holds no references and no definitions";

/** Values for a template's public definitions, by name. */
export type TemplateValues = Readonly<Record<string, unknown>>;

type DocMap = Record<string, unknown>;

/** The keys of a definition record. */
const RECORD_KEYS = ["description", "value", "bound", "public"];

/** Where a problem with the caller's value `name` is reported: under `$values.<name>`, as an environment's under `$env[d]`. */
function valuesPath(name: string): string {
  return `$values.${name}`;
}

interface Definition {
  readonly kind: DefinitionKind;
  readonly name: string;
  /** Its value; undefined when it gives nothing (unbound, refused or malformed: already reported, or allowed). */
  readonly body: unknown;
  readonly scope: Scope;
  readonly path: string;
  /** Where its value was given: `<path>.value`, or `$values.<name>`, for a caller's value. */
  readonly valuePath: string;
  /** Its value is the caller's: a bound it misses is reported at `$values.<name>`. */
  readonly callerValue?: true;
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

/** A definition, checked: its value expanded, and read as its kind (null for a config); null when it failed or gives nothing. */
type Checked = { readonly value: unknown; readonly read: RowContract | null } | null;

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

function err(errs: ReadError[], path: string, code: ProblemCode, message: string, related?: readonly string[]): void {
  const at = path || "(root)";
  errs.push(related?.length ? { path: at, code, message, related } : { path: at, code, message });
}

function isKind(k: unknown): k is DefinitionKind {
  return (DEFINITION_KINDS as readonly unknown[]).includes(k);
}

/** `{$ref: name}`: a map whose only key is `$ref`, whatever its name holds (a name that isn't text is refused). */
function isRef(x: unknown): x is { $ref: unknown } {
  return isMap(x) && Object.keys(x).length === 1 && "$ref" in x;
}

/** Whether `path` is `at`, or a path below it. */
function within(path: string, at: string): boolean {
  return path === at || path.startsWith(`${at}.`) || path.startsWith(`${at}[`);
}

/**
 * `template_to_doc(t, values)`: the document a template stands for, every
 * reference replaced by what it names and every `$definitions` block
 * removed. Problems are pushed onto `errs`, with their paths in the template,
 * a caller's value's under `$values.<name>`, and an environment entry's at
 * `$env[d].<name>`. A valid template whose body, outside any definition,
 * isn't of a flow document's form is invalid too: its form problems are
 * pushed, as `parse_template` finds them (a field rule broken is
 * `doc_to_ir`'s, not a problem here).
 */
export function templateToDoc(
  doc: unknown,
  values: TemplateValues = {},
  errs: ReadError[] = [],
  env: DefinitionEnv | null = null,
): unknown {
  const from = errs.length;
  const given = new Expansion(errs, NO_VALUES).readValues(doc, values);
  const out = new Expansion(errs, given).flow(doc, envScope(env, errs));
  dedupe(errs, from);
  if (errs.length === from) {
    // The result is a document: a body malformed outside any definition
    // makes the template invalid. Its form only; its field rules are
    // doc_to_ir's.
    const read: ReadError[] = [];
    readFlow(out, "", read);
    errs.push(...formProblems(read));
  }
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
  new Expansion(errs, { ...NO_VALUES, unboundAllowed: true }).flow(doc, envScope(env, errs));
  dedupe(errs, 0);
  return errs;
}

/**
 * The scope chain an environment makes, outermost last, above an empty root.
 * Level d (0 is the innermost) reports its entries at `$env[d].<name>`. An
 * entry that isn't `{kind, value}` with a definition kind is refused; an
 * entry's value is checked only when a reference reaches it.
 */
function envScope(env: DefinitionEnv | null, errs: ReadError[]): Scope {
  const levels: DefinitionEnv[] = [];
  for (let e = env; e; e = e.parent ?? null) levels.push(e);
  let scope: Scope = { parent: null, defs: new Map() };
  for (let d = levels.length - 1; d >= 0; d--) {
    const level: Scope = { parent: scope, defs: new Map() };
    for (const [name, entry] of Object.entries((levels[d] as DefinitionEnv).defs)) {
      const path = `$env[${d}].${name}`;
      const why = "an environment entry is {kind, value}, with a definition kind";
      if (!isName(name)) err(errs, path, "bad_name", NOT_A_NAME);
      if (!isMap(entry)) err(errs, path, "wrong_kind", why);
      else if (!("kind" in entry) || !("value" in entry)) err(errs, path, "missing_field", why);
      else if (!isKind(entry.kind)) err(errs, path, "unknown_variant", why);
      else level.defs.set(name, { kind: entry.kind, name, body: entry.value, scope: level, path, valuePath: path });
    }
    scope = level;
  }
  return scope;
}

/** The scope a caller's value is read in: none of the template's names, and no references at all. */
function callerScope(): Scope {
  return { parent: null, defs: new Map(), callerValue: true };
}

/** Keeps each problem once. */
function dedupe(errs: ReadError[], from: number): void {
  const seen = new Set<string>();
  const kept = errs.slice(from).filter((e) => {
    const k = JSON.stringify([e.path, e.code, e.message, e.related ?? []]);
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
 * written. It is defined for a valid template only: for an invalid one it
 * gives null, and pushes the template's validity problems onto `errs`.
 */
export function templateInterface(
  doc: unknown,
  errs: ReadError[] = [],
  env: DefinitionEnv | null = null,
): InterfaceEntry[] | null {
  if (!isValid(doc, errs, env)) return null;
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

/**
 * `unbound(t)`: the entries of `interface(t)` with no value, each of which a
 * caller must give one. For an invalid template, null, with its validity
 * problems pushed onto `errs`.
 */
export function templateUnbound(
  doc: unknown,
  errs: ReadError[] = [],
  env: DefinitionEnv | null = null,
): InterfaceEntry[] | null {
  return templateInterface(doc, errs, env)?.filter((e) => e.value === undefined) ?? null;
}

/** Whether a template is valid; if not, its validity problems are pushed onto `errs`. */
function isValid(doc: unknown, errs: ReadError[], env: DefinitionEnv | null): boolean {
  const problems = templateValidity(doc, env);
  errs.push(...problems);
  return problems.length === 0;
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
 * definition kept, transitively. It is defined for a valid template only:
 * for an invalid one it gives null, and pushes the template's validity
 * problems onto `errs`.
 */
export function templateSignature(
  doc: unknown,
  errs: ReadError[] = [],
  env: DefinitionEnv | null = null,
): DocMap | null {
  if (!isValid(doc, errs, env)) return null;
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

function outermost(scope: Scope): Scope {
  let s = scope;
  while (s.parent) s = s.parent;
  return s;
}

function withoutDefs(x: DocMap): DocMap {
  const { $definitions: _, ...y } = x;
  return y;
}

/**
 * One expansion of a template: its blocks read, every definition checked
 * once, and its references replaced. Problems go to `errs`.
 *
 * A slot that can't be filled (a reference that doesn't resolve, or that
 * names a value that failed) is poisoned: it gives null, and its path is
 * recorded in the list of the value being expanded. Reading that value as
 * its kind leaves out every problem at or below a poisoned slot: each would
 * repeat one already reported, or report a value already refused, or allowed
 * to be missing.
 */
class Expansion {
  /** Each definition checked so far, and what it gave. */
  private readonly checked = new Map<Definition, Checked>();
  /** The definitions being checked, innermost last: one reached again depends on itself. */
  private readonly active: Definition[] = [];
  /** The definitions already reported as depending on themselves. */
  private readonly cyclic = new Set<Definition>();

  constructor(
    private readonly errs: ReadError[],
    private readonly given: GivenValues,
  ) {}

  /**
   * Reads the caller's values, before any is substituted. Each must name a
   * public root definition of `doc`, and be a plain document of its kind: no
   * reference and no `$definitions` in it, and read as its kind. A config
   * keeps the documents' escape: `$$ref` is a literal `$ref` key. Problems
   * are reported under `$values.<name>`; a refused value is not substituted.
   */
  readValues(doc: unknown, values: TemplateValues): GivenValues {
    const block = isMap(doc) && isMap(doc.$definitions) ? doc.$definitions : {};
    const accepted = new Map<string, unknown>();
    const refused = new Set<string>();
    for (const [name, value] of Object.entries(values)) {
      const path = valuesPath(name);
      const kinds = DEFINITION_KINDS.filter((k) => isMap(block[k]) && Object.hasOwn(block[k], name));
      const kind = kinds[0];
      const isPublic = kind !== undefined && (block[kind] as Record<string, DocMap>)[name]?.public === true;
      if (!kind) err(this.errs, path, "not_in_interface", `'${name}' is not in the template's interface`);
      else if (!isPublic) err(this.errs, path, "not_public", `'${name}' is private: not in the template's interface`);
      // A name defined in several groups is reported where it is defined; its value goes nowhere.
      if (!kind || kinds.length > 1 || !isPublic) continue;
      const before = this.errs.length;
      let v = value;
      // A block in a caller's value is refused at its key, whatever the kind; the rest is still read.
      if (isMap(value) && Object.hasOwn(value, "$definitions")) {
        err(this.errs, join(path, "$definitions"), "definitions_in_caller_value", PLAIN_VALUE);
        v = withoutDefs(value);
      }
      this.read(kind, v, callerScope(), path);
      if (this.errs.length > before) refused.add(name);
      else accepted.set(name, value);
    }
    return { accepted, refused };
  }

  /** A flow template: its root block, its rows and its stages. */
  flow(x: unknown, scope: Scope): unknown {
    if (!isMap(x)) return x;
    const sc = this.scopeOf(x, scope, "");
    const y = withoutDefs(x);
    // The document's own slots: a poisoned one gives null, in a document already refused (or, unbound, not yet one).
    const poisoned: string[] = [];
    for (const k of ["accepts", "yields"]) {
      if (k in y) y[k] = this.slot("row", y[k], sc, k, poisoned);
    }
    if (Array.isArray(y.stages)) y.stages = y.stages.map((t: unknown, i) => this.transaction(t, sc, `stages[${i}]`));
    return y;
  }

  /**
   * A value of `kind` at `path`, expanded in `scope` and read as its kind,
   * leaving out the problems at or below a poisoned slot. Gives the expanded
   * value, what it reads as (null for a config), and whether it failed: a
   * problem of its own, or a poisoned slot.
   */
  private read(
    kind: DefinitionKind,
    x: unknown,
    scope: Scope,
    path: string,
  ): { value: unknown; read: RowContract | null; failed: boolean } {
    const poisoned: string[] = [];
    const value = this.slot(kind, x, scope, path, poisoned);
    const found: ReadError[] = [];
    const read = readAsKind(kind, value, path, found);
    // A value that is a reference was read where its definition is: reading it again would repeat that.
    const own = isRef(x) ? [] : found.filter((e) => !poisoned.some((p) => within(e.path, p)));
    this.errs.push(...own);
    return { value, read, failed: poisoned.length > 0 || own.length > 0 };
  }

  /** A definition's value, expanded and read as its kind, once; null when it gives nothing or failed. */
  private check(def: Definition): Checked {
    if (this.checked.has(def)) return this.checked.get(def) as Checked;
    if (def.body === undefined) {
      this.checked.set(def, null);
      return null;
    }
    const at = this.active.indexOf(def);
    if (at >= 0) {
      this.selfDependent(this.active.slice(at));
      return null;
    }
    this.active.push(def);
    const r = this.read(def.kind, def.body, def.scope, def.valuePath);
    this.active.pop();
    const out: Checked = r.failed ? null : { value: r.value, read: r.read };
    this.checked.set(def, out);
    return out;
  }

  /** Each definition of a cycle depends on itself: one problem at each, naming the others in the cycle's order. */
  private selfDependent(cycle: readonly Definition[]): void {
    cycle.forEach((def, i) => {
      if (this.cyclic.has(def)) return;
      this.cyclic.add(def);
      const others = [...cycle.slice(i + 1), ...cycle.slice(0, i)].map((d) => d.path);
      err(this.errs, def.path, "depends_on_itself", `'${def.name}' depends on itself`, others);
    });
  }

  /**
   * A slot of `kind`: a reference, or a value written in place. In a config, a
   * map whose key is `$$ref` is the escape for a literal `$ref` key. A slot
   * that can't be filled is recorded in `poisoned`, and gives null.
   */
  private slot(kind: DefinitionKind, x: unknown, scope: Scope, path: string, poisoned: string[]): unknown {
    if (kind === "config" && isMap(x) && "$$ref" in x) {
      const { $$ref, ...rest } = x;
      return { ...rest, $ref: $$ref };
    }
    if (!isRef(x)) return this.expand(kind, x, scope, path, poisoned);
    const refPath = join(path, "$ref");
    const poison = (code?: ProblemCode, message?: string): null => {
      if (code && message) err(this.errs, refPath, code, message);
      poisoned.push(path);
      return null;
    };
    if (outermost(scope).callerValue) return poison("reference_in_caller_value", PLAIN_VALUE);
    if (typeof x.$ref !== "string") return poison("wrong_kind", "a reference's name is text");
    const def = lookup(scope, x.$ref);
    if (!def) return poison("unresolved_reference", `no definition '${x.$ref}' in scope`);
    if (def.ambiguous) return poison();
    if (def.kind !== kind) {
      return poison("reference_kind_mismatch", `'${x.$ref}' is a ${def.kind}; this slot takes a ${kind}`);
    }
    // A value that failed is already reported (or, unbound, allowed): its uses give nothing more.
    const c = this.check(def);
    return c ? c.value : poison();
  }

  private expand(kind: DefinitionKind, x: unknown, scope: Scope, path: string, poisoned: string[]): unknown {
    switch (kind) {
      case "sig":
      case "config":
        return x;
      case "type":
        return this.type(x, scope, path, poisoned);
      case "column":
        return this.column(x, scope, path, poisoned);
      case "row":
        return this.row(x, scope, path, poisoned);
    }
  }

  /** Reads a node's `$definitions` block into a scope, and checks it; or returns `parent` if it has none. */
  private scopeOf(node: unknown, parent: Scope, path: string): Scope {
    if (!isMap(node) || !("$definitions" in node)) return parent;
    const blockPath = join(path, "$definitions");
    if (outermost(parent).callerValue) {
      err(this.errs, blockPath, "definitions_in_caller_value", PLAIN_VALUE);
      return parent;
    }
    // The document's root block is the one at path "": every other block is nested.
    const isRoot = path === "";
    const scope: Scope = { parent, defs: new Map() };
    if (!isMap(node.$definitions)) {
      err(this.errs, blockPath, "wrong_kind", "a $definitions block is a map of definition kinds to definitions");
    }
    const block = isMap(node.$definitions) ? node.$definitions : {};
    for (const [kind, defs] of Object.entries(block)) {
      if (!isKind(kind)) {
        const why = `unknown definition kind; expected one of: ${DEFINITION_KINDS.join(", ")}`;
        err(this.errs, join(blockPath, kind), "unknown_key", why);
      } else if (!isMap(defs)) {
        err(this.errs, join(blockPath, kind), "wrong_kind", "a group is a map of names to definitions");
      }
    }
    // Every definition, in the canonical group order, with its bound if it has one.
    const all: Definition[] = [];
    const bounded: [Definition, unknown][] = [];
    for (const kind of DEFINITION_KINDS) {
      const defs = block[kind];
      for (const [name, d] of Object.entries(isMap(defs) ? defs : {})) {
        const [def, bound] = this.definition(kind, name, d, scope, join(join(blockPath, kind), name), isRoot);
        all.push(def);
        if (bound !== undefined) bounded.push([def, bound]);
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
      const where = defs.map((d) => d.path);
      err(
        this.errs,
        blockPath,
        "duplicate_definition",
        `'${name}' is defined in ${defs.length} groups of one block: ${where.join(", ")}; a name is defined once`,
        where,
      );
      scope.defs.set(name, { ...first, body: undefined, ambiguous: true });
    }
    // Every definition is checked, used or not: each reference in it must
    // resolve, and its value must be of its group's kind.
    for (const def of all) this.check(def);
    // value ≤ bound, on the two with their references resolved. A bound that
    // isn't of its group's kind is refused, whether its definition has a value or not.
    for (const [def, bound] of bounded) {
      const boundPath = join(def.path, "bound");
      const b = this.read(def.kind, bound, scope, boundPath);
      const v = this.check(def);
      if (!b.failed && b.read && v?.read && fits(v.read, b.read).length) {
        const at = def.callerValue ? def.valuePath : def.path;
        err(this.errs, at, "outside_bound", "its value doesn't fit its bound", [boundPath]);
      }
    }
    return scope;
  }

  /**
   * One definition of a block, a record `{description?, value?, bound?,
   * public?}`, and its bound, if it has one and may. A public root definition
   * takes the caller's value, if given. A definition that isn't a
   * well-formed record is refused, and gives nothing.
   */
  private definition(
    kind: DefinitionKind,
    name: string,
    d: unknown,
    scope: Scope,
    p: string,
    isRoot: boolean,
  ): [Definition, unknown] {
    // A definition refused here is already reported: its uses give nothing.
    const broken: Definition = { kind, name, body: undefined, scope, path: p, valuePath: join(p, "value") };
    // A refused name is still defined, so its uses resolve and say nothing more.
    if (!isName(name)) err(this.errs, p, "bad_name", NOT_A_NAME);
    const keys = isMap(d) ? Object.keys(d) : [];
    // A bare value written where a record stands: one problem, at the definition.
    if (!isMap(d) || (keys.length > 0 && !keys.some((k) => RECORD_KEYS.includes(k)))) {
      const why = `a definition is a record; to give it a value, write \`${name}: {value: …}\``;
      err(this.errs, p, "bare_definition", why);
      return [broken, undefined];
    }
    const unknown = keys.filter((k) => !RECORD_KEYS.includes(k));
    for (const k of unknown) {
      err(this.errs, join(p, k), "unknown_key", `unknown key '${k}'; a definition is {${RECORD_KEYS.join("?, ")}?}`);
    }
    if (unknown.length) return [broken, undefined];
    // A record's own fields are of their kinds; a wrong one is refused, and the definition still stands.
    if ("description" in d && typeof d.description !== "string") {
      err(this.errs, join(p, "description"), "wrong_kind", "a definition's description is text");
    }
    if ("public" in d && typeof d.public !== "boolean") {
      err(this.errs, join(p, "public"), "wrong_kind", "public is true or false");
    }
    if (kind === "config" && "bound" in d) {
      err(this.errs, join(p, "bound"), "misplaced_key", "a config has no fit, so no bound");
    }
    const bound = kind !== "config" && "bound" in d ? d.bound : undefined;
    if (!isRoot && d.public === true) {
      err(this.errs, join(p, "public"), "misplaced_key", "a nested definition is always private");
    }
    const pub = isRoot && d.public === true;
    if (!pub && !("value" in d)) {
      err(this.errs, p, "missing_field", "a private definition needs a value: mark it public, or give it one");
    }
    // A caller's value replaces the default; one that was refused gives nothing.
    if (pub && this.given.refused.has(name)) return [{ ...broken, valuePath: valuesPath(name) }, bound];
    if (pub && this.given.accepted.has(name)) {
      const body = this.given.accepted.get(name);
      const scope = callerScope();
      return [{ kind, name, body, scope, path: p, valuePath: valuesPath(name), callerValue: true }, bound];
    }
    if (d.value === undefined && pub && !this.given.unboundAllowed) {
      err(this.errs, p, "unbound", `'${name}' is unbound: give it a value`);
    }
    // An unbound definition still shadows: its uses resolve to it, and give nothing.
    return [{ kind, name, body: d.value, scope, path: p, valuePath: join(p, "value") }, bound];
  }

  private row(x: unknown, scope: Scope, path: string, poisoned: string[]): unknown {
    if (!isMap(x)) return x;
    const sc = this.scopeOf(x, scope, path);
    const y = withoutDefs(x);
    if (isMap(y.columns)) {
      const cols: DocMap = {};
      for (const [c, col] of Object.entries(y.columns)) {
        cols[c] = this.slot("column", col, sc, join(join(path, "columns"), c), poisoned);
      }
      y.columns = cols;
    }
    return y;
  }

  private column(x: unknown, scope: Scope, path: string, poisoned: string[]): unknown {
    if (!isMap(x)) return x;
    const y = { ...x };
    if ("type" in y) y.type = this.slot("type", y.type, scope, join(path, "type"), poisoned);
    return y;
  }

  private type(x: unknown, scope: Scope, path: string, poisoned: string[]): unknown {
    if (!isMap(x)) return x;
    const y = { ...x };
    if ("sig" in y) y.sig = this.slot("sig", y.sig, scope, join(path, "sig"), poisoned);
    if ("row" in y) y.row = this.slot("row", y.row, scope, join(path, "row"), poisoned);
    if (isMap(y.list)) {
      const listPath = join(path, "list");
      const list = { ...y.list };
      if ("of" in list) list.of = this.slot("type", list.of, scope, join(listPath, "of"), poisoned);
      if (Array.isArray(list.checks)) list.checks = this.checks(list.checks, scope, listPath, poisoned);
      y.list = list;
    }
    if (Array.isArray(y.checks)) y.checks = this.checks(y.checks, scope, path, poisoned);
    return y;
  }

  /** The checks of a leaf or a list, at `path` (the node that holds them): each check's config is a slot. */
  private checks(checks: unknown[], scope: Scope, path: string, poisoned: string[]): unknown[] {
    return checks.map((c: unknown, i) =>
      isMap(c) && "config" in c
        ? { ...c, config: this.slot("config", c.config, scope, `${join(path, "checks")}[${i}].config`, poisoned) }
        : c,
    );
  }

  private transaction(x: unknown, scope: Scope, path: string): unknown {
    if (!isMap(x)) return x;
    const sc = this.scopeOf(x, scope, path);
    const y = withoutDefs(x);
    const poisoned: string[] = [];
    if (isMap(y.op)) {
      const op = { ...y.op };
      const opPath = join(path, "op");
      for (const k of ["accepts", "yields"]) {
        if (k in op) op[k] = this.slot("row", op[k], sc, join(opPath, k), poisoned);
      }
      if ("config" in op) op.config = this.slot("config", op.config, sc, join(opPath, "config"), poisoned);
      y.op = op;
    }
    return y;
  }
}
