# Excluded

Variants considered and ruled out: they are not to be done. Each entry says what the variant was, why it was ruled out, what the spec does instead, and where it was discussed. Their YAML is written in each variant's form, and the spec refuses all of it.

## Guard Keywords

**What it was.** Three fields beside `select`, `write`, `update` and `drop`, each an edit made only on rows where a test of its own path passes: write a path only if it is absent; update it, or drop it, only if it is present.

```yaml
- select: {s: seed}
  write_if_absent: {note: n}          # binds note only where the row lacks it
  update_if_present: {meta.host: h}   # rebinds meta.host only where meta holds it
  drop_if_present: [scratch]          # drops scratch only where the row holds it
  op: …
```

They were proposed for [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12)'s guarded edits: a default for an optional column, tidying a column that may not be there. `update_if_present` was also the applicable form of an edit [#23](https://github.com/zspacelabs/bunsen-fdl-dev/pull/23) refuses: an update inside a namespace that may be absent. Building them took more than the three fields: a guarded write or update counts as a read of its path, `write_if_absent` needed a rule for the type of a column that may come from either side, and a fourth guard, on a namespace's presence, was wanted for the rest of #23's refusals.

**Why not.** Needing more keywords was taken as a sign of a problem in the select/write model itself, and the model was reworked instead. A default, or a condition on a value, is the op's job, stated as the presence of its output.

**What the spec does instead.**

- A path states its presence in its own text: a `?` on every link that may be absent, on each side of the arrow. A mark is never a guard: no read or edit is tested, skipped or changed by it ([Marks](../contracts/row-transaction-contract.md#marks)).
- A write or update below a namespace that may be absent is refused, `ParentWeak`: the text writes or updates the namespace whole, or the flow makes it Always first ([Building a Flow](../semantics/building-a-flow.md#cases)).

**Links.** [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12), the issue; [#23](https://github.com/zspacelabs/bunsen-fdl-dev/pull/23), the refusal they were to lift.
