# RowTransactionContract

## Overview

A row transaction contract binds a process into a row: which columns go in, under which names, and what comes out, onto which columns. Everything it doesn't name is carried, unchanged.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/c3-row-transaction-contract.yaml}}
```

- ① A `label`, a short name for the stage, and a `description`, prose for the reader. No rule reads either.
- ② **Select**: op name ← outer path. The op sees `image` as `x` and `blur_sigma` as `s`, and nothing else of the row.
- ③ **Drop**: `blur_sigma` leaves the row. Selected and dropped, it moves into the op.
- ④ **Update**: `image` gets the op's `y`, a new value in a declared column. The old value is released.
- ⑤ **Write**: `blurred_at` is new to the row: the op's `t`.
- ⑥ The **op**: the contract the process must fit, and the process that fills it, by name. An op with no `process` is unbound, and a transaction with no op is the identity on what it selects (used to rename or copy columns).

The other action is **Project**, which keeps only what it names, renaming, or also carries the rest. A transaction applies at a row contract when its reads are there, its writes are new, and its updates are declared. Its result is a new row contract, and its rows are what its process makes of the selected columns.

## Types

```text
RowTransactionContract = {
  label: Label?,
  description: Markdown?,
  action: RowTransactionAction,
}

RowTransactionAction
  = Open {
      select: {OpName → OuterPath},
      drop: Set(OuterPath),
      write: {OuterPath → OpName},
      update: {OuterPath → OpName},
      op: RowTransactionOp?,
    }
  | Project {
      keys: {OutPath → OuterPath},
      carry: Bool,
    }

RowTransactionOp = {
  process: ProcessName?,
  config: ConfigValue,
  accepts: RowContract,
  yields: RowContract,
}
```

- `RowTransactionContract`: How a process is bound to a row.
  - `label`: A display name.
  - `description`: Notes for readers.
  - `action`: What it does to the row.
- `RowTransactionAction`: What a transaction does to a row.
  - `Open`: Binds an op into the row; carries what it doesn't name.
    - `select`: Into the op: op name ← outer path. A path to a namespace selects it whole, as a namespace in the op's row. One outer name may feed several op names: values are immutable, so the op sees the same value under each.
    - `drop`: Outer paths that leave the row: a leaf, or a namespace with everything in it.
    - `write`: Out of the op, to an undeclared path: outer path ← op name. Its parent must be present: a namespace is created only by writing it whole. In an open namespace the path may already hold a value undeclared, of any type: the write releases it and binds the new one ([Edits in Open Namespaces](#edits-in-open-namespaces)).
    - `update`: Out of the op, to a declared path: outer path ← op name. Every namespace above it must be Always: on a row where a Maybe namespace is absent, the update would create it holding only the updated column, and the new value is always bound.
    - `op`: The op: its contract, and the process that fills it. Absent: the identity on what `select` builds (below).
  - `Project`: Renames and keeps: out path ← outer path.
    - `keys`: What it keeps, under which paths: out path ← outer path. A nested out path creates the namespaces above it that don't exist, each Always and closed.
    - `carry`: Whether every column it neither reads nor names is carried too, unchanged. Without it, Project keeps only what it names. With it, an out path written into a carried namespace needs that namespace Always, as a `write` does.
- `RowTransactionOp`: An op: the contract the wrapped process must fit, and the process that fills it, by name. A process library binds the name, and builds the process from the config.
  - `process`: The bound process. Absent: unbound.
  - `config`: The process's parameters. Only with a process.
  - `accepts`: The rows the op accepts.
  - `yields`: The rows the op yields.

The rules below read only T's action: `Open T` and `Project(K)` name T by its action (with `K` its `keys`, and `Project(K, carry)` where carry matters), and `select`, `drop`, `write`, `update` and `op` are the fields of an `Open` action. Wherever a rule reads `op` at a row R, it means `op_at(T, R)`; wherever it treats `op` as a process contract, it means `{accepts: op.accepts, yields: op.yields}`. No rule reads `label`, `description`, `op.process` or `op.config`.

```text
op_at(T, R)   = T.op                                    when T has an op
              = { accepts: A,  yields: A }               when it has none: the identity
                where  A = { undeclared: Deny,  columns: { h ↦ R(select(h)) | h ∈ dom(select) } }
```

- **An absent op is the identity** on the row `select` builds: its contract is derived from R, never written, and what it yields is what it selected. So a transaction with no op renames (`select: {v: a}, drop: [a], write: {b: v}`) or duplicates (`select: {v: a}, write: {b: v}`) a column and carries the rest, and its writes keep the selected values' ids ([Value IDs and Liveness](../semantics/runs.md)).

- **Binding.** `op.process` names the process that fills the op; it is not part of the contract. A bound process P must satisfy `P ≤ op` (T\[P\], below); the library that binds the name gives P's contract. Two bindings are equal when their names and configs are equal.
- **Running** needs every op that is present bound. An absent op needs no binding: it is the identity. An op that is present with no `process` is unbound: it passes validation and `init`, and refuses to run. A process name the process library doesn't have is refused by `init` ([Binding](../semantics/binding.md)).

```text
reads(T)    = cod(select)          the outer paths T reads; reading a namespace reads every leaf in it
writes(T)   = dom(write)
updates(T)  = dom(update)
drops(T)    = drop
```

## Judgements

### `T wf` (Transaction Well-Formedness: T's Parts Agree with Its Op)

```text
Open T wf   ⇔   dom(select)              = names(op.accepts)        when T has an op
                cod(write) ∪ cod(update) ⊆ names(op.yields)        when T has an op
                cod(write) ∪ cod(update) ⊆ dom(select)             when it has none
                no two of dom(write), dom(update) and drop overlap:  for distinct p, q among them,  not overlap(p, q)
Project(K) wf   always
```

### `T applies at R` (Applicability: T Can Act on Every Row of R)

Judged against the declared columns of the one input contract R.

```text
Open T applies at R   ⇔   T wf,  and
  • select(h) = o       ⇒  o ∈ paths(R),  and  R(o) ≤ op.accepts(h)
  • o ∈ drop            ⇒  o ∈ paths(R)
  • o ∈ dom(write)      ⇒  o ∉ paths(R),  and parent(o) is R or a namespace declared Always, at every level
                                                     judged before T's drops
  • o ∈ dom(update)     ⇒  o ∈ paths(R),  and every namespace above o is declared Always

Project(K) applies at R   ⇔   cod(K) ⊆ paths(R),  and no two out paths overlap,
                              and, with carry,  for every out path o:  every path of R overlapping o is under cod(K),
                                                or is a namespace containing o (o is written into it),
                                                and every namespace of R containing o and not under cod(K) is declared Always
                              (carried: the paths of R that overlap no path in cod(K) ∪ dom(K))
```

## Results

### `T(R)` (Result Contract: The Contract of the Rows T Produces from Rows of R)

Defined when T applies at R.

```text
T(R)            = (R − drop − dom(update))
                  ⊎ { o ↦ op.yields(h) | write(o) = h  or  update(o) = h }

Project(K)(R)   = { undeclared: Deny,  columns: { o ↦ R(K(o)) | o ∈ dom(K) } }
                                                            without carry
                = { undeclared: Deny,  columns: { o ↦ R(K(o)) | o ∈ dom(K) } ⊎ (R − cod(K) − dom(K)) }
                                                            with carry
drops at R      = the leaves of R not under cod(K)          without carry
                = none                                      with carry: names under cod(K) − dom(K) leave, but their values stay, moved
```

- An outer column T does not name is carried, unchanged.
- An op output T does not write or update is discarded.
- The op sees only the selected values, under its op names.

### `T[P]` (Filled Transaction: The Row Process T Makes Around a Process P)

```text
T[P]   defined when  P ≤ op
T[P] : r ↦ r′       for every R where T applies,  r ⊨ R  ⇒  r′ ⊨ T(R)
```

- T\[P\] consumes its input row and produces its output row. **Carried**: moved from input to output. **Dropped**: not carried; if selected, the value moves into the op, otherwise it is released. **Updated**: the old value, if any, is released before the new one is bound.
- T\[P\] is a process, so it can fill another transaction's op: T₁\[T₂\[P\]\]. The inner transaction selects from T₁'s op row.

```mermaid
flowchart LR
  subgraph TP["T[P]: a row process"]
    direction LR
    OIN["outer row R"] -- "select" --> HIN["op.accepts"]
    HIN --> P(["P"])
    P --> HOUT["op.yields"]
    HOUT -- "write / update" --> OOUT["outer row T(R)"]
    OIN -. "carried, less drop, less update" .-> OOUT
  end
```

## Edits in Open Namespaces

An open namespace may hold names its contract doesn't declare. A transaction reads, updates and drops the names it does declare, as in a closed one, and may write a name it doesn't: whatever value the namespace held under that name, if any, is released, and the path is bound to the op's output, declared from then on (`− dom(write)` in `put_T`).

- **Why it is sound.** An undeclared value has no contract and no value id ([Value IDs and Liveness](../semantics/runs.md)): no rule promised anything about it, and no stage could read it, so releasing it breaks no promise, and the written column is what `T(R)` says.
- **What it costs.** A caller's hidden value under that name is overwritten, not refused at entry. Refusing it would need a contract to state what an open namespace does *not* hold, which fit and join would have to carry ([Unimplemented](../unimplemented/rows-and-transactions.md)).
- **What stays refused.** A drop or update of an undeclared name (`DropUndeclared`, `UpdateUndeclared`), and a write below an undeclared name, which would create a namespace in part (`ParentWeak`).

## Lens Laws

An Open transaction reads its op row out of the outer row and puts the op's output back. Written as a get and a put:

```text
get_T(r)      = { h ↦ r(select(h)) | h ∈ dom(select) }
put_T(r, y)   = (r − drop − dom(update) − dom(write))  ⊎  { o ↦ y(h) | write(o) = h  or  update(o) = h }
T[P](r)       = put_T(r, P(get_T(r)))

T is a lens   ⇔   select is one-to-one,   update = select⁻¹,   write = ∅,   drop = ∅
```

For a lens T, every r where T applies, and all op rows y, y′ of `op.yields`:

```text
GetPut    put_T(r, get_T(r))         = r
PutGet    get_T(put_T(r, y))         = y ↾ dom(select)
PutPut    put_T(put_T(r, y), y′)     = put_T(r, y′)
```

- `=` here is identity of values: the same values, under the same names. It compares no two values ([Values Have No Equality](row-contract.md#values-have-no-equality)).
- A lens updates each column it reads from the op name it read it into, and touches nothing else.
- **Every Open transaction factors into a lens and the two other kinds of edit**: a removal (its drops), the lens on the columns it selects and updates back under the same op name, and an insertion (its writes, and its updates from any other op name). The laws hold for the lens part; the removal and the insertion are what break them, by design.
- With no op, `P` is the identity, so `T[P](r) = put_T(r, get_T(r))`: a lens with no op changes nothing, which is GetPut.

Document form: [RowTransactionContractDoc](../documents/type-documents.md#rowtransactioncontractdoc).
