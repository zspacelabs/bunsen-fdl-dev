/**
 * `r ⊨ R` to a validation depth. Every finding is tagged with the depth at
 * which it matters: `structure` (any depth), `variant`, `sig`, `checks`. A
 * check that can't run (no value given) is outcome `unknown`, not `fail`.
 */
import { type CheckLibrary, LIBRARY, numbersIn } from "./checks.js";
import { axisMisfit, valueSig } from "./lattice.js";
import { isScalarKind } from "./read.js";
import { lenText, limitsOf, limitsText, sigText } from "./text.js";
import type {
  CheckRef,
  Depth,
  Finding,
  Row,
  RowContract,
  ScalarSig,
  Sig,
  Value,
  ValueType,
  Verdict,
  Verdicts,
} from "./types.js";

/** The validation depths, weakest first. */
export const DEPTHS: readonly Depth[] = ["variant", "sig", "checks"];

/** Every finding of `row ⊨ R`; none means it holds at every depth. */
export function satisfies(
  row: Row,
  R: RowContract,
  path = "",
  out: Finding[] = [],
  library: CheckLibrary = LIBRARY,
): Finding[] {
  for (const [name, col] of R.columns) {
    const p = path ? `${path}.${name}` : name;
    const v = row.get(name);
    if (!v) {
      if (col.occurs === "always") {
        out.push({ path: p, depth: "structure", outcome: "fail", message: "required column is missing" });
      }
      continue;
    }
    valueSatisfies(v, col.type, p, out, library);
  }
  if (R.undeclared === "deny") {
    for (const name of row.keys()) {
      if (!R.columns.has(name)) {
        out.push({
          path: path ? `${path}.${name}` : name,
          depth: "structure",
          outcome: "fail",
          message: "not declared, and the contract denies undeclared columns",
        });
      }
    }
  }
  return out;
}

/**
 * A value's sig metadata against the contract's, ignoring scalar limits
 * (those read the value). A description pins every axis size, so a tensor
 * matches when its sig fits the contract's. Returns why it doesn't, or null.
 */
function sigMetaMismatch(a: Sig, b: Sig): string | null {
  const why = `sig is ${sigText(a)}; the contract wants ${sigText(b)}`;
  if (a.variant !== b.variant) return why;
  if (a.variant === "ext") return a.type_name === (b as typeof a).type_name ? null : why;
  if (a.variant === "tensor" || a.variant === "tensor_data") {
    const t = b as typeof a;
    if (a.dkind !== t.dkind || a.dtype !== t.dtype || a.shape.length !== t.shape.length) return why;
    const axis = axisMisfit(a, t);
    return axis ? `${why}: ${axis}` : null;
  }
  return null;
}

/** The limits a scalar value breaks, as messages. */
function limitProblems(s: ScalarSig, value: unknown): string[] {
  const l = limitsOf(s);
  const out: string[] = [];
  if (typeof value === "number") {
    // NaN lies within no range: any min or max refuses it, `finite` or not.
    if (Number.isNaN(value) && (l.min !== undefined || l.max !== undefined)) out.push("NaN is within no range");
    if (l.min !== undefined && value < l.min) out.push(`${value} is below min ${l.min}`);
    if (l.max !== undefined && value > l.max) out.push(`${value} is above max ${l.max}`);
  }
  if (l.finite && !Number.isFinite(value)) out.push(`${value} isn't finite`);
  if (typeof value === "string") {
    // A string's length is its number of Unicode code points, not UTF-16 units.
    const n = [...value].length;
    if (l.min_len !== undefined && n < l.min_len) out.push(`length ${n} is below min_len ${l.min_len}`);
    if (l.max_len !== undefined && n > l.max_len) out.push(`length ${n} is above max_len ${l.max_len}`);
  }
  return out;
}

function givenValue(v: Value): unknown {
  return "value" in v ? v.value : undefined;
}

function valueSatisfies(v: Value, type: ValueType, p: string, out: Finding[], library: CheckLibrary): void {
  if (type.kind === "row") {
    if (v.variant !== "row") {
      out.push({ path: p, depth: "variant", outcome: "fail", message: `expected a row (namespace), got ${v.variant}` });
      return;
    }
    satisfies(v.row, type.row, p, out, library);
    return;
  }
  if (type.kind === "list") {
    if (v.variant !== "list") {
      out.push({ path: p, depth: "variant", outcome: "fail", message: `expected a list, got ${v.variant}` });
      return;
    }
    const n = v.items.length;
    if ((type.min_len !== undefined && n < type.min_len) || (type.max_len !== undefined && n > type.max_len)) {
      out.push({ path: p, depth: "sig", outcome: "fail", message: `length ${n} isn't within${lenText(type)}` });
    }
    v.items.forEach((e, k) => {
      valueSatisfies(e, type.of, `${p}[${k}]`, out, library);
    });
    if (type.checks.length) runChecks(type.checks, v.items.map(givenValue), p, out, library);
    return;
  }
  const s = type.sig;
  if (v.variant !== s.variant) {
    out.push({ path: p, depth: "variant", outcome: "fail", message: `expected ${s.variant}, got ${v.variant}` });
    return;
  }
  // An ext's type name is checked with its variant: it is what the variant means.
  if (s.variant === "ext" && v.variant === "ext" && v.type_name !== s.type_name) {
    out.push({
      path: p,
      depth: "variant",
      outcome: "fail",
      message: `expected ext{${s.type_name}}, got ext{${v.type_name}}`,
    });
    return;
  }
  const mismatch = sigMetaMismatch(valueSig(v) as Sig, s);
  if (mismatch) out.push({ path: p, depth: "sig", outcome: "fail", message: mismatch });
  const value = givenValue(v);
  // A scalar's limits read the value: depth checks.
  if (isScalarKind(s.variant) && limitsText(s)) {
    if (value === undefined || value === null) {
      out.push({
        path: p,
        depth: "checks",
        outcome: "unknown",
        message: `can't check ${sigText(s)}: the row gives no value`,
      });
    } else {
      for (const m of limitProblems(s as ScalarSig, value)) {
        out.push({ path: p, depth: "checks", outcome: "fail", message: m });
      }
    }
  }
  runChecks(type.checks, value, p, out, library);
}

/** Runs named checks on a value (or on a list's element values). */
function runChecks(
  checks: readonly CheckRef[],
  value: unknown,
  p: string,
  out: Finding[],
  library: CheckLibrary,
): void {
  for (const c of checks) {
    const cp = `${p} · ${c.check}`;
    const lib = library[c.check];
    if (!lib) {
      out.push({
        path: cp,
        depth: "checks",
        outcome: "fail",
        message: `unbound check: no '${c.check}' in the library (${Object.keys(library).join(", ")})`,
      });
      continue;
    }
    const bound = lib.bind(c.config);
    if ("error" in bound) {
      out.push({ path: cp, depth: "checks", outcome: "fail", message: bound.error });
      continue;
    }
    if (value === undefined) {
      out.push({ path: cp, depth: "checks", outcome: "unknown", message: "can't run: the row gives no value" });
      continue;
    }
    const xs = numbersIn(value);
    if (!xs) {
      out.push({ path: cp, depth: "checks", outcome: "fail", message: "value isn't numeric" });
      continue;
    }
    const why = bound.run(xs);
    if (why) out.push({ path: cp, depth: "checks", outcome: "fail", message: why });
  }
}

/** The verdict at each validation depth: what fails or is unknown up to it. */
export function verdicts(findings: readonly Finding[]): Verdicts {
  const order = ["structure", ...DEPTHS];
  const at = (d: Depth): Verdict => {
    const upto = order.slice(0, order.indexOf(d) + 1);
    const relevant = findings.filter((f) => upto.includes(f.depth));
    if (relevant.some((f) => f.outcome === "fail")) return "fail";
    if (relevant.some((f) => f.outcome === "unknown")) return "unknown";
    return "pass";
  };
  return { variant: at("variant"), sig: at("sig"), checks: at("checks") };
}
