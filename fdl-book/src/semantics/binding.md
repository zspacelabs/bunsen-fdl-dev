# Binding

`init` binds a semantic value and makes its runtime form, initialized. It is the only operation that does. (Named for burn's `init`: its result is an initialized runtime object.)

## Binding Interfaces

A binding interface is what names resolve against: the check library for `CheckRef`s, the process library for `op.process`. Each offers two operations:

| Operation | Takes | Gives | Used by |
|----|----|----|----|
| validate a process binding | a process name and its config | the process's `RowProcessContract`, or the problems: an unknown name, a config it refuses | validation, then `P ≤ op` |
| validate a check binding | a check name, its config, and the value type it checks | accepted, or the problems: an unknown name, a config it refuses, a value type it can't check | validation |
| construct | a binding that validated | its runtime object | `init` only |

- **Names and namespaces.** Process and check names are bound names: snake_case segments joined by `::` ([Terms, Types and Judgements](../contracts/terms.md)). A library may mount another under a prefix, so `vision::denoise` resolves `denoise` in the library mounted at `vision`.

A **binding environment** is the set of binding interfaces a validation or a `init` resolves against. Validating a binding constructs nothing, so a validator can answer "would this process fit here?" without any runtime object. A process library gives a process's contract; it doesn't judge the fit. The validator does, with `P ≤ op` ([RowProcessContract](../contracts/row-process-contract.md)), so every library is judged by the one rule. A check has no contract of its own to compare, so the check library judges the value type itself: the asymmetry is deliberate.

## A Process That Is a Flow

A process library may implement a process as a flow. From the outer flow, that is opaque: the op is just another bound op.

- **The outer flow sees only the process's contract.** Validating the binding gives a `RowProcessContract`, judged by `P ≤ op` like any other; nothing about the flow inside reaches the outer validation, its reports or its value ids.
- **The inner flow's bindings resolve in its own binding environment**, the one the library built it with, not the outer flow's.
- **Its config is the library's business**: how a config shapes the flow (setting a template's definitions, say) is up to the entry that implements it.

## `init`

- **First it validates**, internally, with its validator and its binding interfaces ([Validation](../documents/validation.md)), and refuses with validation's problems. A flow must pass in complete mode.
- **Then it constructs** each binding through its interface. Validation having passed, construction can fail only for its own reasons (a resource it can't get, say), never on a name, a config or a fit that validation judged.
- **An op with no `process` stays unbound.** It initializes, and refuses only to run.
- **The runtime form may be little more than a wrapper** around the semantic value and its constructed bindings. Nothing here requires more.
- **The runtime form gives back the semantic value it was made from**, unchanged:

```text
ir_of(init(x, env))   = x        for every x that init accepts
```

So a tool can always save or edit the definition of what is running. Whatever `init` compiles, it keeps the value it compiled.
