/**
 * Value ids (`Σᵢ`, `read_ids`): which value each leaf path holds after each
 * stage of a flow, named by where it was born, and the values each stage
 * reads. The fdl book's Semantics › Value IDs and Liveness.
 */
import { fold } from "./flow.js";
import { exit } from "./lattice.js";
import { contains, leaves, overlap } from "./paths.js";
import { identitySources } from "./transaction.js";
import type { RowContract, Transaction } from "./types.js";

/** One value, named by where it was born: at the entry, or by stage i (from 1), and the name it was born under. */
export interface ValueId {
  readonly birth: "entry" | number;
  readonly name: string;
}

/** The value ids of a fold. */
export interface ValueIds {
  /** `Σᵢ`: leaf path → value id, `Σ₀` for the entry, then one per stage that applied. */
  readonly sigma: readonly ReadonlyMap<string, ValueId>[];
  /** `read_ids(i)` for each stage that applied, in order: the ids of the leaves under its reads. */
  readonly readIds: readonly (readonly ValueId[])[];
}

/** `entry/image`, `2/mask`: a value id as the book writes it in tables. */
export function valueIdText(id: ValueId): string {
  return `${id.birth}/${id.name}`;
}

/**
 * The value ids of `stages` folded from `R`, up to the first stage refused.
 *
 * - An open transaction with an op gives every leaf under its writes and
 *   updates a new id, born at that stage; without an op (the identity) each
 *   written leaf keeps the id of the leaf it selected.
 * - A project moves each leaf with its id; with carry, the leaves it neither
 *   reads nor names keep theirs.
 * - A leaf under a drop or an update loses its id.
 */
export function valueIds(stages: readonly Transaction[], R: RowContract): ValueIds {
  const { states } = fold(stages, R);
  const sigma: Map<string, ValueId>[] = [new Map(leaves(R).map((p) => [p, { birth: "entry", name: p }]))];
  const readIds: ValueId[][] = [];
  for (let i = 1; i < states.length; i++) {
    const T = stages[i - 1] as Transaction;
    const prev = sigma[i - 1] as Map<string, ValueId>;
    // o.q ↦ prev(k.q), for each leaf k.q of prev under k.
    const moved = (next: Map<string, ValueId>, o: string, k: string) => {
      for (const [p, id] of prev) if (contains(k, p)) next.set(o + p.slice(k.length), id);
    };
    let next: Map<string, ValueId>;
    if (T.form === "project") {
      next = new Map();
      for (const [o, b] of T.project) moved(next, o, b.source.path);
      const named = [...[...T.project.values()].map((b) => b.source.path), ...T.project.keys()];
      if (T.carry) for (const [p, id] of prev) if (!named.some((q) => overlap(p, q))) next.set(p, id);
      readIds.push([]);
    } else {
      const gone = [...T.drop.map((d) => d.path), ...T.update.keys()];
      next = new Map([...prev].filter(([p]) => !gone.some((g) => contains(g, p))));
      for (const [o, { source }] of [...T.write, ...T.update]) {
        if (T.op === null) {
          // The identity keeps ids: each op-row path it writes from holds what select read.
          for (const { at, outer } of identitySources(T, source.path))
            moved(next, o + at.slice(source.path.length), outer);
        } else for (const p of leaves(states[i] as RowContract, o)) next.set(p, { birth: i, name: p });
      }
      const reads = [...T.select.values()].map((b) => b.source.path);
      readIds.push([...prev].filter(([p]) => reads.some((o) => contains(o, p))).map(([, id]) => id));
    }
    sigma.push(next);
  }
  return { sigma, readIds };
}

/**
 * `out`: the values a flow hands out, `{ Σₙ(q) | q ∈ leaves(exit(Rₙ)) }`, by
 * leaf path. Everything the exit keeps is output, including every leaf under
 * a namespace `yields` declares open; no release mode releases these early.
 * Empty if a stage was refused.
 */
export function outIds(stages: readonly Transaction[], R: RowContract, yields: RowContract): Map<string, ValueId> {
  const { states, refused } = fold(stages, R);
  if (refused) return new Map();
  const sigma = valueIds(stages, R).sigma;
  const last = sigma[sigma.length - 1] as ReadonlyMap<string, ValueId>;
  const out = new Map<string, ValueId>();
  for (const q of leaves(exit(states[states.length - 1] as RowContract, yields))) {
    const id = last.get(q);
    if (id) out.set(q, id);
  }
  return out;
}
