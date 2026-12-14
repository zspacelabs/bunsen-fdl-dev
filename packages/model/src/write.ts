/**
 * Writing the IR back to its document form: the canonical form, defaults
 * omitted, as plain data (`ir_to_doc`). Reading it back gives the same IR.
 */
import { markedText } from "./paths.js";
import { LIMITS } from "./read.js";
import { limitsOf } from "./text.js";
import type {
  Binding,
  CheckRef,
  Column,
  ConfigValue,
  DocFields,
  Flow,
  RowContract,
  ScalarSig,
  Sig,
  Transaction,
  ValueNode,
  ValueType,
} from "./types.js";

/** A document: plain data, as a YAML reader gives it and a YAML writer takes it. */
export type Doc = { [key: string]: DocValue };
export type DocValue = ValueNode | Doc | readonly DocValue[];

export function sigDoc(s: Sig): DocValue {
  switch (s.variant) {
    case "unit":
      return "unit";
    case "ext":
      return { ext: { type_name: s.type_name } };
    case "tensor":
    case "tensor_data":
      // `rank` when every axis is `_`, else `shape`.
      return {
        [s.variant]: s.shape.every((a) => a === "_")
          ? { dkind: s.dkind, dtype: s.dtype, rank: s.shape.length }
          : { dkind: s.dkind, dtype: s.dtype, shape: [...s.shape] },
      };
    default: {
      const l = limitsOf(s as ScalarSig);
      const body: Doc = {};
      for (const k of LIMITS[s.variant]) {
        const x = l[k];
        if (x !== undefined) body[k] = x;
      }
      return Object.keys(body).length ? { [s.variant]: body } : s.variant;
    }
  }
}

function checksDoc(cs: readonly CheckRef[]): Doc[] {
  return cs.map((k) =>
    Object.keys(k.config).length === 0 ? { check: k.check } : { check: k.check, config: k.config },
  );
}

export function typeDoc(t: ValueType): Doc {
  switch (t.kind) {
    case "row":
      return { row: rowContractDoc(t.row) };
    case "list": {
      const L: Doc = { of: typeDoc(t.of) };
      if (t.min_len !== undefined) L.min_len = t.min_len;
      if (t.max_len !== undefined) L.max_len = t.max_len;
      if (t.checks.length) L.checks = checksDoc(t.checks);
      return { list: L };
    }
    case "leaf": {
      const o: Doc = { sig: sigDoc(t.sig) };
      if (t.checks.length) o.checks = checksDoc(t.checks);
      return o;
    }
  }
}

/** A column's canonical document: `{occurs?, type}`, `occurs` omitted when Always. */
export function columnDoc(c: Column): Doc {
  const x: Doc = {};
  if (c.occurs === "maybe") x.occurs = "maybe";
  x.type = typeDoc(c.type);
  return x;
}

export function rowContractDoc(R: RowContract): Doc {
  const o: Doc = {};
  if (R.undeclared === "allow") o.undeclared = "allow";
  const cols: Doc = {};
  for (const [name, c] of R.columns) cols[name] = columnDoc(c);
  o.columns = cols;
  return o;
}

function isEmptyRow(R: RowContract): boolean {
  return R.undeclared !== "allow" && R.columns.size === 0;
}

/** `{target: source}`, each a path with its marks, as read. */
function bindingsDoc(m: ReadonlyMap<string, Binding>): Doc {
  return Object.fromEntries([...m.values()].map((b) => [markedText(b.target), markedText(b.source)]));
}

function docFields(x: DocFields): Doc {
  const o: Doc = {};
  if (x.label !== null) o.label = x.label;
  if (x.description !== null) o.description = x.description;
  return o;
}

function configDoc(c: ConfigValue): Doc {
  return c as Doc;
}

/** A transaction's canonical document. */
export function transactionDoc(T: Transaction): Doc {
  const o = docFields(T);
  if (T.form === "project") {
    o.project = bindingsDoc(T.project);
    if (T.carry) o.carry = true;
    return o;
  }
  if (T.select.size) o.select = bindingsDoc(T.select);
  if (T.drop.length) o.drop = T.drop.map(markedText);
  if (T.write.size) o.write = bindingsDoc(T.write);
  if (T.update.size) o.update = bindingsDoc(T.update);
  if (T.op === null) return o;
  const op: Doc = {};
  if (T.op.process !== null) op.process = T.op.process;
  if (Object.keys(T.op.config).length) op.config = configDoc(T.op.config);
  if (!isEmptyRow(T.op.accepts)) op.accepts = rowContractDoc(T.op.accepts);
  if (!isEmptyRow(T.op.yields)) op.yields = rowContractDoc(T.op.yields);
  o.op = op;
  return o;
}

/** A flow's canonical document. */
export function flowDoc(F: Flow): Doc {
  const o = docFields(F);
  if (!isEmptyRow(F.accepts)) o.accepts = rowContractDoc(F.accepts);
  if (!isEmptyRow(F.yields)) o.yields = rowContractDoc(F.yields);
  if (F.stages.length) o.stages = F.stages.map(transactionDoc);
  return o;
}
