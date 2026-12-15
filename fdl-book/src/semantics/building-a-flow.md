# Building a Flow

A flow is built by appending transactions to it one at a time. There is no separate builder: a **flow under construction** is a `RowProcessFlowContract` validated with the check on `yields` relaxed (prefix mode, [Validation](../documents/validation.md)). Its `yields` is a target its stages need not reach yet. `finalize` validates it in complete mode, and gives the flow.

### `F prefix-wf` (Prefix Well-Formedness: F's Stages Fold from Its Input; Its Output May Not Be Reached Yet)

```text
F prefix-wf   ⇔   closed(F.accepts),  closed(F.yields)
                  every op row of every Tᵢ is closed
                  Tᵢ applies at Rᵢ₋₁,  for every i,  in  fold(F.accepts) = R₀ … Rₙ
```

- `F wf ⇔ F prefix-wf and exit(Rₙ) ≤ F.yields` ([RowProcessFlowContract](../contracts/row-process-flow-contract.md)). Every well-formed flow is prefix well formed.
- A flow that is prefix well formed but not well formed is a flow in progress, not an error.

### `finalize(F)` (The Finished Flow)

```text
finalize(F)   =   F                                  where  F wf
                  refused, with missing(F) and why   otherwise
```

It changes nothing: it is validation in complete mode, which either confirms the flow or reports why its stages don't reach `yields`.

Appending Tₙ₊₁ to F, with F prefix-wf and `fold(F.accepts) = R₀ … Rₙ`, either refuses and leaves F unchanged, or yields F′, prefix well formed, with stages T₁ … Tₙ₊₁ and a possibly edited input R₀′. T₁ … Tₙ and `F.yields` never change.

## Cases

For each `select(h) = c` in Tₙ₊₁, with need `q = op.accepts(h)`:

| Case | Rₙ(c) | Outcome |
|----|----|----|
| `Guaranteed` | declared, `Rₙ(c) ≤ q` | fine |
| `New` | not in any of R₀ … Rₙ | rule Extend, or refused |
| `Gone` | not in Rₙ; in an earlier Rⱼ, dropped by stage k (the last to remove it) | refused |
| `WeakInput` | Maybe, q Always, carried unchanged from R₀ | rule Strengthen, or refused |
| `WeakStage` | Maybe, q Always, written by stage k | refused |
| `WrongType` | declared, `Rₙ(c).type ≰ q.type` | rule Strengthen if carried unchanged from R₀, or refused |

For each path c that Tₙ₊₁ writes, updates or drops, judged against Rₙ's declared paths:

| Case               | Rₙ(c)                   | Outcome |
|--------------------|-------------------------|---------|
| `WriteNew`         | write; not declared     | fine    |
| `WriteDeclared`    | write; declared         | refused |
| `UpdateDeclared`   | update; Always or Maybe, every namespace above c Always | fine    |
| `UpdateUndeclared` | update; not declared    | refused |
| `DropUndeclared`   | drop; not declared      | refused |
| `ParentWeak`       | write or update, or a carried Project's out path; a namespace above c Maybe at any level, or (write) not declared | refused |
| `ParentOpen`       | write, update or drop; c's namespace open | refused |

Tₙ₊₁ is also refused if it is not well formed (`OpMismatch`, `TargetConflict`), or if an op row is open (`OpenRow`).

Each path Tₙ₊₁ names is judged for its marks, on its own side ([Marks](../contracts/row-transaction-contract.md#marks)): a link Maybe there, written without `?`, is refused, `Unmarked`. Marks are judged at Rₙ′, after the coercion rules' edits: a column Extend adds is marked as it is added, and one Strengthen makes Always needs no mark. A read refused `WeakInput` or `WeakStage` is not also refused `Unmarked` for its own link or its op path: the case's fix makes the column Always, and the unmarked text right.

## Coercion Rules

Two rules let an append edit the flow's input, R₀. Each is governed by a policy, a parameter of assembly; neither is part of any contract.

```text
AssemblyRules = {
  extend: InputEditPolicy,
  strengthen: InputEditPolicy,
}

InputEditPolicy
  = Deny
  | Allow
  | Named(Set(Name))
```

- `AssemblyRules`: The coercion rules an assembly may use. With both policies `Deny`, F.accepts is fixed.
  - `extend`: Where rule Extend may add a column to the flow's input.
  - `strengthen`: Where rule Strengthen may narrow an input column: make it required, tighten its limits, or add checks.
- `InputEditPolicy`: Which input columns a rule may edit.
  - `Deny`: None: the rule never applies.
  - `Allow`: Any column.
  - `Named(Set(Name))`: Only the columns named.

```text
permits(Deny, c)        never
permits(Allow, c)       always
permits(Named(S), c)    ⇔   c ∈ S
```

The two rules are independent. Document form: [AssemblyRulesDoc](../documents/type-documents.md#assemblyrulesdoc).

### `ok(R₀′)` (Edit Acceptance: Every Earlier Stage Still Applies After an Edit to R₀)

```text
ok(R₀′)   ⇔   Tᵢ applies at Rᵢ₋₁′  for every i ∈ 1..n,   where  fold(R₀′) = R₀′ … Rₙ′
```

### Rule Extend (a Read of a Column New to the Flow Joins Its Input)

```text
Given     Tₙ₊₁.select(h) = c,   c ∉ paths(Rᵢ)  for every i ∈ 0..n,   parent(c) present and Always in R₀,
          and q = ∧ { op.accepts(h′) | Tₙ₊₁.select(h′) = c } is defined
Edit      R₀′ = R₀ ⊎ { c ↦ q }
Reaches   ok(R₀′),  and  c ∈ paths(Rₙ′)
Accepted  reaches,  and  permits(rules.extend, c)
```

### Rule Strengthen (a Narrower Read of an Input Column Narrows the Input)

```text
Given     Tₙ₊₁.select(h) = c,   c ∈ paths(R₀),   Rₙ(c) carried unchanged from R₀,
          Rₙ(c) ≰ q,   and  R₀(c) ∧ q  defined,        where  q = ∧ { op.accepts(h′) | Tₙ₊₁.select(h′) = c }
Edit      R₀′ = R₀ with R₀′(c) = R₀(c) ∧ q
Reaches   ok(R₀′),  and  Rₙ′(c) ≤ q
Accepted  reaches,  and  permits(rules.strengthen, c)
```

- Strengthen makes the input column what every reader needs: required if a reader needs it Always, within the tightest limits any reader needs, with every reader's checks. It covers `WeakInput`, and a `WrongType` whose column the flow carried unchanged from its input and whose need has a meet with it. A `WrongType` with no meet (an `f64` read as an `i64`) stays refused.
- Its edit never fails to reach: the narrower column fits wherever the old one did, so every earlier stage still applies.

- **An open parent.** parent(c) may be open: then c is a name it doesn't declare, which a row of R₀ may hold hidden, and the edit declares it, with the contract its reader needs. From R₀′ on, the caller is checked at entry: a hidden value at c that doesn't satisfy q is refused there, and a caller whose contract leaves that namespace open must declare c, since fit doesn't probe ([Row Fit](../contracts/row-contract.md#r₁--r₂-row-fit-every-row-of-r₁-is-a-row-of-r₂)). This is how a flow reads a name its caller sends, undeclared, in an open namespace. The edit is to the flow's input contract, not to a row: no transaction writes, updates or drops inside the namespace, so `ParentOpen`, which refuses those, doesn't arise, and the namespace stays open. Without the edit, the read stays refused, `New`: no stage reads a name nothing declares.
  - **Why.** Weighed: refusing every read of an undeclared name (sound, but a flow can't take a setting its caller passes in an open bag without restating the bag); reading it unchecked (probing: the read would trust a value no contract describes); and declaring it on the input, as Extend does for any new column. Chosen: Extend, so the read is checked as every input is, at entry.
  - **What it costs.** The flow's input states one more column, and a caller that sends the namespace open must now declare it. Nothing earlier in the flow changes: no stage held c, so every stage still applies (`ok`), and an earlier write of c would have declared it, so Extend wouldn't be tried.
- **Several needs of one new column** (one transaction selecting c into more than one op path) combine by meet ([RowContract](../contracts/row-contract.md#meet)): Extend adds the weakest column that fits them all, once. If they have no meet, Extend's Given fails, and c is refused as `New`.

**Every rule is tried** when its Given holds, whether or not its policy permits it. If the edit reaches Rₙ and is permitted, the column is fine. Otherwise the column is refused with its own case (`New`, `WeakInput` or `WrongType`), and the attempt is recorded under `rule`: the edit, whether it is permitted, and the stages that stop it. So a refusal says whether permitting the rule would help.

### The Append

```text
R₀′       = R₀ with every accepted edit
F′        = F with  accepts: R₀′,  stages: [T₁ … Tₙ₊₁]          fold(R₀′) = R₀′ … Rₙ₊₁′
```

- `rules` is the assembly's `AssemblyRules`. Each rule is judged on its own policy.
- All or nothing: every column Tₙ₊₁ names is judged. If any is refused, the append is refused.
- An implementation may decide `ok` incrementally (by value ids, [Value IDs and Liveness](runs.md)), but must agree with the fold.

## Refusal Records

A refused append returns every problem. Checking a flow document returns the same records, with `stage` the failing one.

```text
AppendRefusal = {
  stage: ℕ,
  column: Name,
  case: RefusalCase,
  origin: Origin?,
  rule: RuleAttempt?,
  fix: Text?,
}

RefusalCase
  = New
  | Gone
  | WeakInput
  | WeakStage
  | WrongType
  | WriteDeclared
  | UpdateUndeclared
  | DropUndeclared
  | ParentWeak
  | ParentOpen
  | OpMismatch
  | TargetConflict
  | OpenRow
  | Unmarked

Origin
  = Entry
  | Stage(ℕ)

RuleAttempt = {
  edit: InputEdit,
  permitted: Bool,
  blocked: [Blocked],
}

InputEdit
  = Extend(ColumnContract)
  | Strengthen(ColumnContract)

Blocked = {
  stage: ℕ,
  why: Text,
}
```

- `AppendRefusal`: One reason an append was refused.
  - `stage`: The stage being appended, n + 1.
  - `column`: The outer name in Tₙ₊₁.
  - `case`: Why it was refused.
  - `origin`: Where the value at `column` was born, if it exists.
  - `rule`: The coercion rule tried for this column, if one applies, and how it went.
  - `fix`: A suggested change, where one exists.
- `RefusalCase`: Why a column was refused. Each case has one category, the table below's, from the four of [Document Problems](../documents/problems.md#categories): a column that isn't there to read or edit is `absent`, an op row left open is `malformed`, and every other case, a rule of assembly broken, is a `constraint`. The record doesn't hold the category: it follows from the case.
  - `New`: A read of a column no earlier stage state has held, the flow's input included.
  - `Gone`: A read of a column that an earlier stage dropped, whether it came from the flow's input or was written by a stage. Its origin is the dropped value's birth.
  - `WeakInput`: A required read of a column optional on the flow's input.
  - `WeakStage`: A required read of a column an earlier stage wrote as optional.
  - `WrongType`: A read whose value types don't fit.
  - `WriteDeclared`: A write onto a declared column.
  - `UpdateUndeclared`: An update of an undeclared column.
  - `DropUndeclared`: A drop of an undeclared column.
  - `ParentWeak`: An edit that would create a namespace in part: a write into a namespace that may be absent or isn't declared, an update inside a namespace that may be absent, or an out path of a Project with carry written into a carried namespace that may be absent. On a row without that namespace, the edit would leave it holding only what was written, short of its contract. A namespace is created only by writing it whole.
  - `ParentOpen`: An edit inside an open namespace, which may already hold the name undeclared.
  - `OpMismatch`: Not well formed: select or its targets disagree with the op.
  - `TargetConflict`: Not well formed: two paths of write, update and drop overlap (the same path, or one inside the other), or two op paths of select do.
  - `OpenRow`: An op row is open.
  - `Unmarked`: A link of a path that is Maybe on its side, written without `?`. `column` is the path; one record per link.
- `Origin`: Where a value was born.
  - `Entry`: The flow's input.
  - `Stage(ℕ)`: Written or updated by that stage.
- `RuleAttempt`: A coercion rule tried for the column, permitted or not.
  - `edit`: The edit to R₀ it would make.
  - `permitted`: Whether the rule's policy permits it for this column.
  - `blocked`: Each earlier stage that stops the edit. Empty when the edit reaches Rₙ: then the column was refused only because the rule isn't permitted, and permitting it would fix it.
- `InputEdit`: An edit a coercion rule makes to the flow's input.
  - `Extend(ColumnContract)`: Rule Extend: add the column, with the contract its reader needs.
  - `Strengthen(ColumnContract)`: Rule Strengthen: narrow the column to this contract, `R₀(c) ∧ q`.
- `Blocked`: An earlier stage that stops a coercion edit: it would no longer apply, or would remove the column (a drop, or a Project that doesn't keep it).
  - `stage`: The earlier stage.
  - `why`: How it stops the edit.

| Case | Category | Message | Fix |
|----|----|----|----|
| `New`, edit reaches, not permitted | absent | c isn't in the flow's row at stage n; Extend would add it, but isn't permitted for c | permit c in the extend policy, or declare c on F.accepts |
| `New`, edit blocked | absent | c isn't in the flow's row at stage n; Extend's edit wouldn't reach it: stage k stops it (and, if not permitted, permitting it wouldn't help) | per `blocked`: keep c through stage k |
| `Gone` | absent | c was dropped at stage k | read c before stage k, or stop dropping it there |
| `WeakInput`, not permitted | constraint | stage n+1 requires c; the flow's input has it as optional | permit c in the strengthen policy, or make c required on F.accepts |
| `WeakStage` | constraint | c is optional as written by stage k's process | make stage k's op output required, or accept optional here |
| `WrongType`, carried from the input, not permitted | constraint | stage n+1 needs c narrower than the flow's input declares it | permit c in the strengthen policy, or narrow c on F.accepts |
| `WrongType`, otherwise | constraint | c's sig is s₁ (from origin); stage n+1 needs s₂, and they have no meet, or c isn't carried from the input | none: change the reader or the writer |
| `WriteDeclared` | constraint | stage n+1 writes c, which is declared | use update |
| `UpdateUndeclared` | absent | stage n+1 updates c, which isn't declared | use write |
| `DropUndeclared` | absent | stage n+1 drops c, which isn't declared | remove the drop |
| `ParentWeak` | constraint | stage n+1 writes, updates or projects c into a namespace that may be absent | make the namespace Always, or write, update or project it whole |
| `ParentOpen` | constraint | stage n+1 edits c inside an open namespace | close the namespace |
| `OpMismatch` | constraint | select or a target of Tₙ₊₁ disagrees with its op | per the mismatch |
| `TargetConflict` | constraint | Tₙ₊₁'s edits name c and a path overlapping it (c itself, or inside it), in two of write, update and drop, or two of its op paths overlap; `column` is the containing path | keep one, or edit inside c without editing c |
| `OpenRow` | malformed | an op row of Tₙ₊₁ is open | set `undeclared: deny` |
| `Unmarked` | constraint | stage n+1 names c, and its link l may be absent there, but isn't marked | write c with every Maybe link marked: `l?` |
