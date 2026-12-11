/**
 * ValueNode equality: when two pieces of free-form data are one value. It is
 * what "configs are equal" means in CheckRef equality, and what the round-trip
 * laws compare with. It is a rule about contracts' parts, not about row values,
 * which have no equality.
 *
 * - The same case, and: Null always; Bool and Text the same value; Number the
 *   same double, or both NaN (one NaN, and `0 = -0`); List the same length,
 *   equal element by element; Map the same keys, equal value by value (key
 *   order plays no part).
 */
import type { ValueNode } from "./types.js";

type ValueMap = { readonly [key: string]: ValueNode };

const isList = (v: ValueNode): v is readonly ValueNode[] => Array.isArray(v);
const isMap = (v: ValueNode): v is ValueMap => v !== null && typeof v === "object" && !Array.isArray(v);

/** Whether two ValueNodes are equal under ValueNode equality. */
export function valueNodeEquals(a: ValueNode, b: ValueNode): boolean {
  if (typeof a === "number" && typeof b === "number") return a === b || (Number.isNaN(a) && Number.isNaN(b));
  if (isList(a) || isList(b)) {
    return isList(a) && isList(b) && a.length === b.length && a.every((x, i) => valueNodeEquals(x, b[i] as ValueNode));
  }
  if (isMap(a) || isMap(b)) {
    if (!isMap(a) || !isMap(b)) return false;
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.hasOwn(b, k) && valueNodeEquals(a[k] as ValueNode, b[k] as ValueNode));
  }
  return a === b; // null, booleans and strings; a number against anything else is false
}

/**
 * A canonical text for a ValueNode: two ValueNodes have the same key exactly
 * when they are equal. Map keys are sorted; NaN, the infinities and null each
 * have a spelling of their own, and `-0` is written as `0`.
 */
export function valueNodeKey(v: ValueNode): string {
  if (v === null) return "n";
  if (v === true) return "t";
  if (v === false) return "f";
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "N";
    if (v === Number.POSITIVE_INFINITY) return "+I";
    if (v === Number.NEGATIVE_INFINITY) return "-I";
    return `#${v === 0 ? 0 : v}`;
  }
  if (typeof v === "string") return JSON.stringify(v);
  if (isList(v)) return `[${v.map(valueNodeKey).join(",")}]`;
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${valueNodeKey(v[k] as ValueNode)}`).join(",")}}`;
}
