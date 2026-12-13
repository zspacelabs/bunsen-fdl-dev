# Rows and Transactions

Discussed in [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12).

- **Stating absence in open namespaces.** Edits inside an open namespace are allowed, and a write releases any value the namespace held undeclared under that name ([Edits in Open Namespaces](../contracts/row-transaction-contract.md#edits-in-open-namespaces)). A contract can't say what an open namespace does *not* hold (a lacks set), so a flow can't refuse a caller's hidden value at entry, nor remember a drop across stages.
- **Guarded edits**: write a path only if absent, drop it only if present.
- **Composing selects**: one transaction's select followed by another's, as one.
- **Per-stage append policies.** Whether a coercion rule may edit the flow's input is set per column (`AssemblyRules`, [Building a Flow](../semantics/building-a-flow.md)); a policy set per stage is not.
