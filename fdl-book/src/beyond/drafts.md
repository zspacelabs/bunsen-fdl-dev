# Drafts

Decisions already taken in an area that isn't taken up yet, kept here so they aren't lost. None is part of the spec until its area is taken up as a whole. Where a draft is only a shape considered, it says so. Today only [Run Semantics](future/run-semantics.md) holds drafts.

## Run Semantics

Discussed in [#10](https://github.com/zspacelabs/bunsen-fdl-dev/issues/10); what is still open is in [Future Work](future/run-semantics.md).

### A Run

| Operation | Takes | Gives | Refuses |
|----|----|----|----|
| run | a runtime flow, a row, and a depth or none | its output row | an unbound op; with a depth, a row that doesn't satisfy a contract at that depth |

- **A run takes a depth, or none.** With a depth d it is a checked run. With none it is **unchecked**: no stage, exit or value is validated, structure included, and the run trusts the contracts and the processes. A process that breaks its contract is then caught only by whatever fails later.
- **Entry may restrict.** A run may take its input as `r ↾ F.accepts`, so a row holding more than the flow accepts can be run; an opt-in chosen where the run is set up, not in the flow.
- **The release mode is chosen per run**, never in a contract. Under LastObserver, the select at `last(v)` becomes a move into the op. A debugger runs Strict.

### Checked Runs

```text
checked entry:      r₀ ⊨ F.accepts to d                                   blames the caller
checked call i:     select(rᵢ₋₁) ⊨ Tᵢ.op.accepts to d     before the call   blames the flow
                    P(select(rᵢ₋₁)) ⊨ Tᵢ.op.yields to d   after it          blames P, the process
checked exit:       exit(rₙ) ⊨ F.yields to d

checked stage i:    rᵢ₋₁ ⊨ Rᵢ₋₁ releasing Mᵢ₋₁, to d    and    rᵢ ⊨ Rᵢ releasing Mᵢ, to d     opt-in
```

- **What a checked run checks.** By default: the entry, every call's boundary, and the exit. Each call is checked against its op, `op.accepts` before and `op.yields` after, not against the process's own contract: the op is what the flow relies on, and since checks play no part in fit, `P.yields ≤ op.yields` doesn't make `op.yields`' checks pass. An output that fails is the process's fault, not the flow's.
- **Checking every stage row is opt-in.** It finds a fault in the flow machinery itself, at the cost of re-checking values a boundary already checked.
- **Under a mask**, a transaction's drop of a masked name is a no-op, an update of one only writes, and its checks skip that name.
- **Checked runs take the plan as given**; the plan is verified by its own tests.

### Run Failure Records

Not decided; one shape considered, where each kind names one checked point, and so the party who has to change:

```text
RunFailure = {
  kind: RunFailureKind,
  stage: ℕ?,
  problems: [SatisfactionProblem],
}

RunFailureKind
  = Entry                        the caller
  | CallInput                    the flow
  | CallOutput(ProcessName)      the process
  | StageRow                     the flow machinery (an opt-in check)
  | Exit                         the flow
  | Unbound                      the flow: an op with no process
  | ProcessFailed(ProcessName)   the process raised its own error

SatisfactionProblem = {
  column: Name,
  depth: ValidationDepth,
  expected: ColumnContract,
  found: Text,
  value_id: ValueId?,
}
```

The alternatives were a separate `blame` field beside the kind, and reusing `ValidationReport`, which has no notion of who has to change.

### Ports

An endpoint through which rows enter or leave a run, and the rule for connecting two. The contract part is static; delivery is a run's, and is designed with it. Ports have no document form.

```text
PortContract = {
  name: Name,
  rows: RowContract,
}

sender connects to receiver   ⇔   sender.rows ≤ receiver.rows
```

- `PortContract`: An endpoint: the rows that pass through it.
  - `name`: The port's name.
  - `rows`: The contract every row through it satisfies.
