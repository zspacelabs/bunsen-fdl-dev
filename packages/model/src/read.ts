/**
 * Reading documents into the IR. Every reader takes parsed YAML (plain data,
 * see `@fdl/yaml`), collects every problem into `errs` (path, code, message,
 * and the other paths it involves, if any), and returns null where it can't
 * build a value.
 */
import type { ProblemCode } from "./problems.js";
import type {
  AxisSize,
  Binding,
  CheckRef,
  Column,
  ConfigValue,
  DKind,
  DocFields,
  Flow,
  LimitName,
  Limits,
  MarkedPath,
  Op,
  OpenTransaction,
  ReadError,
  Row,
  RowContract,
  RowProcessContract,
  ScalarKind,
  ScalarSig,
  Sig,
  Transaction,
  Value,
  ValueNode,
  ValueType,
} from "./types.js";

/** fdl's element kinds: a closed list. */
export const DKINDS: readonly DKind[] = ["float", "int", "bool"];

/** fdl's dtypes, a closed list, each with its element kind. Any other dtype is refused. */
export const DTYPE_KINDS: Readonly<Record<string, DKind>> = {
  f64: "float",
  f32: "float",
  flex32: "float",
  f16: "float",
  bf16: "float",
  i64: "int",
  i32: "int",
  i16: "int",
  i8: "int",
  u64: "int",
  u32: "int",
  u16: "int",
  u8: "int",
  bool: "bool",
};

/** fdl's dtypes, in the order of the book's list. */
export const DTYPES: readonly string[] = Object.keys(DTYPE_KINDS);

export const SCALARS: readonly ScalarKind[] = ["bool", "i64", "u64", "f64", "string", "value_node"];

/** The limits each scalar kind allows. */
export const LIMITS: Readonly<Record<ScalarKind, readonly LimitName[]>> = {
  bool: [],
  value_node: [],
  i64: ["min", "max"],
  u64: ["min", "max"],
  f64: ["min", "max", "finite"],
  string: ["min_len", "max_len"],
};

/** A bound name (a process or a check): snake_case segments joined by `::`. */
export const BOUND_NAME = /^[a-z][a-z0-9_]*(::[a-z][a-z0-9_]*)*$/;

/** A plain map: a non-null object that isn't an array. */
export function isMap(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

export function isScalarKind(x: unknown): x is ScalarKind {
  return typeof x === "string" && (SCALARS as readonly string[]).includes(x);
}

/** A ValueNode: null, a boolean, a number, a string, a list of them, or a plain map of them. */
export function isValueNode(x: unknown): x is ValueNode {
  if (x === null || typeof x === "boolean" || typeof x === "string" || typeof x === "number") return true;
  if (Array.isArray(x)) return x.every(isValueNode);
  const proto = typeof x === "object" ? Object.getPrototypeOf(x) : undefined;
  if (proto === Object.prototype || proto === null) return Object.values(x as object).every(isValueNode);
  return false; // a date, or any other value outside the data model
}

/** The spelling of a Name: an ASCII identifier. */
export const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A Name (a column, namespace or definition name): an ASCII identifier, a
 * letter or `_`, then letters, digits and `_`. So `.` and `?`, which paths
 * reserve, and `$`, which templates reserve, are never part of one.
 */
export function isName(x: unknown): x is string {
  return typeof x === "string" && NAME.test(x);
}

/** A path: Names joined by `.`. */
export function isPath(x: unknown): x is string {
  return typeof x === "string" && x.split(".").every(isName);
}

/**
 * A marked path, as a transaction writes it: Names joined by `.`, each link
 * optionally ending in `?` (`a?.b`). Null if `x` isn't one.
 */
export function parseMarkedPath(x: unknown): MarkedPath | null {
  if (typeof x !== "string") return null;
  const links = x
    .split(".")
    .map((s) => (s.endsWith("?") ? { name: s.slice(0, -1), maybe: true } : { name: s, maybe: false }));
  if (!links.every((l) => isName(l.name))) return null;
  return { path: links.map((l) => l.name).join("."), links };
}

/** A marked path as written: `a?.b`. */
function written(p: MarkedPath): string {
  return p.links.map((l) => (l.maybe ? `${l.name}?` : l.name)).join(".");
}

/** `path.key`, or `key` at the root. */
export function joinPath(path: string, key: string | number): string {
  return path ? `${path}.${key}` : String(key);
}

function err(errs: ReadError[], path: string, code: ProblemCode, message: string, related?: readonly string[]): void {
  errs.push(
    related?.length ? { path: path || "(root)", code, message, related } : { path: path || "(root)", code, message },
  );
}

/** Refuses keys a form doesn't have. */
function onlyKeys(x: Record<string, unknown>, allowed: readonly string[], path: string, errs: ReadError[]): void {
  for (const k of Object.keys(x)) {
    if (!allowed.includes(k))
      err(errs, joinPath(path, k), "unknown_key", `unknown key '${k}'; expected one of: ${allowed.join(", ")}`);
  }
}

/** A closed choice is tagged by its key: exactly one key, a known one. */
function oneKey<K extends string>(x: unknown, variants: readonly K[], path: string, errs: ReadError[]): K | null {
  if (!isMap(x) || Object.keys(x).length !== 1) {
    err(errs, path, isMap(x) ? "not_one_variant" : "wrong_kind", `expected exactly one of: ${variants.join(", ")}`);
    return null;
  }
  const k = Object.keys(x)[0] as string;
  if (!(variants as readonly string[]).includes(k)) {
    err(errs, joinPath(path, k), "unknown_variant", `unknown variant '${k}'; expected one of: ${variants.join(", ")}`);
    return null;
  }
  return k as K;
}

/** The code for an enumerated field's value that isn't one of its words: an unknown word, or no word at all. */
function enumCode(x: unknown): ProblemCode {
  return typeof x === "string" ? "unknown_variant" : "wrong_kind";
}

/**
 * Which links of a path in a transaction may be marked `?` (`why`: the
 * message when a mark stands where it may not).
 */
interface PathForm {
  readonly marks: "any" | "last" | "none";
  readonly why?: string;
}

function readMarkedPath(x: unknown, path: string, errs: ReadError[], form: PathForm): MarkedPath | null {
  const p = parseMarkedPath(x);
  if (!p) {
    err(
      errs,
      path,
      "bad_path",
      "expected a path: Names (ASCII identifiers) joined by '.', each marked name? if it may be absent",
    );
    return null;
  }
  const marked = (form.marks === "last" ? p.links.slice(0, -1) : form.marks === "none" ? p.links : []).some(
    (l) => l.maybe,
  );
  if (marked) {
    err(errs, path, "misplaced_mark", form.why ?? "a mark ? stands where this path takes none");
    return null;
  }
  return p;
}

/**
 * Why a tensor or tensor_data of rank 0 is refused, for now: the value
 * library, burn, has no rank-0 tensor (Future Work).
 */
const NO_RANK_ZERO = "no rank 0, for now: burn, the value library, has no rank-0 tensor; give it at least one axis";

/**
 * A non-negative integer of a document's form (a rank, an axis, a length):
 * an integer, or a float with no fraction, within ±(2⁵³ − 1), as every
 * integer a document holds. One past the bound is `integer_out_of_range`;
 * anything else not a non-negative integer, `wrong_kind`.
 */
function readNatural(x: unknown, path: string, errs: ReadError[], wanted: string): number | null {
  if (!Number.isInteger(x) || (x as number) < 0) {
    err(errs, path, "wrong_kind", wanted);
    return null;
  }
  if (!isDocumentInteger(x)) {
    err(errs, path, "integer_out_of_range", `${x} is outside ±(2⁵³ − 1), the integers a document may hold for now`);
    return null;
  }
  return x as number;
}

function readRank(x: unknown, path: string, errs: ReadError[]): number | null {
  if (readNatural(x, path, errs, "rank must be a positive integer") === null) return null;
  if (x === 0) {
    err(errs, path, "rank_zero", NO_RANK_ZERO);
    return null;
  }
  return x as number;
}

/** `shape: [AxisSize]`: each axis a non-negative integer, or `_` (any size). */
function readShape(x: unknown, path: string, errs: ReadError[]): AxisSize[] | null {
  if (!Array.isArray(x)) {
    err(errs, path, "wrong_kind", "shape is a list: one size or _ per axis, such as [3, _, _]");
    return null;
  }
  if (x.length === 0) {
    err(errs, path, "rank_zero", NO_RANK_ZERO);
    return null;
  }
  const out: AxisSize[] = [];
  let ok = true;
  x.forEach((a, i) => {
    if (a === "_") out.push(a);
    else if (typeof a === "number") {
      const n = readNatural(a, `${path}[${i}]`, errs, "an axis is a non-negative integer or _");
      if (n === null) ok = false;
      else out.push(n);
    } else {
      if (typeof a === "string") {
        err(
          errs,
          `${path}[${i}]`,
          "named_axis",
          `axis '${a}': an axis is a size or _; named axes are not part of fdl yet`,
        );
      } else err(errs, `${path}[${i}]`, "wrong_kind", "an axis is a non-negative integer or _");
      ok = false;
    }
  });
  return ok ? out : null;
}

function readKind(x: unknown, path: string, errs: ReadError[]): DKind | null {
  if (typeof x !== "string" || !DKINDS.includes(x)) {
    const code = typeof x === "string" ? "unknown_variant" : x === undefined ? "missing_field" : "wrong_kind";
    err(errs, path, code, `dkind must be one of fdl's element kinds: ${DKINDS.join(", ")}`);
    return null;
  }
  return x;
}

function readDtype(x: unknown, path: string, errs: ReadError[]): string | null {
  if (typeof x !== "string" || !Object.hasOwn(DTYPE_KINDS, x)) {
    const code = typeof x === "string" ? "unknown_dtype" : x === undefined ? "missing_field" : "wrong_kind";
    err(errs, path, code, `dtype must be one of fdl's dtypes: ${DTYPES.join(", ")}`);
    return null;
  }
  return x;
}

/** Reads a tensor's dkind and dtype: each from fdl's lists, and the dkind the dtype's kind. */
function readElement(body: Record<string, unknown>, p: string, errs: ReadError[]): [DKind, string] | null {
  const dkind = readKind(body.dkind, joinPath(p, "dkind"), errs);
  const dtype = readDtype(body.dtype, joinPath(p, "dtype"), errs);
  if (dkind === null || dtype === null) return null;
  if (DTYPE_KINDS[dtype] !== dkind) {
    err(errs, joinPath(p, "dkind"), "dkind_mismatch", `dtype ${dtype} is of kind ${DTYPE_KINDS[dtype]}, not ${dkind}`, [
      joinPath(p, "dtype"),
    ]);
    return null;
  }
  return [dkind, dtype];
}

/** A ConfigValue: always a map. Omitted: `{}`. */
export function readConfig(x: unknown, path: string, errs: ReadError[]): ConfigValue {
  if (x === undefined || x === null) return {};
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a config is an object: {key: value, …}");
    return {};
  }
  if (!isValueNode(x)) {
    err(errs, path, "wrong_kind", "a config's values are ValueNodes: null, booleans, numbers, strings, lists and maps");
    return {};
  }
  return x as ConfigValue;
}

const SIG_VARIANTS = ["tensor", "tensor_data", "ext", "unit", ...SCALARS] as const;

/**
 * `sig = {tensor: {dkind, dtype, rank | shape}} | {tensor_data: {dkind, dtype, rank | shape}}
 *      | bool | i64 | u64 | f64 | string | value_node, bare or {kind: {limits}}
 *      | {ext: {type_name}} | unit`
 */
export function readSig(x: unknown, path: string, errs: ReadError[]): Sig | null {
  if (x === "unit") return { variant: "unit" };
  if (isScalarKind(x)) return { variant: x } as ScalarSig;
  const v = oneKey(x, SIG_VARIANTS, path, errs);
  if (!v) return null;
  const body = (x as Record<string, unknown>)[v];
  const p = joinPath(path, v);
  if (v === "unit") {
    if (body !== null && !(isMap(body) && Object.keys(body).length === 0))
      err(errs, p, "wrong_kind", "unit takes no fields");
    return { variant: "unit" };
  }
  if (isScalarKind(v)) return readLimits(v, body === null ? {} : body, p, errs);
  if (!isMap(body)) {
    err(errs, p, "wrong_kind", "expected a map");
    return null;
  }
  if (v === "ext") {
    onlyKeys(body, ["type_name"], p, errs);
    if (typeof body.type_name !== "string" || !body.type_name) {
      const code = body.type_name === undefined ? "missing_field" : "wrong_kind";
      err(errs, joinPath(p, "type_name"), code, "type_name is required (a string)");
      return null;
    }
    return { variant: "ext", type_name: body.type_name };
  }
  onlyKeys(body, ["dkind", "dtype", "rank", "shape"], p, errs);
  const element = readElement(body, p, errs);
  let shape: AxisSize[] | null = null;
  if ((body.rank === undefined) === (body.shape === undefined)) {
    const code = body.rank === undefined ? "missing_field" : "field_conflict";
    err(errs, p, code, "a tensor sig takes exactly one of rank and shape");
    // A field rule: both are still read, so their form problems are found.
    if (code === "field_conflict") {
      readShape(body.shape, joinPath(p, "shape"), errs);
      readRank(body.rank, joinPath(p, "rank"), errs);
    }
  } else if (body.shape !== undefined) {
    shape = readShape(body.shape, joinPath(p, "shape"), errs);
  } else {
    const rank = readRank(body.rank, joinPath(p, "rank"), errs);
    // `rank: n` is n axes of any size.
    if (rank !== null) shape = Array.from({ length: rank }, () => "_" as const);
  }
  if (element === null || shape === null) return null;
  const [dkind, dtype] = element;
  return { variant: v, dkind, dtype, shape };
}

function readLimits(kind: ScalarKind, body: unknown, p: string, errs: ReadError[]): ScalarSig | null {
  const allowed = LIMITS[kind];
  if (!isMap(body)) {
    err(errs, p, "wrong_kind", `${kind} takes ${allowed.length ? `{${allowed.join("?, ")}?}` : "no fields"}`);
    return null;
  }
  onlyKeys(body, allowed, p, errs);
  const limits: { -readonly [K in LimitName]?: Limits[K] } = {};
  let ok = true;
  for (const k of allowed) {
    const x = body[k];
    if (x === undefined || x === null) continue;
    const good =
      k === "finite"
        ? typeof x === "boolean"
        : k === "min_len" || k === "max_len" || kind === "u64"
          ? Number.isInteger(x) && (x as number) >= 0
          : kind === "i64"
            ? Number.isInteger(x)
            : typeof x === "number";
    if (!good) {
      err(errs, joinPath(p, k), "wrong_kind", `${k} has the wrong type for ${kind}`);
      ok = false;
    } else if (k !== "finite" && kind !== "f64" && !isDocumentInteger(x)) {
      err(
        errs,
        joinPath(p, k),
        "integer_out_of_range",
        `${k} is outside ±(2⁵³ − 1), the integers a document may hold for now`,
      );
      ok = false;
    } else if (Number.isNaN(x)) {
      // NaN is within no order, so a NaN limit would make a sig that doesn't fit itself.
      err(errs, joinPath(p, k), "nan_limit", `${k} is NaN; an f64 limit is a number or an infinity`);
      ok = false;
    } else if (k === "finite") {
      // Omitted: false. `{f64: {finite: false}}` and `f64` are one sig.
      if (x === true) limits.finite = true;
    } else limits[k] = x as number;
  }
  for (const [lo, hi] of [
    ["min", "max"],
    ["min_len", "max_len"],
  ] as const) {
    const a = limits[lo];
    const b = limits[hi];
    if (a !== undefined && b !== undefined && a > b) {
      err(errs, p, "min_above_max", `${lo} is above ${hi}`);
      ok = false;
    }
  }
  return ok ? scalarSig(kind, limits) : null;
}

/**
 * Whether an i64 or u64 limit or value can be written in a document: an
 * integer within ±(2⁵³ − 1), which every reader holds exactly. For now: the
 * full 64-bit range needs readers that keep integers exact.
 */
function isDocumentInteger(x: unknown): boolean {
  return Number.isSafeInteger(x);
}

/** A scalar sig of `kind` with `limits`, which must be ones `kind` allows. */
export function scalarSig(kind: ScalarKind, limits: Limits): ScalarSig {
  return { variant: kind, ...limits } as ScalarSig;
}

/** `checks = [{check: BoundName, config?: ConfigValue}]` */
function readChecks(x: unknown, path: string, errs: ReadError[]): CheckRef[] {
  if (x === undefined || x === null) return [];
  if (!Array.isArray(x)) {
    err(errs, path, "wrong_kind", "checks must be a list");
    return [];
  }
  const out: CheckRef[] = [];
  x.forEach((c: unknown, i) => {
    const p = `${path}[${i}]`;
    if (!isMap(c)) {
      err(errs, p, "wrong_kind", "a check is {check: name, config?}");
      return;
    }
    onlyKeys(c, ["check", "config"], p, errs);
    if (typeof c.check !== "string" || !BOUND_NAME.test(c.check)) {
      const code = c.check === undefined ? "missing_field" : typeof c.check === "string" ? "bad_name" : "wrong_kind";
      err(errs, joinPath(p, "check"), code, "a check name is snake_case segments joined by ::");
    } else out.push({ check: c.check, config: readConfig(c.config, joinPath(p, "config"), errs) });
  });
  return out;
}

/** `Column = {occurs?: always | maybe, type: ValueType}` */
/** `Column = {occurs?: always | maybe, type}` */
export function readColumn(x: unknown, path: string, errs: ReadError[]): Column | null {
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a column is {occurs?, type}");
    return null;
  }
  onlyKeys(x, ["occurs", "type"], path, errs);
  let occurs: Column["occurs"] = "always";
  if (x.occurs !== undefined) {
    if (x.occurs === "always" || x.occurs === "maybe") occurs = x.occurs;
    else err(errs, joinPath(path, "occurs"), enumCode(x.occurs), "occurs is always or maybe");
  }
  if (!("type" in x)) {
    err(errs, path, "missing_field", "a column needs a type: {sig, checks?} (a leaf) or {row} (a namespace)");
    return null;
  }
  const type = readValueType(x.type, joinPath(path, "type"), errs);
  return type ? { occurs, type } : null;
}

/** `ValueType = {sig, checks?} | {row} | {list: {of, min_len?, max_len?, checks?}}` */
export function readValueType(x: unknown, path: string, errs: ReadError[]): ValueType | null {
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a type is {sig, checks?}, {row} or {list}");
    return null;
  }
  onlyKeys(x, ["sig", "checks", "row", "list"], path, errs);
  const hasSig = "sig" in x;
  const hasRow = "row" in x;
  const hasList = "list" in x;
  if (Number(hasSig) + Number(hasRow) + Number(hasList) > 1) {
    // A field rule: each part is still read, so its form problems are found.
    err(errs, path, "field_conflict", "a type is one of a leaf (sig), a row or a list");
    if (hasSig) readSig(x.sig, joinPath(path, "sig"), errs);
    if (hasSig || "checks" in x) readChecks(x.checks, joinPath(path, "checks"), errs);
    if (hasRow) readRowContract(x.row, joinPath(path, "row"), errs);
    if (hasList) readList(x.list, joinPath(path, "list"), errs);
    return null;
  }
  if (!hasSig && !hasRow && !hasList) {
    err(errs, path, "missing_field", "a type needs a sig (a leaf), a row (a namespace) or a list");
    return null;
  }
  if (hasList) {
    if ("checks" in x) err(errs, joinPath(path, "checks"), "misplaced_key", "a list's checks go inside list");
    return readList(x.list, joinPath(path, "list"), errs);
  }
  if (hasRow) {
    if ("checks" in x)
      err(errs, joinPath(path, "checks"), "misplaced_key", "checks attach to leaves (sig), not to a row");
    const row = readRowContract(x.row, joinPath(path, "row"), errs);
    return row ? { kind: "row", row } : null;
  }
  const sig = readSig(x.sig, joinPath(path, "sig"), errs);
  const checks = readChecks(x.checks, joinPath(path, "checks"), errs);
  return sig ? { kind: "leaf", sig, checks } : null;
}

/** `List = {of: ValueType, min_len?, max_len?, checks?}` */
function readList(x: unknown, path: string, errs: ReadError[]): ValueType | null {
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a list is {of, min_len?, max_len?, checks?}");
    return null;
  }
  onlyKeys(x, ["of", "min_len", "max_len", "checks"], path, errs);
  if (!("of" in x)) {
    err(errs, path, "missing_field", "a list needs of: its element type");
    return null;
  }
  const of = readValueType(x.of, joinPath(path, "of"), errs);
  const checks = readChecks(x.checks, joinPath(path, "checks"), errs);
  const len: { min_len?: number; max_len?: number } = {};
  let ok = of !== null;
  for (const k of ["min_len", "max_len"] as const) {
    const n = x[k];
    if (n === undefined || n === null) continue;
    const m = readNatural(n, joinPath(path, k), errs, `${k} is a non-negative integer`);
    if (m === null) ok = false;
    else len[k] = m;
  }
  if (len.min_len !== undefined && len.max_len !== undefined && len.min_len > len.max_len) {
    err(errs, path, "min_above_max", "min_len is above max_len");
    ok = false;
  }
  return ok && of ? { kind: "list", of, ...len, checks } : null;
}

/** The empty row: closed, with no columns. */
export function emptyRow(): RowContract {
  return { undeclared: "deny", columns: new Map() };
}

/** `RowContract = {undeclared?: allow | deny, columns: {Name: Column}}` */
export function readRowContract(x: unknown, path: string, errs: ReadError[]): RowContract | null {
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a RowContract is {undeclared?, columns}");
    return null;
  }
  onlyKeys(x, ["undeclared", "columns"], path, errs);
  let undeclared: RowContract["undeclared"] = "deny";
  if (x.undeclared !== undefined) {
    if (x.undeclared === "allow" || x.undeclared === "deny") undeclared = x.undeclared;
    else err(errs, joinPath(path, "undeclared"), enumCode(x.undeclared), "undeclared is allow or deny");
  }
  // Omitted: none. `{columns: {}}` and `{}` are both the empty closed row.
  const cols = x.columns === undefined || x.columns === null ? {} : x.columns;
  if (!isMap(cols)) {
    err(errs, joinPath(path, "columns"), "wrong_kind", "columns is a map of name to column");
    return null;
  }
  const columns = new Map<string, Column>();
  let ok = true;
  for (const [name, body] of Object.entries(cols)) {
    const p = joinPath(joinPath(path, "columns"), name);
    if (!isName(name)) {
      err(
        errs,
        p,
        "bad_name",
        "a column name is a Name, an ASCII identifier: a letter or _, then letters, digits and _; write a namespace as nesting",
      );
      ok = false;
      continue;
    }
    const c = readColumn(body, p, errs);
    if (c) columns.set(name, c);
    else ok = false;
  }
  return ok ? { undeclared, columns } : null;
}

/** `RowProcessContract = {accepts?, yields?}`, an omitted side the empty row. */
export function readProcessContract(x: unknown, path: string, errs: ReadError[]): RowProcessContract | null {
  if (x === null || x === undefined) return { accepts: emptyRow(), yields: emptyRow() };
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a RowProcessContract is {accepts?, yields?}");
    return null;
  }
  onlyKeys(x, ["accepts", "yields"], path, errs);
  const accepts = "accepts" in x ? readRowContract(x.accepts, joinPath(path, "accepts"), errs) : emptyRow();
  const yields = "yields" in x ? readRowContract(x.yields, joinPath(path, "yields"), errs) : emptyRow();
  return accepts && yields ? { accepts, yields } : null;
}

/** An outer path read, dropped, written or updated, or an op path written from: any link may be marked. */
const OUTER: PathForm = { marks: "any" };
/**
 * An out path: an op path select builds, or a project's out path. Only its
 * last link may be marked: the namespaces above it are constructed, Always
 * (or, for a project with carry, carried Always).
 */
const OUT_PATH: PathForm = {
  marks: "last",
  why: "only an out path's last link takes ?: a namespace it constructs is Always, and its key takes no ?",
};

/**
 * An out path's map, `select`, `take` or `project`: `target: source`, in
 * either spelling. A string is a source path; a map constructs the namespace
 * its key names, and holds that namespace's own entries (`{x: {a: w}}` is
 * `{x.a: w}`). Flattened to dotted out paths, keyed unmarked. A key that
 * `beside` already holds (`select`'s, for `take`) is refused as a duplicate.
 */
function readOutBindings(
  x: unknown,
  path: string,
  errs: ReadError[],
  beside: { readonly bindings: ReadonlyMap<string, Binding>; readonly path: string } | null = null,
): Map<string, Binding> | null {
  if (x === undefined || x === null) return new Map();
  const m = new Map<string, Binding>();
  let ok = true;
  const walk = (y: unknown, p: string, above: MarkedPath | null): void => {
    if (!isMap(y)) {
      err(errs, p, "wrong_kind", "expected a map, out path: source path, or out path: {a namespace's entries}");
      ok = false;
      return;
    }
    if (above && Object.keys(y).length === 0) {
      // Out paths are written dotted: an empty namespace has no out path.
      err(errs, p, "empty_namespace", "a namespace an out path constructs holds an entry");
      ok = false;
    }
    for (const [t, s] of Object.entries(y)) {
      const at = joinPath(p, t);
      const key = readMarkedPath(t, at, errs, isMap(s) ? NAMESPACE_KEY : OUT_PATH);
      if (key === null) {
        ok = false;
        continue;
      }
      const target: MarkedPath = above
        ? { path: `${above.path}.${key.path}`, links: [...above.links, ...key.links] }
        : key;
      if (isMap(s)) {
        walk(s, at, target);
        continue;
      }
      const source = readMarkedPath(s, at, errs, OUTER);
      const before = m.get(target.path) ?? beside?.bindings.get(target.path);
      if (before) {
        // The key that holds it first, as written: its marked path from the map's own path.
        const first = joinPath(m.has(target.path) ? path : (beside?.path ?? path), written(before.target));
        err(errs, at, "duplicate_path", `'${t}' names the same path as another key: ${target.path}`, [first]);
        ok = false;
      } else if (source === null) ok = false;
      else m.set(target.path, { target, source });
    }
  };
  walk(x, path, null);
  return ok ? m : null;
}

/** A key whose value is a map: the namespace it constructs, Always, so no link is marked. */
const NAMESPACE_KEY: PathForm = {
  marks: "none",
  why: "a namespace an out path constructs is Always: its key takes no ?",
};

/**
 * A map keyed by target, `target: source`, each side a marked path of its
 * form. Keyed by the unmarked target, so `a` and `a?` can't both appear.
 */
function readBindings(
  x: unknown,
  path: string,
  errs: ReadError[],
  [targetIs, sourceIs]: readonly [PathForm, PathForm],
): Map<string, Binding> | null {
  if (x === undefined || x === null) return new Map();
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "expected a map, target: source");
    return null;
  }
  const m = new Map<string, Binding>();
  let ok = true;
  for (const [t, s] of Object.entries(x)) {
    const p = joinPath(path, t);
    const target = readMarkedPath(t, p, errs, targetIs);
    const source = readMarkedPath(s, p, errs, sourceIs);
    const before = target && m.get(target.path);
    if (before) {
      err(errs, p, "duplicate_path", `'${t}' names the same path as another key: ${(target as MarkedPath).path}`, [
        joinPath(path, written(before.target)),
      ]);
      ok = false;
    } else if (target === null || source === null) ok = false;
    else m.set(target.path, { target, source });
  }
  return ok ? m : null;
}

const DOC_KEYS = ["label", "description"];

/** The doc fields of a flow or a transaction: `label?` (one line of text), `description?` (Markdown). */
function readDoc(x: Record<string, unknown>, path: string, errs: ReadError[]): DocFields {
  let label: string | null = null;
  let description: string | null = null;
  if (x.label !== undefined) {
    const l = x.label;
    if (typeof l !== "string" || l.trim() === "" || /[\r\n]/.test(l)) {
      err(
        errs,
        joinPath(path, "label"),
        typeof l === "string" ? "not_one_line" : "wrong_kind",
        "a label is one non-empty line of text",
      );
    } else label = l;
  }
  if (x.description !== undefined) {
    if (typeof x.description !== "string") {
      err(errs, joinPath(path, "description"), "wrong_kind", "a description is text (Markdown)");
    } else description = x.description;
  }
  return { label, description };
}

/**
 * `Op = {process?: BoundName, config?: ConfigValue, accepts?, yields?}`: the
 * op's contract, and the process that fills it, by name.
 */
function readOp(input: unknown, path: string, errs: ReadError[]): Op | null {
  const x = input === null || input === undefined ? {} : input;
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "an op is {process?, config?, accepts?, yields?}");
    return null;
  }
  onlyKeys(x, ["process", "config", "accepts", "yields"], path, errs);
  let process: string | null = null;
  if (x.process !== undefined) {
    if (typeof x.process !== "string" || !BOUND_NAME.test(x.process)) {
      const code = typeof x.process === "string" ? "bad_name" : "wrong_kind";
      err(errs, joinPath(path, "process"), code, "a process name is snake_case segments joined by ::");
    } else process = x.process;
  }
  if (x.config !== undefined && x.process === undefined) {
    err(errs, joinPath(path, "config"), "misplaced_key", "config configures a process: add process, or remove config");
  }
  const accepts = "accepts" in x ? readRowContract(x.accepts, joinPath(path, "accepts"), errs) : emptyRow();
  const yields = "yields" in x ? readRowContract(x.yields, joinPath(path, "yields"), errs) : emptyRow();
  if (!accepts || !yields) return null;
  return { process, config: readConfig(x.config, joinPath(path, "config"), errs), accepts, yields };
}

/** The keys of an open transaction, beside its doc fields. */
const OPEN_KEYS = ["select", "take", "drop", "write", "update", "op"];

/**
 * `RowTransactionContract = {label?, description?, select?, take?, drop?, write?, update?, op?}`  (open)
 *                         `| {label?, description?, project: {OutPath: Path}, carry?}`            (project)
 *
 * `take` is written-form shorthand, expanded here: `take: {k: v}` is
 * `select: {k: v}, drop: [v]`, marks and all. The value read has no `take`.
 */
export function readTransaction(x: unknown, path: string, errs: ReadError[]): Transaction | null {
  if (!isMap(x)) {
    err(
      errs,
      path,
      "wrong_kind",
      "a transaction is {select?, take?, drop?, write?, update?, op?} or {project, carry?}",
    );
    return null;
  }
  const doc = readDoc(x, path, errs);
  if ("project" in x) {
    for (const k of Object.keys(x)) {
      if (k === "project" || k === "carry" || DOC_KEYS.includes(k)) continue;
      // A key of the open form is misplaced here (a field rule); any other is unknown (the form).
      if (OPEN_KEYS.includes(k)) err(errs, joinPath(path, k), "misplaced_key", `'${k}' can't stand beside project`);
      else err(errs, joinPath(path, k), "unknown_key", `unknown key '${k}'`);
    }
    const project = readOutBindings(x.project, joinPath(path, "project"), errs);
    let carry = false;
    if (x.carry !== undefined) {
      if (typeof x.carry !== "boolean") err(errs, joinPath(path, "carry"), "wrong_kind", "carry is true or false");
      else carry = x.carry;
    }
    return project ? { ...doc, form: "project", project, carry } : null;
  }
  onlyKeys(x, [...DOC_KEYS, ...OPEN_KEYS, "carry"], path, errs);
  if (x.carry !== undefined) {
    if (typeof x.carry !== "boolean") err(errs, joinPath(path, "carry"), "wrong_kind", "carry is true or false");
    else err(errs, joinPath(path, "carry"), "misplaced_key", "carry stands only beside project");
  }
  const selected = readOutBindings(x.select, joinPath(path, "select"), errs);
  const take = readOutBindings(x.take, joinPath(path, "take"), errs, {
    bindings: selected ?? new Map(),
    path: joinPath(path, "select"),
  });
  const write = readBindings(x.write, joinPath(path, "write"), errs, [OUTER, OUTER]);
  const update = readBindings(x.update, joinPath(path, "update"), errs, [OUTER, OUTER]);
  const drop: MarkedPath[] = [];
  /** Where each dropped path is dropped first: its `drop` item, or the `take` key that drops it. */
  const droppedAt = new Map<string, string>();
  if (x.drop !== undefined && x.drop !== null) {
    if (!Array.isArray(x.drop)) err(errs, joinPath(path, "drop"), "wrong_kind", "drop is a list of paths");
    else {
      x.drop.forEach((d: unknown, i) => {
        const p = `${joinPath(path, "drop")}[${i}]`;
        const n = readMarkedPath(d, p, errs, OUTER);
        if (n === null) return;
        const first = droppedAt.get(n.path);
        if (first !== undefined) err(errs, p, "duplicate_path", `'${n.path}' is dropped twice`, [first]);
        else {
          drop.push(n);
          droppedAt.set(n.path, p);
        }
      });
    }
  }
  // Each path take reads is dropped once: one already dropped, by drop or by
  // an earlier entry, is the same drop when its marks agree.
  let takeOk = take !== null;
  for (const b of take?.values() ?? []) {
    const same = drop.find((q) => q.path === b.source.path);
    const at = joinPath(joinPath(path, "take"), written(b.target));
    if (!same) {
      drop.push(b.source);
      droppedAt.set(b.source.path, at);
    } else if (written(same) !== written(b.source)) {
      err(
        errs,
        at,
        "mark_conflict",
        `take drops ${written(b.source)}, which is also dropped as ${written(same)}: one path, two marks`,
        [droppedAt.get(b.source.path) as string],
      );
      takeOk = false;
    }
  }
  // An absent op is the identity on the selected columns.
  const op = "op" in x ? readOp(x.op, joinPath(path, "op"), errs) : null;
  if (!selected || !takeOk || !write || !update || ("op" in x && !op)) return null;
  const select = new Map([...selected, ...(take as Map<string, Binding>)]);
  const T: OpenTransaction = { ...doc, form: "open", select, drop, write, update, op };
  return T;
}

/** `RowProcessFlowContract = {label?, description?, accepts?, yields?, stages?}` */
export function readFlow(x: unknown, path: string, errs: ReadError[]): Flow | null {
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a flow is {label?, description?, accepts?, yields?, stages?}");
    return null;
  }
  onlyKeys(x, [...DOC_KEYS, "accepts", "yields", "stages"], path, errs);
  const doc = readDoc(x, path, errs);
  const accepts = "accepts" in x ? readRowContract(x.accepts, joinPath(path, "accepts"), errs) : emptyRow();
  const yields = "yields" in x ? readRowContract(x.yields, joinPath(path, "yields"), errs) : emptyRow();
  let stages: (Transaction | null)[] = [];
  if (x.stages !== undefined && x.stages !== null) {
    if (!Array.isArray(x.stages)) err(errs, joinPath(path, "stages"), "wrong_kind", "stages is a list of transactions");
    else stages = x.stages.map((t: unknown, n) => readTransaction(t, `${joinPath(path, "stages")}[${n}]`, errs));
  }
  if (!accepts || !yields || stages.includes(null)) return null;
  return { ...doc, accepts, yields, stages: stages as Transaction[] };
}

// ── row values ───────────────────────────────────────────────────────────────
//
// A row is written by its description, with an optional `value` for checks
// and limits to look at:
//   {tensor: {dkind, dtype, shape, value?}} | {tensor_data: {dkind, dtype, shape, value?}}
//   | bool | i64 | u64 | f64 | string | value_node  (bare: no value given)  | {kind: value}
//   | {ext: {type_name, value?}} | unit | {row: {Name: Value}} | {list: [Value]}

const VALUE_VARIANTS = ["tensor", "tensor_data", "ext", "unit", "row", "list", ...SCALARS] as const;

export function readValue(x: unknown, path: string, errs: ReadError[]): Value | null {
  if (x === "unit") return { variant: "unit" };
  if (isScalarKind(x)) return { variant: x };
  const v = oneKey(x, VALUE_VARIANTS, path, errs);
  if (!v) return null;
  const body = (x as Record<string, unknown>)[v];
  const p = joinPath(path, v);
  if (v === "unit") return { variant: "unit" };
  if (isScalarKind(v)) {
    if (!isValueNode(body)) {
      err(
        errs,
        p,
        "wrong_kind",
        v === "value_node"
          ? "a value_node is null, a boolean, a number, a string, a list or a map of them"
          : "a value is a ValueNode",
      );
      return null;
    }
    if (
      (v === "i64" || v === "u64") &&
      typeof body === "number" &&
      Number.isInteger(body) &&
      !isDocumentInteger(body)
    ) {
      err(errs, p, "integer_out_of_range", `${body} is outside ±(2⁵³ − 1), the integers a document may hold for now`);
      return null;
    }
    const wrong = scalarValueProblem(v, body);
    if (wrong) {
      err(errs, p, "wrong_kind", wrong);
      return null;
    }
    return { variant: v, value: body };
  }
  if (v === "row") {
    const r = readRow(body, p, errs);
    return r ? { variant: "row", row: r } : null;
  }
  if (v === "list") {
    if (!Array.isArray(body)) {
      err(errs, p, "wrong_kind", "a list value is a list of values");
      return null;
    }
    const items = body.map((e: unknown, i) => readValue(e, `${p}[${i}]`, errs));
    return items.every((e) => e !== null) ? { variant: "list", items: items as Value[] } : null;
  }
  if (!isMap(body)) {
    err(errs, p, "wrong_kind", "expected a map");
    return null;
  }
  const value = body.value;
  if (value !== undefined && !isValueNode(value)) {
    err(errs, joinPath(p, "value"), "wrong_kind", "a value is a ValueNode");
    return null;
  }
  const withValue = value === undefined ? {} : { value };
  if (v === "ext") {
    onlyKeys(body, ["type_name", "value"], p, errs);
    if (typeof body.type_name !== "string" || !body.type_name) {
      const code = body.type_name === undefined ? "missing_field" : "wrong_kind";
      err(errs, joinPath(p, "type_name"), code, "type_name is required");
      return null;
    }
    return { variant: "ext", type_name: body.type_name, ...withValue };
  }
  onlyKeys(body, ["dkind", "dtype", "shape", "value"], p, errs);
  const element = readElement(body, p, errs);
  let shape: number[] | null = body.shape === undefined ? [] : (body.shape as number[]);
  if (!Array.isArray(shape) || !shape.every((d) => Number.isInteger(d) && d >= 0)) {
    err(errs, joinPath(p, "shape"), "wrong_kind", "shape is a list of non-negative integers");
    shape = null;
  } else if (shape.length === 0) {
    err(errs, joinPath(p, "shape"), "rank_zero", NO_RANK_ZERO);
    shape = null;
  }
  if (element === null || shape === null) return null;
  const [dkind, dtype] = element;
  if (value !== undefined) {
    const wrong = tensorValueProblem(value, shape, dkind);
    if (wrong) {
      err(errs, joinPath(p, "value"), wrong.code, wrong.message);
      return null;
    }
  }
  return { variant: v, dkind, dtype, shape, ...withValue };
}

// The examples' value form stands in for I/O: reading it gives only rows the
// row data model allows, and never leaves a malformed value for satisfaction
// to find.

/** Why `x` can't be a value of the scalar kind `kind`, or null if it can. */
function scalarValueProblem(kind: ScalarKind, x: ValueNode): string | null {
  switch (kind) {
    case "bool":
      return typeof x === "boolean" ? null : "a bool value is true or false";
    case "i64":
      return Number.isInteger(x) ? null : "an i64 value is an integer";
    case "u64":
      return Number.isInteger(x) && (x as number) >= 0 ? null : "a u64 value is a non-negative integer";
    case "f64":
      return typeof x === "number" ? null : "an f64 value is a number, .inf, -.inf or .nan";
    case "string":
      return typeof x === "string" ? null : "a string value is text";
    case "value_node":
      return null;
  }
}

/** The element kinds whose elements the reader knows; other kinds' elements are the value library's. */
const ELEMENT: Readonly<Record<string, (x: unknown) => boolean>> = {
  float: (x) => typeof x === "number",
  int: (x) => Number.isInteger(x),
  bool: (x) => typeof x === "boolean",
};

/**
 * Why `x` can't be the data of a tensor of `shape` and `dkind`, or null if
 * it can: lists nested to the rank, each of its axis's size, holding
 * elements of the dkind.
 */
function tensorValueProblem(
  x: unknown,
  shape: readonly number[],
  dkind: DKind,
): { code: ProblemCode; message: string } | null {
  const element = ELEMENT[dkind];
  const at = (y: unknown, axis: number): { code: ProblemCode; message: string } | null => {
    if (axis === shape.length) {
      return !element || element(y) ? null : { code: "wrong_kind", message: `an element isn't a ${dkind} value` };
    }
    if (!Array.isArray(y) || y.length !== shape[axis]) {
      return { code: "shape_mismatch", message: `axis ${axis} doesn't hold ${shape[axis]} entries, as the shape says` };
    }
    for (const e of y) {
      const why = at(e, axis + 1);
      if (why) return why;
    }
    return null;
  };
  return at(x, 0);
}

/** `Row = {Name: Value}` */
export function readRow(x: unknown, path: string, errs: ReadError[]): Row | null {
  if (x === null || x === undefined) return new Map();
  if (!isMap(x)) {
    err(errs, path, "wrong_kind", "a row is a map of name to value");
    return null;
  }
  const m = new Map<string, Value>();
  let ok = true;
  for (const [name, body] of Object.entries(x)) {
    if (!isName(name)) {
      err(
        errs,
        joinPath(path, name),
        "bad_name",
        "a column name is a Name, an ASCII identifier: a letter or _, then letters, digits and _",
      );
      ok = false;
      continue;
    }
    const v = readValue(body, joinPath(path, name), errs);
    if (v) m.set(name, v);
    else ok = false;
  }
  return ok ? m : null;
}

// ── convenience ──────────────────────────────────────────────────────────────

/** A reader's result: the value (null when it can't be built) and every problem found. */
export interface ReadResult<T> {
  readonly value: T | null;
  readonly errors: readonly ReadError[];
}

/** Runs `reader` on `x` from the document root, collecting its errors. */
export function read<T>(reader: (x: unknown, path: string, errs: ReadError[]) => T | null, x: unknown): ReadResult<T> {
  const errors: ReadError[] = [];
  const value = reader(x, "", errors);
  return { value, errors };
}
