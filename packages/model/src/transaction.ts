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
  markedText,
  overlap,
  parentOf,
  paths,
  readColumnAt,
  unmarkedLinks,
  weakNamespace,
  withColumn,
  withMarks,
} from "./paths.js";
import { emptyRow } from "./read.js";
import type {
  ApplyResult,
  Binding,
  Column,
  ColumnMark,
  MarkedPath,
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

/**
 * `Unmarked`: one record per link of `p` that is Maybe at R and not marked
 * `?` (`skip`: a link whose missing mark another record stands for). `what`
 * says where the path stands, for the message.
 */
function unmarked(R: RowContract, p: MarkedPath, what: string, skip: readonly string[] = []): RefusalRecord[] {
  const missing = unmarkedLinks(R, p).filter((q) => !skip.includes(q));
  return missing.map((q) =>
    rec(
      p.path,
      "unmarked",
      `${what}: ${q} may be absent, and isn't marked`,
      `write ${markedText(withMarks(p, missing))}`,
    ),
  );
}

/** The op path of a select entry, if its last link lacks a mark its built column needs (Maybe at R). */
function unmarkedOpPath(h: string, b: Binding, have: Column, what: string): RefusalRecord[] {
  if (have.occurs !== "maybe" || b.target.links[b.target.links.length - 1]?.maybe) return [];
  return [
    rec(
      h,
      "unmarked",
      `${what}: ${h} may be absent in the op's row, and isn't marked`,
      `write ${markedText(withMarks(b.target, [h]))}`,
    ),
  ];
}

/** No two op paths of select overlap: each is one column of the op row. One record per pair, on the containing path. */
function opPathConflicts(T: OpenTransaction): RefusalRecord[] {
  const out: RefusalRecord[] = [];
  const hs = [...T.select.keys()];
  hs.forEach((p, i) => {
    for (const q of hs.slice(i + 1)) {
      if (!overlap(p, q)) continue;
      const outer = contains(p, q) ? p : q;
      out.push(
        rec(outer, "target_conflict", `op paths ${p} and ${q} overlap`, "select to op paths that don't overlap"),
      );
    }
  });
  return out;
}

/**
 * The op-row paths an identity's output `h` stands for, each with the outer
 * path its value is read from: `h` inside a path select builds (`v.x`, with
 * `v ← b`: `b.x`), or a namespace select constructs (`pair`, with `pair.i ←
 * a`: `pair.i ← a`). Empty when `h` overlaps no op path.
 */
export function identitySources(T: OpenTransaction, h: string): { readonly at: string; readonly outer: string }[] {
  const out: { at: string; outer: string }[] = [];
  for (const [p, b] of T.select) {
    if (contains(p, h)) out.push({ at: h, outer: b.source.path + h.slice(p.length) });
    else if (contains(h, p)) out.push({ at: p, outer: b.source.path });
  }
  return out;
}

/** No two paths of write, update and drop overlap. One record per overlapping pair, on the containing path. */
function targetConflicts(T: OpenTransaction): RefusalRecord[] {
  const out: RefusalRecord[] = [];
  const targets: [string, string][] = [
    ...[...T.write.keys()].map((o): [string, string] => ["written", o]),
    ...[...T.update.keys()].map((o): [string, string] => ["updated", o]),
    ...T.drop.map((o): [string, string] => ["dropped", o.path]),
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
  const outputs: [string, ReadonlyMap<string, Binding>][] = [
    ["write", T.write],
    ["update", T.update],
  ];
  if (T.op === null) {
    // The identity: what it yields is what it selected.
    for (const [what, m] of outputs) {
      for (const [o, { source }] of m) {
        const h = source.path;
        if (identitySources(T, h).length === 0) {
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
    return [...out, ...opPathConflicts(T), ...targetConflicts(T)];
  }
  // The row select builds has op.accepts' shape: each op path is declared
  // there, and each path op.accepts declares is fed (an op path, a namespace
  // above one, or inside a namespace selected whole).
  const hs = [...T.select.keys()];
  for (const q of paths(T.op.accepts)) {
    if (!hs.some((h) => overlap(h, q))) {
      out.push(
        rec(q, "op_mismatch", `op.accepts declares ${q}, but no select feeds it`, `add select ${q}: <outer path>`),
      );
    }
  }
  for (const h of hs) {
    if (!columnAt(T.op.accepts, h)) {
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
    for (const [o, { source }] of m) {
      const h = source.path;
      if (!columnAt(T.op.yields, h)) {
        out.push(
          rec(o, "op_mismatch", `${what} ${o} ← ${h}, but op.yields doesn't declare ${h}`, `declare ${h} on op.yields`),
        );
      }
    }
  }
  out.push(...opPathConflicts(T), ...targetConflicts(T));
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

/**
 * The row select builds at R, `R(select(h))` at each op path h; a nested op
 * path constructs the namespaces above it, Always and closed.
 */
export function selectedRow(T: OpenTransaction, R: RowContract): RowContract {
  let row = emptyRow();
  for (const [h, b] of T.select) {
    const c = readColumnAt(R, b.source.path);
    if (c) row = withColumn(row, h, c, true);
  }
  return row;
}

/** The op an absent op stands for at R: the identity on the row select builds. */
export function identityOp(T: OpenTransaction, R: RowContract): Op {
  const row = selectedRow(T, R);
  return { process: null, config: {}, accepts: row, yields: row, identity: true };
}

/** `Project(K)` at R, with and without carry. */
function applyProject(T: ProjectTransaction, R: RowContract, records: RefusalRecord[]): ApplyResult {
  const marks: ColumnMark[] = [];
  const K = new Map([...T.project].map(([o, b]) => [o, b.source.path]));
  const cod = [...K.values()];
  const dom = [...K.keys()];
  for (const [o, b] of T.project) {
    const k = b.source.path;
    if (!columnAt(R, k)) {
      records.push(rec(o, "new", `project ${o} ← ${k}, but ${k} isn't in R`, `declare ${k} on R`));
      continue;
    }
    // Marks: the source's against R, the out path's last link against the column it makes.
    const what = `project ${markedText(b.target)} ← ${markedText(b.source)}`;
    records.push(...unmarked(R, b.source, what));
    const made = readColumnAt(R, k);
    const last = b.target.links[b.target.links.length - 1];
    if (made?.occurs === "maybe" && !last?.maybe) {
      records.push(
        rec(
          o,
          "unmarked",
          `${what}: ${o} may be absent in the result, and isn't marked`,
          `write ${markedText(withMarks(b.target, [o]))}`,
        ),
      );
    }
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
  if (T.op === null) {
    // The identity yields the row select builds: an output inside a
    // namespace selected whole must be in what R holds there.
    for (const [what, m] of [
      ["write", T.write],
      ["update", T.update],
    ] as const) {
      for (const [o, { source }] of m) {
        const h = source.path;
        const feeds = [...T.select].filter(([p]) => overlap(p, h));
        if (feeds.length && feeds.every(([, b]) => columnAt(R, b.source.path)) && !columnAt(op.yields, h)) {
          records.push(
            rec(o, "op_mismatch", `${what} ${o} ← ${h}, but the row select builds has no ${h}`, `select ${h}'s column`),
          );
        }
      }
    }
  }
  const marks: ColumnMark[] = [];

  // Select: the op's input row, built from R, must fit op.accepts.
  const reads = [...T.select.values()].map((b) => b.source.path);
  const isRead = (p: string) => reads.some((o) => overlap(o, p));
  for (const [h, b] of T.select) {
    const o = b.source.path;
    const need = columnAt(op.accepts, h);
    const have = readColumnAt(R, o);
    if (!have) {
      records.push(rec(o, "new", `select ${h} ← ${o}, but ${o} isn't in R`, `declare ${o} on R`));
      continue;
    }
    // Marks. A required read of a Maybe column is WeakInput, which stands for
    // the missing marks on the column itself and on the op path.
    const weak = need?.occurs === "always" && have.occurs !== "always";
    const what = `select ${markedText(b.target)} ← ${markedText(b.source)}`;
    records.push(...unmarked(R, b.source, what, weak ? [o] : []));
    if (!weak) records.push(...unmarkedOpPath(h, b, have, what));
    if (!need) continue; // a well-formedness record
    if (weak) {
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
      // A root name's parent is the row itself: there is no dot to slice at.
      const dot = o.lastIndexOf(".");
      const where = dot < 0 ? "in the row" : `inside ${o.slice(0, dot)}`;
      const ns = dot < 0 ? "the row" : o.slice(0, dot);
      records.push(
        rec(
          o,
          "parent_open",
          `${what} ${o} ${where}, which is open: it may already hold the name undeclared`,
          `close ${ns}`,
        ),
      );
    }
  };
  for (const d of T.drop) {
    const o = d.path;
    if (!columnAt(R, o))
      records.push(rec(o, "drop_undeclared", `drop ${o}, which isn't declared`, "remove it from drop"));
    else {
      records.push(...unmarked(R, d, `drop ${markedText(d)}`));
      parentOpen(o, "drop");
    }
  }
  const drops = T.drop.map((d) => d.path);
  for (const o of T.write.keys()) {
    if (columnAt(R, o)) {
      const also = drops.includes(o) ? " (even though this transaction drops it)" : "";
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

  // Marks on the put side: a source by op.yields, a target's last link by
  // the column it is in T(R), which is the op output as read.
  for (const [what, m] of [
    ["write", T.write],
    ["update", T.update],
  ] as const) {
    for (const [o, b] of m) {
      const out = readColumnAt(op.yields, b.source.path);
      if (!out) continue; // a well-formedness record
      const text = `${what} ${markedText(b.target)} ← ${markedText(b.source)}`;
      records.push(...unmarked(op.yields, b.source, text));
      if (out.occurs === "maybe" && !b.target.links[b.target.links.length - 1]?.maybe) {
        records.push(
          rec(
            o,
            "unmarked",
            `${text}: ${b.source.path} may be absent, so ${o} may be absent in the result, and isn't marked`,
            `write ${markedText(withMarks(b.target, [o]))}`,
          ),
        );
      }
    }
  }

  // R′ = (R − drop − dom(update)) ⊎ write ⊎ update, by path. An update
  // replaces the column in place; a write adds it to its (present) parent.
  let result: RowContract = { undeclared: "deny", columns: R.columns };
  for (const o of drops) result = withColumn(result, o, null);
  // An op output as read: Maybe if a namespace above it in op.yields is.
  const outCol = (h: string) => readColumnAt(op.yields, h) ?? null;
  for (const [o, { source }] of T.update) {
    if (columnAt(R, o)) result = withColumn(result, o, outCol(source.path));
  }
  for (const [o, { source }] of T.write) {
    if (!columnAt(R, o) && parentOf(R, o)) result = withColumn(result, o, outCol(source.path));
  }

  const targets = [...drops, ...T.write.keys(), ...T.update.keys()];
  for (const [name, c] of R.columns) {
    const read = isRead(name);
    const updatedBy = T.update.get(name)?.source.path;
    if (drops.includes(name)) marks.push({ name, before: c, after: null, mark: "dropped", read });
    else if (updatedBy !== undefined) {
      marks.push({ name, before: c, after: outCol(updatedBy), mark: `updated ← ${updatedBy}`, read });
    } else if (targets.some((p) => contains(name, p))) {
      marks.push({ name, before: c, after: result.columns.get(name) ?? null, mark: "carried, edited inside", read });
    } else marks.push({ name, before: c, after: c, mark: "carried", read });
  }
  for (const o of drops) {
    if (o.includes(".")) {
      marks.push({ name: o, before: columnAt(R, o) ?? null, after: null, mark: "dropped", read: isRead(o) });
    }
  }
  for (const [o, { source }] of T.update) {
    const h = source.path;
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
  for (const [o, { source }] of T.write) {
    const h = source.path;
    if (!columnAt(R, o)) marks.push({ name: o, before: null, after: outCol(h), mark: `written ← ${h}`, read: false });
  }
  return { records, result: records.length ? null : result, marks };
}
