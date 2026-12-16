# RowContract

## Overview

A row contract is the structural type of a row: the columns it declares, what each holds, and whether it admits columns it doesn't declare.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/c1-row-contract.yaml}}
```

- ① `undeclared` is omitted, so the row is **closed**: a row of this contract holds no column it doesn't declare. A flow's rows are always closed.
- ② A **leaf**: one value, of a sig. A tensor sig gives the kind, element kind, dtype, and a size or `_` (any size) for each axis; `rank: 3` is three axes of any size.
- ③ A **scalar with limits and checks**: an `f64` between 0 and 4, which must also pass the named check `finite`. Limits are part of the type and are compared by fit; checks are run, never compared.
- ④ **Presence**: `note` is `maybe`, so a row may lack it. Every other column is `always`, by default: a row must have it.
- ⑤ A **namespace**: a scope of columns of its own, reached by path (`meta.run_id`). Each leaf in it is its own value.
- ⑥ A **list**: one value, holding up to 16 elements, each a value of `of`. Nothing inside a list is reached by a transaction.

A row satisfies the contract to a chosen depth: its kinds (`Variant`), its sigs' metadata (`Sig`), or also its limits and checks (`Checks`), which read the values. One contract fits another when every row of the first is a row of the second. Below are the types, then satisfaction, descriptions, fit, meet and join.

## Types

```text
RowContract = {
  undeclared: Undeclared,
  columns: {Name → ColumnContract},
}

Undeclared
  = Allow
  | Deny

ColumnContract = {
  occurs: Occurs,
  type: ValueType,
}

Occurs
  = Always
  | Maybe

ValueType
  = Leaf {
      sig: Sig,
      checks: [CheckRef],
    }
  | Row(RowContract)
  | List {
      of: ValueType,
      min_len: ℕ?,
      max_len: ℕ?,
      checks: [CheckRef],
    }

Sig
  = Tensor {
      dkind: DKind,
      dtype: DType,
      shape: [AxisSize],
    }
  | TensorData {
      dkind: DKind,
      dtype: DType,
      shape: [AxisSize],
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
      finite: Bool,
    }
  | String {
      min_len: ℕ?,
      max_len: ℕ?,
    }
  | ValueNode
  | Ext {
      type_name: TypeName,
    }
  | Unit

AxisSize
  = Fixed(ℕ)
  | Any

CheckRef = {
  check: CheckName,
  config: ConfigValue,
}
```

- `RowContract`: The structural type of a row.
  - `undeclared`: Whether a row may hold columns this contract doesn't declare.
  - `columns`: The declared columns.
- `Undeclared`: Whether a contract admits columns it doesn't declare.
  - `Allow`: Open: an undeclared column is admitted.
  - `Deny`: Closed: no undeclared column is admitted.
- `ColumnContract`: One declared column.
  - `occurs`: How often a row has the column.
  - `type`: What the column holds.
- `Occurs`: How often a row has a column; `Always ≤ Maybe`. Prose calls an `Always` column *required* and a `Maybe` column *optional*. A conditional case, `When`, is planned.
  - `Always`: Every row has the column: exactly one value.
  - `Maybe`: A row may lack the column: zero or one value.
- `ValueType`: What a column holds.
  - `Leaf`: A single value.
    - `sig`: What the value is, read from its metadata alone.
    - `checks`: Conditions on the value; run, never compared.
  - `Row(RowContract)`: A namespace: a scope of its own columns, open or closed, reached by path.
  - `List`: A sequence of values, every one a value of `of`. A list is one value: it has one value id, and moves and is released whole.
    - `of`: The element type: a leaf, a row (a record) or a list.
    - `min_len`: The fewest elements allowed. Absent: no bound.
    - `max_len`: The most elements allowed. Absent: no bound.
    - `checks`: Conditions on the whole list; run, never compared. A check on `of` runs on each element.
- `Sig`: What kind of value a column holds: a value-library tensor or tensor data, with a size or any size for each axis; one of the row's own scalar kinds, with its limits; or an external type, by name.
  - `Tensor`: A tensor on a device.
    - `dkind`: The element kind.
    - `dtype`: The element dtype.
    - `shape`: One entry per axis; its length is the rank, at least 1 ([no rank 0](#types), for now).
  - `TensorData`: Host tensor data.
    - `dkind`: The element kind.
    - `dtype`: The element dtype.
    - `shape`: One entry per axis; its length is the rank, at least 1.
  - `Bool`: True or false.
  - `I64`: A signed 64-bit integer.
    - `min`: The least value allowed. Absent: no bound.
    - `max`: The greatest value allowed. Absent: no bound.
  - `U64`: An unsigned 64-bit integer.
    - `min`: The least value allowed. Absent: no bound.
    - `max`: The greatest value allowed. Absent: no bound.
  - For now, an `I64` or `U64` limit, or a value written in a document, lies within ±(2⁵³ − 1): integers every reader holds exactly, a JavaScript number included, so no reader rounds one and every implementation compares them alike. Larger ones are refused where they are read ([Type Documents](../documents/type-documents.md)). The full 64-bit range waits on readers that keep integers exact ([Future Work](../beyond/future/documents.md)).
  - `F64`: A 64-bit float. NaN, Infinity and -Infinity are values of it unless `finite`. **Limits must be orderable**, on both sides of the comparison: a limit is a number or an infinity, never NaN ([Type Documents](../documents/type-documents.md)), and a value judged by a limit must be one too. NaN lies within no order, so a `min` or a `max` refuses it, `finite` or not; the infinities are ordered, and judged by the limits like any number. So `{f64: {min: -.inf, max: .inf}}` is any number but NaN, and a bare `f64` admits NaN.
    - `min`: The least value allowed. Absent: no bound.
    - `max`: The greatest value allowed. Absent: no bound.
    - `finite`: Whether NaN and the infinities are refused.
  - `String`: A string of text. Its length is its number of Unicode code points (scalar values), not bytes, UTF-16 units or grapheme clusters, so it is the same in every implementation and every Unicode version: `𝄞` has length 1, though UTF-16 writes it as two units.
    - `min_len`: The least length allowed. Absent: no bound.
    - `max_len`: The greatest length allowed. Absent: no bound.
  - `ValueNode`: Free-form data: a tree of `ValueNode`s ([Terms, Types and Judgements](terms.md)). Typed no further: any tree is a value of it.
  - `Ext`: A value of a type defined outside fdl, registered with the value library. fdl sees into it no less than into a string: it judges its type, never its contents.
    - `type_name`: The type's registered name.
  - `Unit`: A sequence point.
- `AxisSize`: One axis of a tensor sig.
  - `Fixed(ℕ)`: The axis has exactly this size.
  - `Any`: Any size, written `_`.
- `CheckRef`: A check, by reference: a check library binds the name, and builds the check from the config.
  - `check`: The bound name.
  - `config`: The check's parameters.

```text
names(R)      = dom(R.columns)
paths(R)      = names(R),  and  c.p  for each c with R(c).type = Row(R′) and every p ∈ paths(R′)
R(c)          = R.columns(c)
R(c.p)        = R′(p)    where R(c).type = Row(R′),            the column at a path;
                with occurs Maybe if R(c) or any namespace between is Maybe
p ⊑ q         ⇔  p = q,  or  q = p.q′                          p contains q
overlap(p, q) ⇔  p ⊑ q  or  q ⊑ p
parent(p)     = R itself for a name;   the namespace's row R′ for p = c.n, where R(c).type = Row(R′)
leaves(R, p)  = the paths q ∈ paths(R) with p ⊑ q whose column is not a namespace
open(R)    ⇔  R.undeclared = Allow
closed(R)  ⇔  R.undeclared = Deny
R − S, R ⊎ m    act on R's columns by path; each row's undeclared is kept
rank(s)       = |s.shape|,  for a Tensor or TensorData sig s
```

- **A namespace is a scope.** A `Row(R′)` column is a namespace: its columns are reached by path (`bundle.image`), and each leaf in it is a value of its own, with its own value id and lifetime. The namespace itself is not a value and has no id.
- **It can be handled whole.** A namespace can be selected into an op, written, updated, dropped or moved as a unit ([RowTransactionContract](row-transaction-contract.md)); that acts on every leaf in it.
- **A column is only as present as its namespaces.** Read by path, a column inside a Maybe namespace is Maybe, whatever its own `occurs`: the namespace may be absent.
- **Presence is its own fact.** A namespace is present or absent apart from its leaves: a Maybe namespace may be absent, or present with no columns. Dropping its last leaf leaves it present.

- **Identity and reach stop at a value.** Everything inside a list is data: an element, and every part of an element record, has no value id of its own and is reached by no transaction. It is judged only by its contract.
- **Two kinds of scalar.** `Bool`, `I64`, `U64`, `F64` and `String` are the row's own scalar kinds: one width each, since a dynamic value in a column costs more than a narrower type would save. A value-library scalar, with [fdl's dtypes](terms.md#why-fdl-owns-its-dtypes), is `TensorData` of shape `[1]`.
- **No rank 0, for now.** A `Tensor` or `TensorData`, sig or value, has at least one axis: every reader refuses `rank: 0` and `shape: []`. This is burn's restriction, not fdl's: burn, the value library fdl's Rust crates run on, has no rank-0 tensor, and rank-0 data, which could never move to a device, is refused with it to keep `Tensor` and `TensorData` alike. Rank 0 for both is [Future Work](../beyond/future/types-and-presence.md), when burn has it.
- Two CheckRefs are equal when their names are equal and their configs are equal by [ValueNode Equality](terms.md#valuenode-equality): key order plays no part, NaN equals NaN, and `.inf` differs from `-.inf` and from `null`. A check name the check library doesn't have is refused by `init` ([Binding](../semantics/binding.md)).
- Checks are written on F.accepts, F.yields, and each op's accepts and yields. A derived stage contract carries each value's checks from its origin (the flow's input, or the op output that wrote it). An op's input checks run when a value is selected into it.
- In a flow, every row root is closed ([RowProcessFlowContract](row-process-flow-contract.md)). Any RowContract may be open elsewhere.

## Satisfaction

```text
ValidationDepth
  = Variant
  | Sig
  | Checks
```

- `ValidationDepth`: How deep satisfaction validates each value. Each level includes the ones before it. Structure (required names present, no undeclared names in a closed row) is validated at every depth.
  - `Variant`: The value's kind (Tensor, TensorData, Bool, I64, U64, F64, String, ValueNode, Ext, Unit, or a row), and an Ext's type name, which is what an Ext's kind means. Metadata only.
  - `Sig`: Also the rest of its sig's metadata: a tensor's dkind, dtype, rank, and each fixed axis size. Metadata only.
  - `Checks`: Also a scalar's limits, and its named checks. May read the data.

### `r ⊨ R releasing M, to d` (Satisfaction: Row r Satisfies Contract R with the Names M Released, Validated to Depth d)

```text
r ⊨ R releasing M, to d   ⇔   r ⊨ (R − M) to d   and   M ∩ dom(r) = ∅
r ⊨ R to d                ⇔   r ⊨ R releasing ∅, to d

r ⊨ R to d   ⇔   for every name c:
  • R(c).occurs = Always                 ⇒  c ∈ dom(r),  and  r(c) ⊨ R(c).type to d
  • R(c).occurs = Maybe,  c ∈ dom(r)     ⇒  r(c) ⊨ R(c).type to d
  • c ∉ names(R),  closed(R)             ⇒  c ∉ dom(r)
```

### `v ⊨ τ to d` (Value Satisfaction: Value v Has Value Type τ, Validated to Depth d)

```text
v ⊨ Row(R′) to d                    ⇔   v is a row,  and  v ⊨ R′ to d
v ⊨ List { of: τ, min_len, max_len, checks } to d
    to Variant                      ⇔   v is a list,  and every element e ⊨ τ to Variant
    to Sig                          ⇔   to Variant,  its length is within the bounds,  and every e ⊨ τ to Sig
    to Checks                       ⇔   to Sig,  every e ⊨ τ to Checks,  and every check in checks passes on v
v ⊨ Leaf { sig: s, checks: cs } to d
    to Variant                      ⇔   v's kind is s's kind,  and  if s = Ext { type_name: t },  v's type name is t
    to Sig                          ⇔   v's sig metadata matches s's:  a tensor's dkind and dtype are s's,
                                        |v.shape| = rank(s),  and for every axis i:
                                        s.shape[i] = Any,  or  s.shape[i] = Fixed(v.shape[i])
    to Checks                       ⇔   to Sig,  v is within s's limits,  and every check in cs passes on v
```

### `r ↾ R` (Restriction: r with Only the Names R Declares)

```text
r ↾ R   = { c ↦ r(c) | c ∈ dom(r) ∩ names(R) }
```

- Restriction keeps a row's declared part and drops the rest, so a row that holds more than R declares (an environment, a stored row) can be judged by `r ↾ R ⊨ R to d`. Satisfaction itself stays strict: `r ⊨ R` still refuses an undeclared name in a closed R.
- It acts on the top level only. A namespace value is kept whole, and its own contract judges it.
- Whether a run restricts its input before checking it is drafted with run semantics ([Drafts](../beyond/drafts.md#a-run)).

### Values Have No Equality

No rule compares two values. A value is judged only against a contract (satisfaction), and contracts against each other (fit). A tool that compares values, such as a test or a golden file, chooses its own tolerance. [ValueNode Equality](terms.md#valuenode-equality) is not an exception: it compares contracts' parts (a check's config), never a row's values, even a `value_node` column's.

## Descriptions

A row's description is its metadata, without its values: what satisfaction reads at depths `Variant` and `Sig`.

```text
RowDescription = {Name → ValueDescription}

ValueDescription
  = Tensor { dkind: DKind, dtype: DType, shape: [ℕ] }
  | TensorData { dkind: DKind, dtype: DType, shape: [ℕ] }
  | Bool
  | I64
  | U64
  | F64
  | String
  | ValueNode
  | Ext { type_name: TypeName }
  | Unit
  | Row(RowDescription)
  | List([ValueDescription])
```

- `RowDescription`: A row's metadata: each value's description, by name.
- `ValueDescription`: A value's kind and metadata, without the value.
  - `Tensor`, `TensorData`: Also the shape: every axis's size, where a sig may leave a size open.
    - `dkind`: The element kind.
    - `dtype`: The element dtype.
    - `shape`: The size of each axis; its length is the rank, at least 1 ([no rank 0](#types), for now).
  - `Bool`, `I64`, `U64`, `F64`, `String`: The scalar kinds. A description holds no value, so it says nothing about limits.
  - `Ext`: An external type, by name.
    - `type_name`: The type's registered name.
  - `Unit`: A sequence point.
  - `Row(RowDescription)`: A namespace value, described.
  - `List([ValueDescription])`: A list, each element described.

### `desc(r)`, `d ⊨ R to d′`, `exact(d)`

```text
desc(r)          = the description of row r: each value's kind and metadata

d ⊨ R to d′      for d′ ∈ { Variant, Sig }: as r ⊨ R to d′, reading d for r
                 r ⊨ R to d′   ⇔   desc(r) ⊨ R to d′

exact(d)         = { undeclared: Deny,
                     columns: { c ↦ { occurs: Always,  type: exact(d(c)) } | c ∈ dom(d) } }
exact(Tensor { dkind, dtype, shape })   = Leaf { sig: Tensor { dkind, dtype, shape: [Fixed(n) for n in shape] },  checks: [] }
exact(Row(d′))                          = Row(exact(d′))
exact(List([e₁ … eₙ]))                  = List { of: exact(e₁) ∨ … ∨ exact(eₙ),  min_len: n,  max_len: n,  checks: [] }
                                          undefined for an empty list, or elements with no join
exact(any other kind k)                 = Leaf { sig: k with no limits,  checks: [] }
```

- A description can be judged only to `Sig`: limits and checks read values.
- `exact(d)` is defined when every list in d is non-empty and its elements' exact types have a join.
- `exact(d)` is the tightest contract a row of description d satisfies to `Sig`: closed at every level, every column required, every sig exact, every tensor axis's size fixed. `desc(r) ⊨ exact(desc(r)) to Sig` always holds.
- Descriptions serve stored rows, golden files and tools: a row can be described, and checked against a contract, without its data. How rows are stored is not part of this spec.

## Fit

### `τ₁ ≤ τ₂` (Value-Type Fit: Every Value of τ₁ Is a Value of τ₂)

```text
Leaf { sig: s₁, … } ≤ Leaf { sig: s₂, … }   ⇔   s₁ ≤ s₂          checks play no part
Row(R₁) ≤ Row(R₂)                           ⇔   R₁ ≤ R₂
List { of: τ₁, … } ≤ List { of: τ₂, … }     ⇔   τ₁ ≤ τ₂,  and  the length bounds by inclusion, as a scalar's limits
Leaf, Row and List fit only their own kind
```

### `s₁ ≤ s₂` (Sig Fit: Every Value of s₁ Is a Value of s₂)

```text
s₁ ≤ s₂   ⇔   s₁ and s₂ are the same kind,  and
  • Tensor, TensorData:  dkind, dtype and rank equal                  exact
                         s₁.shape[i] ≤ s₂.shape[i]  for every axis i  by inclusion
  • Ext:                 type_name equal                              exact
  • Bool, ValueNode, Unit:   always
  • I64, U64, F64:       s₂.min absent, or s₁.min ≥ s₂.min;   s₂.max absent, or s₁.max ≤ s₂.max
                         F64: s₂.finite  ⇒  s₁.finite
  • String:              s₂.min_len absent, or s₁.min_len ≥ s₂.min_len;   s₂.max_len absent, or s₁.max_len ≤ s₂.max_len
```

- A scalar's limits fit by inclusion: a provider that promises a narrower range fits wherever a wider one is accepted. A missing bound on the provider's side is no promise, so it fits only a consumer with no bound there either.
- A tensor's axis sizes fit the same way. `_` on the provider's side is no promise, so it fits only `_`:

```text
a₁ ≤ a₂   ⇔   a₂ = Any,  or  a₁ = a₂                      (Axis Fit)
```

### `C₁ ≤ C₂` (Column Fit: a Column of C₁ Can Stand Where C₂ Is Wanted)

```text
C₁ ≤ C₂   ⇔   (C₂.occurs = Always  ⇒  C₁.occurs = Always)
              and  C₁.type ≤ C₂.type
```

### `R₁ ≤ R₂` (Row Fit: Every Row of R₁ Is a Row of R₂)

```text
R₁ ≤ R₂   ⇔   for every name c:
  • c ∈ names(R₁) ∩ names(R₂)   ⇒  R₁(c) ≤ R₂(c)
  • c ∈ names(R₂) − names(R₁)   ⇒  R₂(c).occurs = Maybe,  and  closed(R₁)
  • c ∈ names(R₁) − names(R₂)   ⇒  open(R₂)
  • open(R₁)                    ⇒  open(R₂),  and  names(R₂) ⊆ names(R₁)      (no probing)
```

## Meet

### `C₁ ∧ C₂` (Column Meet: The Weakest Column That Fits Both, If There Is One)

```text
C₁ ∧ C₂   = { occurs: Always if C₁.occurs = Always or C₂.occurs = Always,  else Maybe,
              type:   C₁.type ∧ C₂.type }                         undefined if the types have no meet

Leaf { sig: s₁, checks: cs₁ } ∧ Leaf { sig: s₂, checks: cs₂ }
          = Leaf { sig: s₁ ∧ s₂,  checks: cs₁, then each check of cs₂ not in cs₁ }
Row(R₁) ∧ Row(R₂)   = Row(R₁)   if R₁ = R₂;  otherwise undefined
List { τ₁, … } ∧ List { τ₂, … }
          = List { of: τ₁ ∧ τ₂,  the length bounds intersected,  checks of both }      undefined if either part is
Leaf, Row and List meet only their own kind

s₁ ∧ s₂   undefined unless s₁ and s₂ are the same kind;  then
  • Tensor, TensorData:  undefined unless dkind, dtype and rank are equal;  then axis by axis:
                         Any ∧ a = a,   Fixed(n) ∧ Fixed(n) = Fixed(n),   Fixed(n) ∧ Fixed(m) undefined for n ≠ m
                         (undefined if any axis is)
  • Ext:                 s₁ if s₁ = s₂;  otherwise undefined
  • Bool, ValueNode, Unit:   s₁
  • I64, U64, F64:       min = the greater of the mins,  max = the lesser of the maxes  (an absent bound is no bound);
                         F64: finite if either is;   undefined if min > max
  • String:              min_len, max_len the same way;   undefined if min_len > max_len
```

- `C₁ ∧ C₂ ≤ C₁` and `C₁ ∧ C₂ ≤ C₂`, and any column that fits both fits `C₁ ∧ C₂`: it is the weakest column every reader of either can accept. It is commutative, associative and idempotent, up to the order of checks.
- Meet narrows; it never invents. Two tensors meet axis by axis: `[3, _, _] ∧ [_, 64, _] = [3, 64, _]`, and `[3, _, _] ∧ [4, _, _]` is undefined. Two Ext types or two namespaces meet only when they are equal.
- It combines several needs of one column, as when one transaction selects a new input column into two op paths with different needs ([Building a Flow](../semantics/building-a-flow.md)).

## Join

### `C₁ ∨ C₂` (Column Join: The Strongest Column Both Fit, If There Is One)

```text
C₁ ∨ C₂   = { occurs: Maybe if C₁.occurs = Maybe or C₂.occurs = Maybe,  else Always,
              type:   C₁.type ∨ C₂.type }                          undefined if the types have no join

Leaf { s₁, cs₁ } ∨ Leaf { s₂, cs₂ }   = Leaf { sig: s₁ ∨ s₂,  checks: the checks in both }
List { τ₁, … } ∨ List { τ₂, … }       = List { of: τ₁ ∨ τ₂,  the length bounds' hull,  checks in both }
Row(R₁) ∨ Row(R₂)                     = Row(R₁ ∨ R₂)
Leaf, Row and List join only their own kind

R₁ ∨ R₂   = closed if R₁ and R₂ both are,  otherwise open;  with, for every name c:
  • c ∈ names(R₁) ∩ names(R₂)   ⇒  R₁(c) ∨ R₂(c)
  • c ∈ names(R₁) − names(R₂)   ⇒  R₁(c) as Maybe,  if closed(R₂);  otherwise not declared
  • c ∈ names(R₂) − names(R₁)   ⇒  R₂(c) as Maybe,  if closed(R₁);  otherwise not declared

s₁ ∨ s₂   undefined unless s₁ and s₂ are the same kind;  then
  • Tensor, TensorData:         undefined unless dkind, dtype and rank are equal;  then axis by axis:
                                a ∨ a = a,   otherwise Any
  • Ext:                        s₁ if s₁ = s₂;  otherwise undefined
  • Bool, ValueNode, Unit:      s₁
  • I64, U64, F64:              min = the lesser of the mins,  max = the greater of the maxes  (absent if either is);
                                F64: finite only if both are
  • String:                     min_len, max_len the same way
```

- `C₁ ≤ C₁ ∨ C₂` and `C₂ ≤ C₁ ∨ C₂`, and `C₁ ∨ C₂` fits every column both fit: it is the strongest contract a value of either satisfies. It is what a list's element type is, when it is found from the elements ([Descriptions](#descriptions)).
- Two tensors that differ only in sizes join to `_` where they differ: the masks `[64, 64]` and `[32, 32]` of a list have element type `[_, _]`.
- A column only one side declares is Maybe in the join when the other side is closed, since that side's rows never hold it. When the other side is open, its rows may hold that name with any value, so the join doesn't declare it: it asks no question of a row that neither side's contract answers (no probing).
- So `closed{a} ∨ open{a, b}` is `open{a, b: Maybe}`, which is stronger than `open{a}`: a row of either holds `b` only as the open side types it.

## Why Axis Sizes, and Not Names

A tensor sig gives each axis a size or `_`, compared one column at a time, and nothing more: no named axes (`[c, h, w]` beside `[h, w]`) and no expressions (`h * w`). This is the smallest form that puts shapes in contracts and judges them statically, at depth `Sig`, on descriptions too; and it changes the form of no rule: only the order on a tensor leaf, from equality to an inclusion axis by axis. `rank: 3` already meant `[_, _, _]`.

Its cost: a size does not pass through a process whose contract doesn't name it. A process of `[_, _, _] → [_, _, _]` can't fill an op whose `yields` promises `[3, _, _]`, so a size survives a flow only along carried columns, or through processes that state it, as a scalar's limits do today. Named axes, scoped to a row or to a process contract, would lift that; they change row fit, process fit, meet and the fold, and are [Future Work](../beyond/future/types-and-presence.md). Nothing written here is withdrawn when they come: `AxisSize` gains a case.

The form is the static part of bunsen's [shape contracts](https://docs.rs/bunsen/0.46.0/bunsen/contracts/index.html), written the same way: `_` for an axis of any size, and an integer for a fixed one, so `[3, _, _]` means one thing in both. bunsen's fuller pattern language also has named params and labels (`"h" = _`), expressions over them (`"h_wins" * "size"`) and `...`, and solves them against each shape at run time. In a contract those are relations between sizes, or a rank left open, so they wait with named axes; when they come, they take bunsen's syntax.

Document form: [RowContractDoc](../documents/type-documents.md#rowcontractdoc).
