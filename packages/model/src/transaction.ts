/**
 * Transactions. Well-formedness needs only the transaction T; application
 * `T[op](R)` needs a row state R. Both report refusal records: the column,
 * the case, a message, and a fix.
 */
import { typeFits } from "./lattice.js";
import {
  columnAt,
  contains,
  leaves,
  overlap,
  parentOf,
  paths,
  readColumnAt,
  weakNamespace,
  withColumn,
} from "./paths.js";
import { emptyRow } from "./read.js";
import type {
  ApplyResult,
  Column,
  ColumnMark,
  Op,
  OpenTransaction,
  ProjectTransaction,
  RefusalCase,
  RefusalRecord,
  RowContract,
  Transaction,
} from "./types.js";

function rec(column: string, kase: RefusalCase, message: string, fix = ""): RefusalRecord {
  return { column, case: kase, message, fix };
}

/** No two paths of write, update and drop overlap. One record per overlapping pair, on the containing path. */
function targetConflicts(T: OpenTransaction): RefusalRecord[] {
  const out: RefusalRecord[] = [];
  const targets: [string, string][] = [
    ...[...T.write.keys()].map((o): [string, string] => ["written", o]),
    ...[...T.update.keys()].map((o): [string, string] => ["updated", o]),
    ...T.drop.map((o): [string, string] => ["dropped", o]),
  ];
  targets.forEach(([a, p], i) => {
    for (const [b, q] of targets.slice(i + 1)) {
      if (!overlap(p, q)) continue;
      const outer = contains(p, q) ? p : q;
      const fix =
        p === q
          ? a === "updated" && b === "dropped"
            ? "an update releases the old value itself: remove the drop"
            : "keep one"
          : `edit ${outer} whole, or only paths inside it`;
      const message = p === q ? `${p} is both ${a} and ${b}` : `${p} is ${a} and ${q} ${b}, and the two overlap`;
      out.push(rec(outer, "target_conflict", message, fix));
    }
  });
  return out;
}

/** A transaction's well-formedness, and the flow's restriction that an op's rows are closed. */
export function wellFormed(T: Transaction): RefusalRecord[] {
  const out: RefusalRecord[] = [];
  if (T.form === "project") return out;
  const outputs: [string, ReadonlyMap<string, string>][] = [
    ["write", T.write],
    ["update", T.update],
  ];
  if (T.op === null) {
    // The identity: what it yields is what it selected.
    for (const [what, m] of outputs) {
      for (const [o, h] of m) {
        if (!T.select.has(h)) {
          out.push(
            rec(
              o,
              "op_mismatch",
              `${what} ${o} ← ${h}, but nothing selects ${h} (there is no op: it yields what it selects)`,
              `select ${h}: <outer path>`,
            ),
          );
        }
      }
    }
    return [...out, ...targetConflicts(T)];
  }
  const opIn = T.op.accepts.columns;
  const opOut = T.op.yields.columns;
  for (const h of opIn.keys()) {
    if (!T.select.has(h)) {
      out.push(
        rec(h, "op_mismatch", `op.accepts declares ${h}, but no select feeds it`, `add select ${h}: <outer path>`),
      );
    }
  }
  for (const h of T.select.keys()) {
    if (!opIn.has(h)) {
      out.push(
        rec(
          h,
          "op_mismatch",
          `select targets ${h}, which op.accepts doesn't declare`,
          `declare ${h} on op.accepts, or remove it from select`,
        ),
      );
    }
  }
  for (const [what, m] of outputs) {
    for (const [o, h] of m) {
      if (!opOut.has(h)) {
        out.push(
          rec(o, "op_mismatch", `${what} ${o} ← ${h}, but op.yields doesn't declare ${h}`, `declare ${h} on op.yields`),
        );
      }
    }
  }
  out.push(...targetConflicts(T));
  if (T.op.accepts.undeclared === "allow") {
    out.push(
      rec(
        "op.accepts",
        "open_row",
        "op.accepts allows undeclared columns; a flow's rows are closed",
        "set undeclared: deny",
      ),
    );
  }
  if (T.op.yields.undeclared === "allow") {
    out.push(
      rec(
        "op.yields",
        "open_row",
        "op.yields allows undeclared columns; a flow's rows are closed",
        "set undeclared: deny",
      ),
    );
  }
  return out;
}

/** The op an absent op stands for at R: the identity on the selected columns, `R(select(h))` for each h. */
export function identityOp(T: OpenTransaction, R: RowContract): Op {
  const cols = new Map<string, Column>();
  for (const [h, o] of T.select) {
    const c = readColumnAt(R, o);
    if (c) cols.set(h, c);
  }
  const row: RowContract = { undeclared: "deny", columns: cols };
  return { process: null, config: {}, accepts: row, yields: row, identity: true };
}

/** `Project(K)` at R, with and without carry. */
function applyProject(T: ProjectTransaction, R: RowContract, records: RefusalRecord[]): ApplyResult {
  const marks: ColumnMark[] = [];
  const K = T.project;
  const cod = [...K.values()];
  const dom = [...K.keys()];
  for (const [o, k] of K) {
    if (!columnAt(R, k)) records.push(rec(o, "new", `project ${o} ← ${k}, but ${k} isn't in R`, `declare ${k} on R`));
  }
  // No two out paths overlap.
  dom.forEach((p, i) => {
    for (const q of dom.slice(i + 1)) {
      if (overlap(p, q)) {
        const outer = contains(p, q) ? p : q;
        records.push(
          rec(outer, "target_conflict", `out paths ${p} and ${q} overlap`, "project to paths that don't overlap"),
        );
      }
    }
  });
  const read = (p: string) => cod.some((k) => contains(k, p));
  const touched = (p: string) => [...cod, ...dom].some((q) => overlap(p, q));
  if (T.carry) {
    // An out path may not replace what is carried: every path of R it
    // overlaps is read, or a namespace it writes into.
    const Rpaths = paths(R);
    for (const o of dom) {
      const lost = Rpaths.filter(
        (p) => overlap(o, p) && !read(p) && !(columnAt(R, p)?.type.kind === "row" && contains(p, o) && p !== o),
      );
      if (lost[0] !== undefined) {
        records.push(
          rec(
            o,
            "target_conflict",
            `project ${o} ← ${K.get(o)} would replace the carried ${lost[0]}`,
            `drop ${lost[0]} first, or project it too`,
          ),
        );
      }
    }
  }
  let result: RowContract = T.carry ? R : emptyRow();
  if (T.carry) {
    for (const p of [...cod, ...dom]) result = withColumn(result, p, null);
    // An out path written into a carried namespace needs it present: a
    // namespace is created only by writing it whole.
    for (const o of dom) {
      const weak = weakNamespace(result, o);
      if (weak) {
        records.push(
          rec(
            o,
            "parent_weak",
            `project ${o} ← ${K.get(o)} into ${weak}, which may be absent: a namespace is created only by writing it whole`,
            `make ${weak} Always, or project ${weak} whole`,
          ),
        );
      }
    }
  }
  result = { undeclared: "deny", columns: result.columns };
  for (const [o, k] of K) {
    const c = readColumnAt(R, k);
    if (c) result = withColumn(result, o, c, true);
  }

  for (const [name, c] of R.columns) {
    const projected = cod.some((k) => overlap(k, name));
    if (T.carry && !touched(name)) marks.push({ name, before: c, after: c, mark: "carried" });
    else if (T.carry && !projected) {
      marks.push({ name, before: c, after: result.columns.get(name) ?? null, mark: "carried, edited inside" });
    } else if (!T.carry && !projected) marks.push({ name, before: c, after: null, mark: "dropped (not projected)" });
    else if (!T.carry) {
      for (const q of leaves(R, name).filter((q) => !read(q))) {
        marks.push({ name: q, before: columnAt(R, q) ?? null, after: null, mark: "dropped (not projected)" });
      }
    }
  }
  for (const [o, k] of K) {
    const c = columnAt(R, k);
    if (c) marks.push({ name: o, before: c, after: c, mark: o === k ? "kept" : `renamed from ${k}` });
  }
  return { records, result: records.length ? null : result, marks };
}

/**
 * `T[op](R)`: the row state after T, or the records refusing it. `marks` has
 * one entry per column of R and of the result, and one per path T edits
 * inside a namespace.
 */
export function apply(T: Transaction, R: RowContract): ApplyResult {
  const records = wellFormed(T);
  if (R.undeclared === "allow") {
    records.push(
      rec("R", "open_row", "R allows undeclared columns; a flow's row state is closed", "set undeclared: deny"),
    );
  }
  if (T.form === "project") return applyProject(T, R, records);
  const op = T.op ?? identityOp(T, R);
  const marks: ColumnMark[] = [];

  // Select: the op's input row, built from R, must fit op.accepts.
  const reads = [...T.select.values()];
  const isRead = (p: string) => reads.some((o) => overlap(o, p));
  for (const [h, o] of T.select) {
    const need = op.accepts.columns.get(h);
    const have = readColumnAt(R, o);
    if (!have) {
      records.push(rec(o, "new", `select ${h} ← ${o}, but ${o} isn't in R`, `declare ${o} on R`));
      continue;
    }
    if (!need) continue; // a well-formedness record
    if (need.occurs === "always" && have.occurs !== "always") {
      records.push(
        rec(
          o,
          "weak_input",
          `op.accepts requires ${h}; R has ${o} as optional`,
          `make ${o} required on R, or ${h} optional on op.accepts`,
        ),
      );
    }
    for (const w of typeFits(have.type, need.type, o, [], ["R", "op.accepts"])) {
      records.push(
        rec(
          o,
          "wrong_type",
          `select ${h} ← ${o}: ${w.message}`,
          "promise what op.accepts needs upstream (a size, a limit), or loosen op.accepts",
        ),
      );
    }
  }

  // An edit inside a namespace needs that namespace closed.
  const parentOpen = (o: string, what: string) => {
    const par = parentOf(R, o);
    if (par && par.row.undeclared === "allow") {
      const ns = o.slice(0, o.lastIndexOf("."));
      records.push(
        rec(
          o,
          "parent_open",
          `${what} ${o} inside ${ns}, which is open: it may already hold the name undeclared`,
          `close ${ns}`,
        ),
      );
    }
  };
  for (const o of T.drop) {
    if (!columnAt(R, o))
      records.push(rec(o, "drop_undeclared", `drop ${o}, which isn't declared`, "remove it from drop"));
    else parentOpen(o, "drop");
  }
  for (const o of T.write.keys()) {
    if (columnAt(R, o)) {
      const also = T.drop.includes(o) ? " (even though this transaction drops it)" : "";
      records.push(rec(o, "write_declared", `write ${o}, which is declared${also}`, "use update"));
      continue;
    }
    const par = parentOf(R, o);
    const ns = o.includes(".") ? o.slice(0, o.lastIndexOf(".")) : null;
    if (!par) {
      records.push(
        rec(
          o,
          "parent_weak",
          `write ${o}, but ${ns} isn't a declared namespace: a namespace is created only by writing it whole`,
          `write ${ns} whole`,
        ),
      );
    } else if (!par.always) {
      records.push(
        rec(
          o,
          "parent_weak",
          `write ${o} into ${ns}, which may be absent: a namespace is created only by writing it whole`,
          "make the namespace Always, or write it whole",
        ),
      );
    } else parentOpen(o, "write");
  }
  for (const o of T.update.keys()) {
    if (!columnAt(R, o)) {
      records.push(rec(o, "update_undeclared", `update ${o}, which isn't declared`, "use write"));
      continue;
    }
    const weak = weakNamespace(R, o);
    if (weak) {
      records.push(
        rec(
          o,
          "parent_weak",
          `update ${o} inside ${weak}, which may be absent: a namespace is created only by writing it whole`,
          `make ${weak} Always, or update ${weak} whole`,
        ),
      );
    } else parentOpen(o, "update");
  }

  // R′ = (R − drop − dom(update)) ⊎ write ⊎ update, by path. An update
  // replaces the column in place; a write adds it to its (present) parent.
  let result: RowContract = { undeclared: "deny", columns: R.columns };
  for (const o of T.drop) result = withColumn(result, o, null);
  const outCol = (h: string) => op.yields.columns.get(h) ?? null;
  for (const [o, h] of T.update) {
    if (columnAt(R, o)) result = withColumn(result, o, outCol(h));
  }
  for (const [o, h] of T.write) {
    if (!columnAt(R, o) && parentOf(R, o)) result = withColumn(result, o, outCol(h));
  }

  const targets = [...T.drop, ...T.write.keys(), ...T.update.keys()];
  for (const [name, c] of R.columns) {
    const read = isRead(name);
    const updatedBy = T.update.get(name);
    if (T.drop.includes(name)) marks.push({ name, before: c, after: null, mark: "dropped", read });
    else if (updatedBy !== undefined) {
      marks.push({ name, before: c, after: outCol(updatedBy), mark: `updated ← ${updatedBy}`, read });
    } else if (targets.some((p) => contains(name, p))) {
      marks.push({ name, before: c, after: result.columns.get(name) ?? null, mark: "carried, edited inside", read });
    } else marks.push({ name, before: c, after: c, mark: "carried", read });
  }
  for (const o of T.drop) {
    if (o.includes(".")) {
      marks.push({ name: o, before: columnAt(R, o) ?? null, after: null, mark: "dropped", read: isRead(o) });
    }
  }
  for (const [o, h] of T.update) {
    if (o.includes(".")) {
      marks.push({
        name: o,
        before: columnAt(R, o) ?? null,
        after: outCol(h),
        mark: `updated ← ${h}`,
        read: isRead(o),
      });
    }
  }
  for (const [o, h] of T.write) {
    if (!columnAt(R, o)) marks.push({ name: o, before: null, after: outCol(h), mark: `written ← ${h}`, read: false });
  }
  return { records, result: records.length ? null : result, marks };
}
