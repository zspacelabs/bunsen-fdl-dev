/** Short text forms of sigs, types and columns, for messages. */
import { isScalarKind, LIMITS } from "./read.js";
import type { Column, Limits, ListType, ScalarSig, Sig, ValueType } from "./types.js";

/** A scalar sig's limits, as a Limits view. */
export function limitsOf(s: ScalarSig): Limits {
  return s as Limits;
}

/** `{min 0, max 4}`, or empty for a sig without limits. */
export function limitsText(s: Sig): string {
  if (!isScalarKind(s.variant)) return "";
  const l = limitsOf(s as ScalarSig);
  const xs = LIMITS[s.variant].filter((k) => l[k] !== undefined).map((k) => `${k} ${l[k]}`);
  return xs.length ? `{${xs.join(", ")}}` : "";
}

export function sigText(s: Sig): string {
  switch (s.variant) {
    case "unit":
      return "unit";
    case "ext":
      return `ext{${s.type_name}}`;
    case "tensor":
    case "tensor_data":
      return `${s.variant}{${s.dkind}, ${s.dtype}, rank ${s.rank}}`;
    default:
      return s.variant + limitsText(s);
  }
}

/** ` [min..max]` for a list's length limits, or empty. */
export function lenText(L: Pick<ListType, "min_len" | "max_len">): string {
  if (L.min_len === undefined && L.max_len === undefined) return "";
  return ` [${L.min_len ?? ""}..${L.max_len ?? ""}]`;
}

export function typeText(t: ValueType): string {
  switch (t.kind) {
    case "list":
      return `list of ${typeText(t.of)}${lenText(t)}`;
    case "row":
      return `row (${t.row.undeclared === "allow" ? "open" : "closed"}, ${t.row.columns.size} columns)`;
    case "leaf":
      return sigText(t.sig) + (t.checks.length ? ` + ${t.checks.map((c) => c.check).join(", ")}` : "");
  }
}

export function columnText(c: Column): string {
  return `${c.occurs} ${typeText(c.type)}`;
}
