# Value IDs and Liveness

## Value IDs

```text
ValueId = {
  birth: Origin,
  name: Name,
}
```

- `ValueId`: One value, named by where it was born.
  - `birth`: Where the value was born.
  - `name`: The name it was born under.

### `Σᵢ` (Value IDs: The Value Each Name Holds After Stage i)

```text
Σᵢ : {Path → ValueId}                                  one entry per leaf

Σ₀           = { p ↦ {birth: Entry, name: p} | p ∈ leaves(R₀) }
Σᵢ           = (Σᵢ₋₁ − leaves under drops(Tᵢ) and updates(Tᵢ))
               ⊎ { o.q ↦ {birth: Stage(i), name: o.q} | o ∈ writes(Tᵢ) ∪ updates(Tᵢ),  o.q a leaf of Rᵢ under o }
                                                        for Tᵢ Open, with an op
Σᵢ           = (Σᵢ₋₁ − leaves under drops(Tᵢ) and updates(Tᵢ))
               ⊎ { o.q ↦ Σᵢ₋₁(select(p).q′) | write(o) = h  or  update(o) = h,   h.q = p.q′,  p ∈ dom(select) }
                                                        for Tᵢ Open, with no op: the identity keeps ids
Σᵢ           = { o.q ↦ Σᵢ₋₁(K(o).q) | o ∈ dom(K) }      for Tᵢ = Project(K), each leaf moved with its id
Σᵢ           = { o.q ↦ Σᵢ₋₁(K(o).q) | o ∈ dom(K) }  ⊎  (Σᵢ₋₁ restricted to the carried paths)
                                                        for Tᵢ = Project(K) with carry

read_ids(i)  = { Σᵢ₋₁(q) | q a leaf under a path in reads(Tᵢ) }
end(v)       = the stage whose drop or update removes v, or the implicit final select if v ∉ out
out          = { Σₙ(q) | q ∈ leaves(exit(Rₙ)) }
```

Here `o.q` ranges over the leaf paths under o, q empty when o is itself a leaf. For the identity, `h.q` is a leaf of the row select builds, and `p` the op path it lies at or under: an op output `h` inside a namespace selected whole, or a namespace select constructed, holds the values select read there. A value id is per leaf: a namespace has none, and everything said of values here is said of leaves.

`out` is what the exit hands out ([`exit(R)`](../contracts/row-process-flow-contract.md#exitr-implicit-final-select-r-kept-to-the-paths-fyields-declares)), not only the leaves `F.yields` names. A namespace `F.yields` declares open is kept whole by the exit, so every value it holds at the end of the fold is in `out`, and no release mode releases it early, even one no stage reads. Taking `out` from `F.yields`' own leaves would miss these: the exit would still hand them out under Strict, while LastObserver released them after their last read, so the output row would depend on the release mode ([An Open Output Namespace](../examples/value-ids.md#an-open-output-namespace)).

The same fold gives the stage contracts, the origins used by assembly, and liveness.

## Liveness

```text
last(v)     = max { i | v ∈ read_ids(i) },  or v.birth if no stage reads v
release(v)  = right after stage last(v),  for every v ∉ out still held then
live(Rᵢ)    = Rᵢ − { c | Σᵢ(c) released by stage i }

ReleaseMode
  = Strict
  | LastObserver

held(Rᵢ)    = Rᵢ          under Strict
            = live(Rᵢ)    under LastObserver

Mᵢ          = { q ∈ leaves(Rᵢ) | Σᵢ(q) released by stage i }     Mᵢ = ∅ under Strict
```

- `ReleaseMode`: When a run releases values; chosen per run.
  - `Strict`: Release each value at its drop or update.
  - `LastObserver`: Release each value after its last read.

- The plan is derived on every append or check, never authored.
- `Mᵢ` is what the row after stage i no longer holds: a row held under the plan satisfies `Rᵢ releasing Mᵢ` ([RowContract](../contracts/row-contract.md)).
- The plan is per flow. An op row is built by select, so a nested process sees no mask; a nested flow has its own plan.
- Under Strict, a value not in `out` that no stage removed is released at the implicit final select.
- What a run does with the plan, and what it checks, is [Unimplemented](../unimplemented/run-semantics.md).
