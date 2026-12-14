# Rows and Transactions

Discussed in [#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12).

- **Edits inside open namespaces.** Reading a declared path in an open namespace is allowed; writing, updating or dropping inside one is refused (`ParentOpen`), since it may already hold the name undeclared. Allowing it needs what a namespace is known not to hold (a lacks set). (A name a flow reads there undeclared, rule Extend declares on the flow's input, and the caller is checked for it at entry: [Building a Flow](../semantics/building-a-flow.md#rule-extend-a-read-of-a-column-new-to-the-flow-joins-its-input).)
- **Guarded edits** ([#12](https://github.com/zspacelabs/bunsen-fdl-dev/issues/12); the refusal is from [#23](https://github.com/zspacelabs/bunsen-fdl-dev/pull/23)). Guard keywords (write a path only if absent, update or drop it only if present) are settled out: a default or a condition on a value is the op's job, stated as the presence of its output. What remains is the case they were for: a write or update below a namespace that may be absent is refused (`ParentWeak`), so the text writes or updates the namespace whole, or the flow makes it Always first.
- **Composing selects**: one transaction's select followed by another's, as one.
- **Per-stage append policies.** Whether a coercion rule may edit the flow's input is set per column (`AssemblyRules`, [Building a Flow](../semantics/building-a-flow.md)); a policy set per stage is not.
