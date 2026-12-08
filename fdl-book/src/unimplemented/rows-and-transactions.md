# Rows and Transactions

Discussed in [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12).

- **Edits inside open namespaces.** Reading a declared path in an open namespace is allowed; writing, updating or dropping inside one is refused, since it may already hold the name undeclared. Allowing it needs what a namespace is known not to hold (a lacks set).
- **Guarded edits**: write a path only if absent, drop it only if present.
- **Composing selects**: one transaction's select followed by another's, as one.
- **Per-stage append policies.** Whether a coercion rule may edit the flow's input is set per column (`AssemblyRules`, [Building a Flow](../semantics/building-a-flow.md)); a policy set per stage is not.
