# Rows and Transactions

Discussed in [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12).

- **Edits inside open namespaces.** Reading a declared path in an open namespace is allowed; writing, updating or dropping inside one is refused (`ParentOpen`), since it may already hold the name undeclared. Allowing it needs what a namespace is known not to hold (a lacks set). (A name a flow reads there undeclared, rule Extend declares on the flow's input, and the caller is checked for it at entry: [Building a Flow](../../semantics/building-a-flow.md#rule-extend-a-read-of-a-column-new-to-the-flow-joins-its-input).)
- **Composing selects**: one transaction's select followed by another's, as one.
- **Per-stage append policies.** Whether a coercion rule may edit the flow's input is set per column (`AssemblyRules`, [Building a Flow](../../semantics/building-a-flow.md)); a policy set per stage is not.

A write into an open namespace that releases a hidden value, and creating a namespace by writing into it, are [Deferred](../deferred.md): worked out, and not taken for now. Guard keywords are [Excluded](../excluded.md).
