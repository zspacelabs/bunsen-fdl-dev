# A Flow

Exercises [RowProcessFlowContract](../contracts/row-process-flow-contract.md): closed roots, the fold, stage contracts, a bound op, an unbound op, a parameter, the implicit final select, and `F wf`.

From outside, the flow is its signature ([RowProcessSignature](../contracts/row-process-signature.md)): a row process taking a row of `accepts` and giving a row of `yields`, with one setting, `smoothing`, that its user may give:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b5-signature-template.yaml}}
```

- **`accepts`** and **`yields`** are the function's contract: it fills an op when `{accepts, yields} ≤ op`. `level` is taken but not given back.
- **`smoothing`** is `public`: the flow's interface. `image` and `note` are private, kept because the rows use them.
- It is `template_signature` of the template below: the template without its stages, keeping the root definitions its interface or its rows still need ([Signatures](../documents/templates.md#signatures)). The stage's own `mask` goes with the stages.

The implementation, as written, is a template ([Templates](../documents/templates.md)):

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b5-template.yaml}}
```

- ⓐ The flow's definitions, in scope everywhere in it. Each group is a kind; the names share one namespace. Each is a record: a `value`, and optionally a `description`, a `bound` or `public`. Root definitions marked `public` are the template's interface, which its user may set; the rest are private.
- ⓑ A whole column, presence included: `note` is Maybe wherever it is used. It isn't marked `public`, so it is private: the template's user can't set it.
- ⓒ A `public` definition, with a description and a value: the template's user may set the blur settings; otherwise its value is used. `image` is private: its description says what it is, but the user can't change it.
- ⓓ A reference stands where its kind goes: a `sig` reference at `sig:`, a `column` reference as a column.
- ⓔ A `config` reference.
- ⓕ A definition local to this stage, and so private. `mask` is in scope only here, so the flow's `yields` writes its sig in place.

Open in the explorer: [Templates](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/templates?example=b5-template), [Append](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append?example=b5-template).

`template_to_doc` with no values set gives the document below: every reference replaced by what it names, `smoothing` by its default, and the definitions gone.

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b5-flow.yaml}}
```

- ① A flow's `label` and `description`, read by no rule. The writer emits `label, description, accepts, yields, stages`.
- ② `R₀ = F.accepts`. `F wf` needs it closed; it is, by default.
- ③ `F.yields`, also closed. `level` is not in it: it is a parameter. The implicit final select releases it at the exit, so no stage drops it: a last stage that only drops what `yields` leaves out does nothing the exit doesn't.
- ④ Stage 1 is bound: `gaussian_blur`, with its config. It updates `image`, so `image` holds a new value from here on ([Value IDs, Liveness and Releasing](value-ids.md)).
- ⑤ Stage 2 is unbound: its op has no `process`. The flow checks, folds and is well formed; a run refuses until the op is bound.

Open in the explorer: [Flows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/flows?example=b5-flow), [Append](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append?example=b5-flow).

The fold, `Rᵢ = Tᵢ(Rᵢ₋₁)`:

| i | Tᵢ | names(Rᵢ) |
|----|----|----|
| 0 |  | `image, level, note` (Maybe) |
| 1 | smooth | `image, level, note`: the same contract; `image` is a new value |
| 2 | threshold | `image, level, note, mask` |

- Every stage applies at the state before it. R₂ still has `level`; the exit releases it, and `exit(R₂) = R₂ − {level} ≤ F.yields`, so `F wf`.
- Stage 2's contract is `{accepts: R₁, yields: R₂}`. No one writes it; it is the fold.
- Without stage 2 it is not well formed: `mask` is required by `F.yields`, and R₁ has none.
- The flow presents `{accepts: F.accepts, yields: F.yields}`, and can fill any op that this contract fits.
