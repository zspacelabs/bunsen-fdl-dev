# Assembly

Exercises [Building a Flow](../semantics/building-a-flow.md): every select case, both coercion rules, an edit that fails, all-or-nothing, and refusal records. Each candidate is appended, on its own, as stage 3 of this flow, under construction:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b6-flow.yaml}}
```

- ① Stage 1 takes `seed`, moving it into its op, and writes `b` as Maybe and `tmp` as Always. `out` may be absent, so `b?` and `out?` are marked: where `out` is absent, `b` is too.
- ② Stage 2 consumes `tmp`: it takes it into its op, which yields nothing. So `R₂ = {a, hint, b}`, with `hint` from R₀ and `b` from stage 1, and `tmp` is gone.

Open in the explorer: [Flows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/flows?example=b6-flow), [Append](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append?example=b6-flow).

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b6-appends.yaml}}
```

Open in the explorer: [Append](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append?example=b6-appends), with `read_c`, `read_hint`, `read_a_unit`, `read_b` and `read_a` appended in turn under both `allow`: each edit to R₀ is shown with the layer that made it, `read_b` is refused, and `read_a` is not reached.

The outcome under four `AssemblyRules`; an omitted policy is `deny`:

| Candidate | Case | `{}` | `extend: allow` | `strengthen: allow` | both `allow` |
|----|----|----|----|----|----|
| `read_a` | `Guaranteed` | appended | appended | appended | appended |
| `read_c` | `New` | refused | appended; R₀ gains `c` | refused | appended; R₀ gains `c` |
| `read_seed` | `Gone`, origin Entry | refused | refused | refused | refused |
| `read_hint` | `WeakInput` | refused | refused | appended; `hint` becomes Always on R₀ | appended; `hint` becomes Always on R₀ |
| `read_b` | `WeakStage`, origin Stage(1) | refused | refused | refused | refused |
| `read_a_i64` | `WrongType`, origin Entry | refused | refused | refused | refused |
| `read_a_unit` | `WrongType`, origin Entry | refused | refused | appended; `a` becomes `f64` in 0..1 on R₀ | appended; `a` becomes `f64` in 0..1 on R₀ |
| `read_tmp` | `Gone`, origin Stage(1) | refused | refused | refused | refused |
| `read_a_seed` | `Guaranteed` and `Gone` | refused | refused | refused | refused |

- **read_c.** `c` is in neither R₂ nor R₀. With Extend permitted for `c`, `R₀′ = R₀ ⊎ {c ↦ op.accepts(x)}`. Stages 1 and 2 don't name `c`, so `ok(R₀′)` holds, and the fold carries `c` to R₂′. F′ has `c` on `accepts`. Its `yields` is unchanged, so the implicit final select releases `c`, and F′ is still well formed. `extend: {named: [c]}` gives the same result; `extend: {named: [d]}` refuses it as `New`, with `rule: {edit: {extend: …}, permitted: false, blocked: []}`: permitting it would help.
- **read_hint.** `hint` is Maybe in R₂, the read needs Always, and the value is carried unchanged from R₀. Strengthen edits `R₀′(hint) = R₀(hint) ∧ q`, which here only makes it Always; every earlier stage still applies, and `R₂′(hint)` is Always. Strengthen needs no Extend: `strengthen: allow` alone appends it. With `strengthen: deny` it is refused as `WeakInput`, with `rule: {edit: {strengthen: …}, permitted: false, blocked: []}`. The read is written unmarked, as its op needs it: `WeakInput` stands for the missing mark, and once Strengthen makes `hint` Always the text is right as it stands.
- **read_a_unit.** `a` is an `f64` with no limits, and the read needs one in 0..1: an `f64` with no bound doesn't fit a bounded one, so it is `WrongType`. But `a` is carried unchanged from R₀, and `R₀(a) ∧ q` is `f64` in 0..1, so Strengthen narrows the input. Every earlier stage still applies, and `yields`' `a`, an `f64` with no limits, still fits. `read_a_i64` has no meet, so no rule helps it.
- **read_b.** Also Maybe where Always is needed, but stage 1's op wrote it as Maybe. No edit to R₀ can change that, so no rule applies.
- **read_tmp.** `tmp` isn't in R₂, but it is in R₁: stage 1 wrote it and stage 2 dropped it. So it is `Gone`, like `seed`, with origin Stage(1). Extend doesn't apply, since `tmp` isn't new to the flow.
- **read_a_seed.** All or nothing: `a` alone is fine, but `seed` is Gone, so the append is refused and F is unchanged.

Two of the refusal records, in their serde form:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b6-records.yaml}}
```

**An edit that fails.** The same flow, with stage 2 written as a Project instead of a take:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b6-project-stage.yaml}}
```

- ① It removes `tmp` from the row as the take did, so R₂ is unchanged, and every candidate above has the same outcome, except one. A Project keeps only what it names. `hint` and `b` may be absent, so each is marked on both sides: in R₁, and in the row the Project makes ([Marks](../contracts/row-transaction-contract.md#marks)).

Now `read_c` with `extend: allow`: the edit `R₀′ = R₀ ⊎ {c ↦ op.accepts(x)}` still lets every earlier stage apply, but stage 2 doesn't keep `c`, so `c ∉ names(R₂′)`. The edit doesn't reach R₂, and the append is refused. The case is still `new`; the attempt is under `rule`:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b6-edit-failed.yaml}}
```

With `extend: deny`, the record is the same with `permitted: false`: permitting Extend wouldn't help.

**Extend into an open namespace.** A flow whose input carries an open namespace, and a candidate that reads a name in it the namespace doesn't declare:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b6-extend-open.yaml}}
```

Open in the explorer: [Append](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append?example=b6-extend-open).

- ① `cfg` is open: a row may hold names in it beside `gain`, undeclared.
- ② `read_bias` reads `cfg.bias`, which no stage state declares: `New`. With Extend permitted, `R₀′` declares `bias` in `cfg`, as an `f64`, and `cfg` stays open. That edits `F.accepts`; no transaction edits inside `cfg`, so `ParentOpen` doesn't arise. Stage 1 still applies, and the read is guaranteed. A caller is then checked at entry: a row whose `cfg` holds `bias` as a string satisfied R₀, and doesn't satisfy R₀′; and a caller whose contract leaves `cfg` open without `bias` fit R₀, and doesn't fit R₀′.

With Gone widened, this is the only way Extend's edit fails: a name no state has held is named by no stage, so no stage stops applying. Strengthen's edit only narrows a column to what every reader needs, which every stage that applied before still accepts.
