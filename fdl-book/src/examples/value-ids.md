# Value IDs, Liveness and Releasing

Exercises [Value IDs and Liveness](../semantics/runs.md) on [A Flow](flow.md)'s flow. Its values, each named by where it was born:

- `v₁ = {birth: Entry, name: image}`
- `v₂ = {birth: Entry, name: level}`
- `v₃ = {birth: Entry, name: note}`
- `v₄ = {birth: Stage(1), name: image}`: stage 1's update
- `v₅ = {birth: Stage(2), name: mask}`: stage 2's write

| Name    | Σ₀  | Σ₁  | Σ₂  |
|---------|-----|-----|-----|
| `image` | v₁  | v₄  | v₄  |
| `level` | v₂  | v₂  | v₂  |
| `note`  | v₃  | v₃  | v₃  |
| `mask`  |     |     | v₅  |

`read_ids(1) = {v₁}` and `read_ids(2) = {v₄, v₂}`. `out = {v₄, v₅, v₃}`: `level` is held to the end, and the exit releases it.

| Value | last(v)  | end(v) | In out | Released, Strict    | Released, LastObserver |
|-------|----------|--------|--------|---------------------|------------------------|
| v₁    | 1        | 1      | no     | by stage 1's update | by stage 1's update    |
| v₂    | 2        | exit   | no     | at the implicit final select | right after stage 2    |
| v₃    | Entry    |        | yes    | never               | never                  |
| v₄    | 2        |        | yes    | never               | never                  |
| v₅    | Stage(2) |        | yes    | never               | never                  |

- v₃ and v₅ are never read, so `last` is their birth. They are in `out`, so they are never released.
- Under LastObserver, stage 2 is `last(v₂)`, so its select of `level` becomes a move into the op. Under Strict, `level` stays held until the exit, where the implicit final select releases it: no stage needs to drop it.
- `M₂ = {level}` under LastObserver, and every other Mᵢ is ∅. Under Strict every Mᵢ is ∅. `live(R₂) = R₂ − {level}`.

The row held after stage 2 is judged against `R₂ releasing M₂`: under LastObserver, `r₂ ⊨ R₂ releasing {level}, to d`. Two candidates for r₂:

```yaml
{{#include ../../../crates/dev/fdl-book-snippets/snippets/examples/b7-rows.yaml}}
```

- ① What LastObserver leaves after stage 2. `moved ⊨ R₂ releasing {level}, to Checks` holds, although `level` is Always in R₂. `moved ⊨ R₂ to Checks` fails, so under Strict it is not a row the plan allows. `note` is Maybe, so its absence is fine either way.
- ② What Strict leaves. `held ⊨ R₂ to Checks` holds. `held ⊨ R₂ releasing {level}, to Checks` fails, since `level ∈ dom(held)`: under LastObserver, a value the plan says was released but is still held is an error.
