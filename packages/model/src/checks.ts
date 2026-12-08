/**
 * Checks, bound by name from a library. This is a small library for exploring
 * the semantics: `in_range` and `finite`, over the numbers in a value.
 */
import { isMap } from "./read.js";
import type { ConfigValue } from "./types.js";

/** A check bound to its config: runs on the numbers of a value, giving why it fails, or null. */
export interface BoundCheck {
  run(xs: readonly number[]): string | null;
}

/** A check in a library: binding its config gives a runnable check, or why the config is refused. */
export interface CheckDefinition {
  readonly doc: string;
  bind(config: ConfigValue): BoundCheck | { readonly error: string };
}

export type CheckLibrary = Readonly<Record<string, CheckDefinition>>;

/**
 * Every number in a value, nested lists included, or null if the value is
 * neither a number nor a list. Inside a list, anything not a number or a list
 * is skipped (a list's element without a value given, for one).
 */
export function numbersIn(v: unknown): number[] | null {
  const out: number[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "number") out.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
  };
  if (typeof v !== "number" && !Array.isArray(v)) return null;
  walk(v);
  return out;
}

export const LIBRARY: CheckLibrary = {
  in_range: {
    doc: "every number in the value is within [lo, hi]",
    bind(config) {
      if (!isMap(config)) return { error: "in_range needs config {lo?, hi?}" };
      const bad = Object.keys(config).filter((k) => k !== "lo" && k !== "hi");
      if (bad.length) return { error: `in_range: unknown config ${bad.join(", ")}` };
      const { lo, hi } = config;
      if (lo === undefined && hi === undefined) return { error: "in_range needs lo or hi" };
      if ((lo !== undefined && typeof lo !== "number") || (hi !== undefined && typeof hi !== "number")) {
        return { error: "in_range: lo and hi are numbers" };
      }
      const min = lo ?? Number.NEGATIVE_INFINITY;
      const max = hi ?? Number.POSITIVE_INFINITY;
      return {
        run(xs) {
          const out = xs.filter((x) => !(x >= min && x <= max));
          return out.length ? `out of range [${lo ?? "-inf"}, ${hi ?? "inf"}]: ${out.slice(0, 3).join(", ")}` : null;
        },
      };
    },
  },
  finite: {
    doc: "no NaN or infinity in the value",
    bind(config) {
      if (Object.keys(config).length !== 0) return { error: "finite takes no config" };
      return {
        run(xs) {
          const out = xs.filter((x) => !Number.isFinite(x));
          return out.length ? `not finite: ${out.slice(0, 3).map(String).join(", ")}` : null;
        },
      };
    },
  },
};
