# RowTransactionContract

## Overview

A row transaction contract binds a process into a row: which columns go in, under which names, and what comes out, onto which columns. Everything it doesn't name is carried, unchanged.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/c3-row-transaction-contract.yaml}}
```

- ① A `label`, a short name for the stage, and a `description`, prose for the reader. No rule reads either.
- ② **Select**: op path ← outer path. The op sees `image` as `x`, `blur_sigma` as `s` (③), and nothing else of the row.
- ③ **Take**: a select and a drop of the same path. The op sees `blur_sigma` as `s`, and `blur_sigma` leaves the row: selected and dropped, it moves into the op. `take` is written-form shorthand: `take: {s: blur_sigma}` is `select: {s: blur_sigma}, drop: [blur_sigma]` ([`take`](../documents/type-documents.md#take)).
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
      select: {OpPath → OuterPath},
      drop: Set(OuterPath),
      write: {OuterPath → OpPath},
      update: {OuterPath → OpPath},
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

Link = {
  name: Name,
  maybe: Bool,
}
```

- `RowTransactionContract`: How a process is bound to a row.
  - `label`: A display name.
  - `description`: Notes for readers.
  - `action`: What it does to the row.
- `RowTransactionAction`: What a transaction does to a row.
  - `Open`: Binds an op into the row; carries what it doesn't name.
    - `select`: Into the op: op path ← outer path. A path to a namespace selects it whole, as a namespace in the op's row. A nested op path constructs the namespaces above it in the op row, each Always and closed, as a Project's out path does; no two op paths overlap ([Op Paths](#op-paths)). One outer path may feed several op paths: values are immutable, so the op sees the same value under each. Both sides are marked, each by its own row ([Marks](#marks)).
    - `drop`: Outer paths that leave the row: a leaf, or a namespace with everything in it. Marked by R.
    - `take` (written form only): A `select` whose outer paths are also dropped, so their values move into the op. `take: {x: image}` is `select: {x: image}, drop: [image]`, marks included. A reader expands it, and the value has no `take` ([RowTransactionContractDoc](../documents/type-documents.md#rowtransactioncontractdoc)).
    - `write`: Out of the op, to an undeclared path: outer path ← op path. Its parent must be present: a namespace is created only by writing it whole.
    - `update`: Out of the op, to a declared path: outer path ← op path. Every namespace above it must be Always: on a row where a Maybe namespace is absent, the update would create it holding only the updated column, and the new value is always bound. Where the op's output is absent, the path is left absent: with a Maybe output `y`, `update: {image?: y?}` releases `image` and binds nothing where `y` is absent, and the text says so.
    - `op`: The op: its contract, and the process that fills it. Absent: the identity on what `select` builds (below).
  - `Project`: Renames and keeps: out path ← outer path.
    - `keys`: What it keeps, under which paths: out path ← outer path. A nested out path creates the namespaces above it that don't exist, each Always and closed. The outer path is marked by R; the out path, on its last link, by the row the Project makes.
    - `carry`: Whether every column it neither reads nor names is carried too, unchanged. Without it, Project keeps only what it names. With it, an out path written into a carried namespace needs that namespace Always, as a `write` does.
- `RowTransactionOp`: An op: the contract the wrapped process must fit, and the process that fills it, by name. A process library binds the name, and builds the process from the config.
  - `process`: The bound process. Absent: unbound.
  - `config`: The process's parameters. Only with a process.
  - `accepts`: The rows the op accepts.
  - `yields`: The rows the op yields.
- `Link`: One link of a path as a transaction writes it: `name`, or `name?`. In `select`, `drop` and `project`, each path is a list of links ([Marks](#marks)); a path is keyed and judged by its names alone, so `a.b` and `a?.b` are one path. Where a rule writes a path, it means its names.
  - `name`: The column the link names.
  - `maybe`: Marked `?`: the column may be absent, on the path's own side.

The rules below read only T's action: `Open T` and `Project(K)` name T by its action (with `K` its `keys`, and `Project(K, carry)` where carry matters), and `select`, `drop`, `write`, `update` and `op` are the fields of an `Open` action. Wherever a rule reads `op` at a row R, it means `op_at(T, R)`; wherever it treats `op` as a process contract, it means `{accepts: op.accepts, yields: op.yields}`. No rule reads `label`, `description`, `op.process` or `op.config`.

```text
op_at(T, R)   = T.op                                    when T has an op
              = { accepts: B,  yields: B }               when it has none: the identity
                where  B = built(T, R)

built(T, R)   = { h ↦ R(select(h)) | h ∈ dom(select) }   the op row select builds, by path: each namespace above
                                                          an op path constructed, Always and closed
```

- **An absent op is the identity** on the row `select` builds, `built(T, R)`: its contract is derived from R, never written, and what it yields is what it selected. So a transaction with no op renames (`select: {v: a}, drop: [a], write: {b: v}`) or duplicates (`select: {v: a}, write: {b: v}`) a column and carries the rest, and its writes keep the selected values' ids ([Value IDs and Liveness](../semantics/runs.md)).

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
Open T wf   ⇔   dom(select) ⊆ paths(op.accepts),  and every q ∈ paths(op.accepts) overlaps some h ∈ dom(select)
                                                                   when T has an op: select builds op.accepts' shape
                cod(write) ∪ cod(update) ⊆ paths(op.yields)        when T has an op
                every h ∈ cod(write) ∪ cod(update) overlaps some op path
                                                                   when it has none; applying at R, h ∈ paths(built(T, R))
                no two op paths overlap
                no two of dom(write), dom(update) and drop overlap:  for distinct p, q among them,  not overlap(p, q)
Project(K) wf   always
```

### `T applies at R` (Applicability: T Can Act on Every Row of R)

Judged against the declared columns of the one input contract R.

```text
Open T applies at R   ⇔   T wf,  and
  • select(h) = o       ⇒  o ∈ paths(R),  and  R(o) ≤ op.accepts(h),
                           o marked at R,  and  h marked if R(o).occurs = Maybe          (Marks, below)
  • o ∈ drop            ⇒  o ∈ paths(R),  closed(parent(o)),  and  o marked at R
  • o ∈ dom(write)      ⇒  o ∉ paths(R),  closed(parent(o)),  and parent(o) is R or a namespace declared Always, at every level
                                                     judged before T's drops
  • o ∈ dom(update)     ⇒  o ∈ paths(R),  closed(parent(o)),  and every namespace above o is declared Always
  • write(o) = h  or  update(o) = h
                        ⇒  h marked at op.yields,  and  o marked on its last link if op.yields(h).occurs = Maybe

Project(K) applies at R   ⇔   cod(K) ⊆ paths(R),  each marked at R,
                              each out path o marked on its last link if R(K(o)).occurs = Maybe,
                              and no two out paths overlap,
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
- The op sees only the selected values, under its op paths.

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

## Marks

A link of a path may end in `?`: `note?`, `meta?.host`. The mark states presence on its own side of the arrow: the column there may be absent. It is never a guard: no read or edit is tested, skipped or changed by a mark. It says in the text what the contract already says.

- **Which side.** A source path's marks describe the input: R, for `select`'s outer paths, `drop`'s paths and a Project's outer paths; the op's output, `op.yields`, for the op paths `write` and `update` read. A destination's marks describe the output: the op row `select` builds, `built(T, R)`, for `select`'s op paths; `T(R)`, for the paths `write` and `update` bind; `Project(K)(R)`, for a Project's out paths. Above an out path's last link, each namespace is constructed Always, or carried Always, and takes no mark.
- **On the put side**, a target's last link is the column `T(R)` gives it, `op.yields(h)` as read: Maybe exactly when the output may be absent. So with a Maybe output `m`, the text is `write: {mask?: m?}`, and `update: {image: y}` with a Maybe `y` is refused: its honest text is `update: {image?: y?}`. An update of a Maybe column from an Always output needs no mark: `T(R)` has the column Always. The namespaces above a target are those of R, each Always (`ParentWeak` refuses an edit below a Maybe one), so a mark there is tolerated and changes nothing.
- **Agreement.** A `?` is required on every link that is Maybe on its side, by the link's own `occurs`: a column is only as present as its namespaces, so each Maybe link up the path needs its own mark. It is tolerated on an Always link. A missing mark is refused, `Unmarked`, naming the path and the link ([Building a Flow](../semantics/building-a-flow.md)).

```text
p marked at R   ⇔   for each link pᵢ of p:   own(R, p₁.….pᵢ) = Maybe   ⇒   pᵢ is marked ?
own(R, q)       =   the occurs q's column is declared with, in its namespace's row: not as read through the namespaces above it
```

- **A required read is judged by its case.** A read of a Maybe column that the op needs Always is `WeakInput` or `WeakStage`, and its text is unmarked, as the op needs it. The case stands for the missing marks on the column's own link and on the op path: its fix (Strengthen, or a required output upstream) makes the column Always, and the text right. A Maybe namespace above the column still needs its mark: Strengthen narrows the column, not the namespace.
- **In a document**, `?` is the last character of a plain YAML scalar, in keys and values, flow and block (`select: {n?: note?}`). Like `.`, it is reserved: no `Name` holds it.
- **Why.** Unmarked, `select: {n: note}` reads a value or nothing, on a fact its text doesn't show, and so does every path through a Maybe namespace; `update: {image: y}`, from a Maybe `y`, leaves `image` absent on some rows. Weighed: the text as it was, with the contract alone saying it (shortest, but a reader needs the contract at hand to see the branch); a mark on the last link only (shorter, but a path through a Maybe namespace still hides one); a mark that is a guard, acting only where the column is present (it adds behaviour, and a second branch, to every edit). Chosen: a mark per Maybe link, stating presence and nothing else, so each expression reads correctly on its own and no judgement but `Unmarked` changes.
- **What it costs.** Longer text where columns are optional, and when a contract makes a column Maybe, every unmarked path through it is refused until its text says so. That is the point, but it is churn. A builder that writes transactions for a program can infer every mark from the contracts; the marks are for the reader of the text.

## Op Paths

An op path is a path in the op row, as an out path is in the row a Project makes: `select: {x.a: w, x.b: z}` constructs the namespace `x` in the op row, holding `a` and `b`. Two spellings read the same, for `select` and for `project`: dotted, `{x.a: w, x.b: z}`, and nested, `{x: {a: w, b: z}}`, where a map value constructs the namespace its key names, and a string is an outer path. The writer's canonical form is dotted ([Type Documents](../documents/type-documents.md#rowtransactioncontractdoc)).

- **Construction.** A namespace an op path constructs is Always and closed, so its key takes no `?`; the columns in it are marked by what they hold ([Marks](#marks)). Op paths don't overlap: each names one column of the op row, and a path can't be both a column and the namespace above another.
- **Shape.** With an op, `select` must build what `op.accepts` declares: every op path is a path of `op.accepts`, and every path `op.accepts` declares is an op path, a namespace above one, or inside a namespace selected whole. `write` and `update` read op paths out of `op.yields` (`update: {image: out.y}`); with no op, out of `built(T, R)`.
- **Why.** Weighed: op names as single names, so op rows are flat but for namespaces selected whole (one form, but an op whose process declares a namespace gets one only if the outer row already has it, so a transaction can't gather scattered columns into it); and paths on the op side, built as a Project builds its out paths. Chosen: paths, so `select` and Project make rows by one rule, and the op row can have the structure its process declares.
- **What it costs.** Two spellings of one map, which the reader must flatten and the writer must choose between; a `T wf` that compares shapes, not name sets; and the lens laws and value ids are stated by path.

## Lens Laws

An Open transaction reads its op row out of the outer row and puts the op's output back. Written as a get and a put:

```text
get_T(r)      = { h ↦ r(select(h)) | h ∈ dom(select) }        by op path: the op row's namespaces constructed
put_T(r, y)   = (r − drop − dom(update))  ⊎  { o ↦ y(h) | write(o) = h  or  update(o) = h }
T[P](r)       = put_T(r, P(get_T(r)))

T is a lens   ⇔   select is one-to-one,   update = select⁻¹,   write = ∅,   drop = ∅
```

`select⁻¹` maps each outer path back to the op path it was read into, so `update = select⁻¹` updates every path it reads from the op path it read it into: `select: {x.a: w}, update: {w: x.a}`.

For a lens T, every r where T applies, and all op rows y, y′ of `op.yields`:

```text
GetPut    put_T(r, get_T(r))         = r
PutGet    get_T(put_T(r, y))         = y ↾ dom(select)
PutPut    put_T(put_T(r, y), y′)     = put_T(r, y′)
```

- `=` here is identity of values: the same values, under the same names. It compares no two values ([Values Have No Equality](row-contract.md#values-have-no-equality)).
- A lens updates each column it reads from the op path it read it into, and touches nothing else.
- **Every Open transaction factors into a lens and the two other kinds of edit**: a removal (its drops), the lens on the columns it selects and updates back under the same op path, and an insertion (its writes, and its updates from any other op path). The laws hold for the lens part; the removal and the insertion are what break them, by design.
- With no op, `P` is the identity, so `T[P](r) = put_T(r, get_T(r))`: a lens with no op changes nothing, which is GetPut.
- **`put_T` is one simultaneous function** of r and y: its removals read r, every target reads y, and no edit sees another's (no two targets overlap, `T wf`). Marks state presence and never test it, so the put has no conditions, and nothing orders its edits: any order of them gives the same row.

Document form: [RowTransactionContractDoc](../documents/type-documents.md#rowtransactioncontractdoc).
