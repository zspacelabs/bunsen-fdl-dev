# Type Documents

A `{TYPE}Doc` is the document form of a semantic type: what a template stands for once its names are resolved ([Templates](templates.md)), rendered as YAML ([Reading and Writing](reading-and-writing.md)). Its fields are plain data: names are `Text`, omitted fields are absent (`?`), and no contract rule applies. `doc_to_ir(d)` maps a document `d` to its semantic value, applying defaults and the field rules listed under each type; a field rule that fails is a `doc_to_ir` error, with its path. The semantic value is then validated against the contract spec's rules ([Validation](validation.md)).

- **Form rule**. A closed choice the reader knows is a variant, tagged by key; serialized case names are `snake_case`. A reference to a bound name is a record naming its target, like `CheckRefDoc` and `RowTransactionOpDoc` (whose target is `process`, with the contract it must fit).
- **`parse_template`** refuses an unknown key, a variant tag that names no case, and a value of the wrong shape, and, in the YAML it reads, a tag other than YAML 1.2's core ones and an integer literal beyond ±(2⁵³ − 1) ([YAML 1.2](reading-and-writing.md#yaml-12)). An unknown name is not a `parse_template` error.
- **Writers** (`ir_to_doc`) emit the canonical form: defaults omitted, keys in the order the types list them, no shorthand; readers accept any order. `doc_to_ir(ir_to_doc(x)) = x` ([Reading and Writing](reading-and-writing.md)).

## RowContractDoc {#rowcontractdoc}

```text
RowContractDoc = {
  undeclared: UndeclaredDoc?,
  columns: {Text → ColumnContractDoc}?,
}

UndeclaredDoc
  = Allow
  | Deny

ColumnContractDoc = {
  occurs: OccursDoc?,
  type: ValueTypeDoc,
}

ValueTypeDoc = {
  sig: SigDoc?,
  checks: [CheckRefDoc]?,
  row: RowContractDoc?,
  list: ListDoc?,
}

ListDoc = {
  of: ValueTypeDoc,
  min_len: ℕ?,
  max_len: ℕ?,
  checks: [CheckRefDoc]?,
}

OccursDoc
  = Always
  | Maybe

SigDoc
  = Tensor {
      dkind: DKind,
      dtype: DType,
      rank: ℕ?,
      shape: [AxisSizeDoc]?,
    }
  | TensorData {
      dkind: DKind,
      dtype: DType,
      rank: ℕ?,
      shape: [AxisSizeDoc]?,
    }
  | Bool
  | I64 {
      min: ℤ?,
      max: ℤ?,
    }
  | U64 {
      min: ℕ?,
      max: ℕ?,
    }
  | F64 {
      min: Float?,
      max: Float?,
      finite: Bool?,
    }
  | String {
      min_len: ℕ?,
      max_len: ℕ?,
    }
  | ValueNode
  | Ext {
      type_name: Text,
    }
  | Unit

AxisSizeDoc
  = ℕ
  | "_"

CheckRefDoc = {
  check: Text,
  config: ConfigValue?,
}
```

- `RowContractDoc`: A written RowContract.
  - `undeclared`: Omitted: `deny`.
  - `columns`: Omitted: none. `{columns: {}}` and `{}` are both the empty closed row.
- `UndeclaredDoc`: Written `allow` or `deny`.
  - `Allow`: Becomes `Allow`.
  - `Deny`: Becomes `Deny`.
- `ColumnContractDoc`: A written ColumnContract. Its presence and its type stay apart, so later column fields sit beside `occurs` without mixing into the type.
  - `occurs`: Omitted: `always`.
  - `type`: What the column holds.
- `ValueTypeDoc`: A written ValueType: a `Leaf` as `sig` and `checks`, untagged; a `Row(R)` as `row`; a `List` as `list`.
  - `sig`: A leaf's sig.
  - `checks`: A leaf's checks. Omitted: none.
  - `row`: A namespace value's contract.
  - `list`: A list's contract.
- `ListDoc`: A written List.
  - `of`: The element type.
  - `min_len`: Omitted: no bound.
  - `max_len`: Omitted: no bound.
  - `checks`: Omitted: none.
- `OccursDoc`: Written `always` or `maybe`.
  - `Always`: Becomes `Always`.
  - `Maybe`: Becomes `Maybe`.
- `SigDoc`: A written Sig, tagged by key. A kind with no fields, or none given, may be written as its bare tag: `unit`, `bool`, `i64`, `u64`, `f64`, `string`, `value_node`; `{f64: {}}` and `f64` are one sig.
  - `Tensor`: `{tensor: {dkind, dtype, rank}}` or `{tensor: {dkind, dtype, shape}}`.
    - `dkind`: An element kind: `float`, `int` or `bool`.
    - `dtype`: One of fdl's dtypes ([Terms](../contracts/terms.md#semantic-base-types)), of kind `dkind`.
    - `rank`: The number of axes, each of any size: `rank: 3` is `shape: [_, _, _]`. At least 1: `rank: 0` and `shape: []` are refused, for now, since burn has no rank-0 tensor ([RowContract](../contracts/row-contract.md#types)).
    - `shape`: One `AxisSizeDoc` per axis.
  - `TensorData`: `{tensor_data: {dkind, dtype, rank}}` or `{tensor_data: {dkind, dtype, shape}}`, as `Tensor`.
  - `Bool`: `bool`.
  - `I64`: `{i64: {min?, max?}}`, or `i64`.
  - `U64`: `{u64: {min?, max?}}`, or `u64`.
  - `F64`: `{f64: {min?, max?, finite?}}`, or `f64`.
    - `finite`: Omitted: `false`.
  - `String`: `{string: {min_len?, max_len?}}`, or `string`.
  - `ValueNode`: `value_node`.
  - `Ext`: `{ext: {type_name}}`.
    - `type_name`: An external type's registered name.
  - `Unit`: `unit`.
- `AxisSizeDoc`: A written AxisSize: a non-negative integer, `Fixed(n)`; or `_`, `Any`. A name (`h`) is refused: named axes are [Future Work](../beyond/future/types-and-presence.md).
- `CheckRefDoc`: A written CheckRef.
  - `check`: The check's name.
  - `config`: A `ConfigValue`. Omitted: `{}`.

Field rules, checked by `doc_to_ir`. Those about a spelling (a `Name`, a bound name, a dtype on fdl's list) and the integer bound are form too, and `parse_template` refuses them first; the rest are `doc_to_ir`'s alone ([Form and Field Rules](reading-and-writing.md#form-and-field-rules)).

- A type has exactly one of `sig`, `row` and `list`; `checks` only with `sig` (a list's go inside `list`).
- A list's `min_len` is not above its `max_len`.
- Every column name is a `Name`: an ASCII identifier, a letter or `_`, then letters, digits and `_` ([Why Names Are Identifiers](../contracts/terms.md#why-names-are-identifiers)). Namespaces are written as nesting, never as dotted keys.
- `dtype` is one of fdl's dtypes, and `dkind` is its kind ([Why fdl Owns Its Dtypes](../contracts/terms.md#why-fdl-owns-its-dtypes)); any other dtype is refused.
- A `check` is a bound name: snake_case segments joined by `::`.
- A scalar's `min` is not above its `max`, nor its `min_len` above its `max_len`; an `I64`'s limits are integers, a `U64`'s non-negative integers, and for now both lie within ±(2⁵³ − 1), as do `i64` and `u64` values written in a document: a larger integer is refused, never rounded. The schemas' `DocumentInt` says the same. An integer literal past that bound is refused by the YAML reader wherever it stands, free-form data included ([YAML 1.2](reading-and-writing.md#yaml-12)); an integral float written past it (`1e20`) is refused where the form takes an integer (a limit, a rank, an axis, a length), by `parse_template`.
- An `F64`'s `min` and `max` are orderable: numbers or infinities, never NaN, which lies within no order (`{f64: {min: .nan}}` would not even fit itself). The infinities are limits (`{f64: {min: -.inf}}`), and a quoted `'.inf'` is text, refused like any other string. The schema refuses a NaN limit too: a limit is an `ExtendedNumber` (a number, `.inf` or `-.inf`), while free-form data may hold any `FloatNumber`, `.nan` included.
- The writer emits a scalar kind with no limits as its bare tag.
- A tensor sig has exactly one of `rank` and `shape`. The writer emits `rank` when every axis is `_`, and `shape` otherwise; `rank` is a written form of one fact, the shape.

```text
columns:
  E:
    type:
      sig: {tensor: {dkind: float, dtype: f32, rank: 3}}
  dt:
    type:
      sig: f64
      checks:
        - {check: in_range, config: {lo: 0, hi: 0.5}}
  scale:
    occurs: maybe
    type:
      sig: {tensor_data: {dkind: float, dtype: f32, rank: 1}}
  meta:
    type:
      row:
        undeclared: allow
        columns:
          run_id: {type: {sig: string}}
```

## RowDescriptionDoc {#rowdescriptiondoc}

```text
RowDescriptionDoc = {Text → ValueDescriptionDoc}

ValueDescriptionDoc
  = Tensor { dkind: DKind, dtype: DType, shape: [ℕ] }
  | TensorData { dkind: DKind, dtype: DType, shape: [ℕ] }
  | Bool | I64 | U64 | F64 | String | ValueNode
  | Ext { type_name: Text }
  | Unit
  | Row(RowDescriptionDoc)
  | List([ValueDescriptionDoc])
```

- `RowDescriptionDoc`: A written RowDescription: a map of name to description.
- `ValueDescriptionDoc`: A written ValueDescription, tagged by key like a `SigDoc`; the scalar kinds and `unit` are bare tags.
  - `Tensor`, `TensorData`: `{tensor: {dkind, dtype, shape}}`, `{tensor_data: {…}}`. A `TensorData`'s shape has at least one axis, for now ([RowContract](../contracts/row-contract.md#types)).
  - `Row`: `{row: {name: description, …}}`.
  - `List`: `{list: [description, …]}`.

```text
image: {tensor: {dkind: float, dtype: f32, shape: [3, 64, 64]}}
gain:  f64
meta:  {row: {run_id: string}}
```

## RowProcessContractDoc {#rowprocesscontractdoc}

```text
RowProcessContractDoc = {
  accepts: RowContractDoc?,
  yields: RowContractDoc?,
}
```

- `RowProcessContractDoc`: A written RowProcessContract.
  - `accepts`: Omitted: the empty closed row.
  - `yields`: Omitted: the empty closed row.

## RowProcessSignatureDoc {#rowprocesssignaturedoc}

```text
RowProcessSignatureDoc = {
  label: Text?,
  description: Text?,
  accepts: RowContractDoc?,
  yields: RowContractDoc?,
}
```

- `RowProcessSignatureDoc`: A written RowProcessSignature: a flow document without `stages`.
  - `label`: Becomes a `Label`.
  - `description`: Becomes `Markdown`.
  - `accepts`: Omitted: the empty closed row.
  - `yields`: Omitted: the empty closed row.

The writer emits `label, description, accepts, yields`. Its template form adds `$definitions`, after `description` ([Templates](templates.md#signatures)).

## RowTransactionContractDoc {#rowtransactioncontractdoc}

```text
RowTransactionContractDoc = {
  label: Text?,
  description: Text?,
  select: {Text → OutPathsDoc}?,
  take: {Text → OutPathsDoc}?,
  drop: [Text]?,
  write: {Text → Text}?,
  update: {Text → Text}?,
  op: RowTransactionOpDoc?,
  project: {Text → OutPathsDoc}?,
  carry: Bool?,
}

OutPathsDoc
  = Text
  | {Text → OutPathsDoc}

RowTransactionOpDoc = {
  process: Text?,
  config: ConfigValue?,
  accepts: RowContractDoc?,
  yields: RowContractDoc?,
}
```

- `RowTransactionContractDoc`: A written RowTransactionContract, with its action flattened beside `label` and `description`. With `project` it becomes a `Project` action; otherwise to an `Open` one.
  - `label`: Becomes a `Label`.
  - `description`: Becomes `Markdown`.
  - `select`: Op path ← outer path. Omitted: empty.
  - `take`: Shorthand for a `select` and a `drop` of the same outer paths: op path ← outer path, and each outer path leaves the row, so its value moves into the op. Expanded by `doc_to_ir` ([below](#take)). Omitted: empty.
  - `drop`: Becomes a set. Omitted: empty.
  - `write`: Outer path ← op path. Omitted: empty.
  - `update`: Outer path ← op path. Omitted: empty.
  - `op`: The op. Omitted: no op, the identity on what `select` builds.
  - `project`: Out path ← outer path: a `Project` action's `keys`.
- `OutPathsDoc`: An entry of `select`, `take` or `project`, under its key: a `Text`, the outer path; or a map, which constructs the namespace its key names and holds that namespace's own entries. `{x: {a: w, b: z}}` and `{x.a: w, x.b: z}` are one map.
  - `carry`: With `project`: carry the columns it neither reads nor names. Omitted: `false`.
- `RowTransactionOpDoc`: A written RowTransactionOp.
  - `process`: The bound process's name. Omitted: unbound.
  - `config`: The process's parameters, a `ConfigValue`. Omitted: `{}`.
  - `accepts`: Omitted: the empty closed row.
  - `yields`: Omitted: the empty closed row.

Field rules, checked by `doc_to_ir`; paths and names spelled as their rules say are form too, as above:

- `project` stands alone: beside it only `label`, `description` and `carry`, so `take` with `project` is refused, as `select` with it is. `carry` only with `project`.
- A `label` is one non-empty line.
- `drop` names each path once.
- Paths (both sides of `select`, `take`, `write`, `update` and `project`, and `drop`) are `Name`s joined by `.`. A nested `select`, `take` or `project` entry is flattened: its key's path, then each key below it, joined by `.`.
- A link of any path may be marked: its `Name`, then `?` (`meta?.host`, `n?`), a plain YAML scalar in keys and values, flow and block ([Marks](../contracts/row-transaction-contract.md#marks)). A `select` or `take` op path, or a `project` out path, is marked on its last link only: a key whose value is a map takes no mark.
- A map's keys, flattened, and `drop`'s paths, are compared unmarked: `a` and `a?` are one path, and may not both appear. `select` and `take` are one map of op paths: an op path in both is refused, at its `take` entry. A nested map holds at least one entry.
- A `config` needs a `process`.
- A `process` is a bound name: snake_case segments joined by `::`.
- Every name is a `Name`, an ASCII identifier. Then the transaction is well formed (`T wf`, [RowTransactionContract](../contracts/row-transaction-contract.md)).

The writer emits `label, description, select, drop, write, update, op`, or `label, description, project, carry`, and in the op `process, config, accepts, yields`. It writes each path with the marks it was read with, tolerated ones included, and `select` and `project` dotted. It never emits `take`: a take is written as the `select` and `drop` entries it stands for, and is not recovered.

```text
label: leapfrog
description: |
  Advances **E** and **H** together.
select: {e: E, h: H, dt: dt}
update: {E: e, H: h}
op:
  process: yee_leapfrog
  config: {order: 2}
  accepts:
    columns:
      e:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
      h:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
      dt: {type: {sig: f64}}
  yields:
    columns:
      e:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
      h:  {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
```

### `take` {#take}

`take` names a common case, a column selected and dropped, which moves into the op ([RowTransactionContract](../contracts/row-transaction-contract.md)). `doc_to_ir` expands it before every other rule, and the value has no `take`:

```text
select(T)   = doc.select ⊎ doc.take
drop(T)     = doc.drop ∪ cod(doc.take)          as a set of paths
```

- **Marks pass through, on both sides.** `take: {k?: v?}` is `select: {k?: v?}, drop: [v?]`: the drop's marks and the select's outer marks are both judged against R ([Marks](../contracts/row-transaction-contract.md#marks)).
- **Op paths work as in `select`**, dotted or nested: `take: {h.k: a.b}` builds `h` in the op row, and drops `a.b`.
- **One outer path is dropped once.** `take: {a: x, b: x}` selects `x` twice and drops it once. A path `take` drops and `drop` names too is one drop, not a repeat. Written with two different marks (`take: {a: x, b: x?}`, or `take: {n?: x?}, drop: [x]`), it is refused at the `take` entry, as `drop: [x, x?]` is.
- **No rule changes.** No contract rule, judgement, lens law or value-id rule reads `take`; each reads the `select` and `drop` it expands to. So `take: {x: image}, update: {image: x}` is a drop and an update of one path, refused `TargetConflict`, as the same `select`, `drop` and `update` are: the lens form is `select: {x: image}, update: {image: x}` ([Lens Laws](../contracts/row-transaction-contract.md#lens-laws)).
- **Written back as select and drop.** `ir_to_doc` writes canonical form, with no shorthand ([Reading and Writing](reading-and-writing.md)).
- **Why.** A column selected and dropped is how most values enter an op, and written as two fields, its move is split across the text: the reader matches `select`'s outer paths against `drop`'s. Weighed: no shorthand (one form, but the move spelled twice); `take` as a field of the `Open` action (every rule, law and refusal would read a third field); shorthand in the document. Chosen: shorthand, so no rule changes.
- **What it costs.** Two ways to write one transaction, and a document written back has `select` and `drop` where its author wrote `take`.

```text
take: {x: image}            ≡   select: {s: blur_sigma, x: image}
select: {s: blur_sigma}         drop: [scratch, image]
drop: [scratch]
```

## RowProcessFlowContractDoc {#rowprocessflowcontractdoc}

```text
RowProcessFlowContractDoc = {
  label: Text?,
  description: Text?,
  accepts: RowContractDoc?,
  yields: RowContractDoc?,
  stages: [RowTransactionContractDoc]?,
}
```

- `RowProcessFlowContractDoc`: A written flow, finished or under construction: it becomes a `RowProcessFlowContract`, validated in complete or prefix mode ([Building a Flow](../semantics/building-a-flow.md)).
  - `label`: Becomes a `Label`.
  - `description`: Becomes `Markdown`.
  - `accepts`: Omitted: the empty closed row.
  - `yields`: Omitted: the empty closed row.
  - `stages`: Omitted: none.

Field rules, checked by `doc_to_ir`: a `label` is one non-empty line; each stage converts. Validation then requires `F prefix-wf` in prefix mode, or `F wf` in complete mode ([Validation](validation.md)). The writer emits `label, description, accepts, yields, stages`.

```text
label: fdtd_leapfrog_tick
description: One Yee leapfrog tick on a 3D grid.
accepts:
  columns:
    E:    {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
    H:    {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
    dt:   {type: {sig: f64}}
    seed: {type: {sig: u64}}
yields:
  columns:
    E:    {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
    H:    {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
    dt:   {type: {sig: f64}}
stages:
  - label: leapfrog
    select: {e: E, h: H, dt: dt}
    update: {E: e, H: h}
    op: {process: yee_leapfrog, accepts: {columns: {…}}, yields: {columns: {…}}}
  # no stage drops seed: the implicit final select releases it
```

## AssemblyRulesDoc {#assemblyrulesdoc}

```text
AssemblyRulesDoc = {
  extend: InputEditPolicyDoc?,
  strengthen: InputEditPolicyDoc?,
}

InputEditPolicyDoc
  = Deny
  | Allow
  | Named([Text])
```

- `AssemblyRulesDoc`: Written AssemblyRules: a parameter of assembly, not part of any contract.
  - `extend`: Omitted: `deny`.
  - `strengthen`: Omitted: `deny`.
- `InputEditPolicyDoc`: A written InputEditPolicy.
  - `Deny`: `deny`.
  - `Allow`: `allow`.
  - `Named([Text])`: `{named: [gain, dt]}`; becomes a set, each name once.

```text
extend: {named: [gain, dt]}
strengthen: allow
```
