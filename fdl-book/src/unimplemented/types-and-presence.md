# Types and Presence

- **Sig wildcards and an Any type** ([#7](https://github.com/zspacelabs/bunsen-fdl-dev/issues/7)). Today a tensor's or an Ext's sig fits only an equal one ([RowContract](../contracts/row-contract.md)). Wildcards (`{tensor: {dkind: float, dtype: _, rank: 3}}`) would make a definition's `bound` useful for them too, as it already is for scalars, rows and lists ([Templates](../documents/templates.md)).
- **Shapes** ([#8](https://github.com/zspacelabs/bunsen-fdl-dev/issues/8)), first as checks: what a contract can say about a tensor's shape, within one column and across columns.
- **Conditional presence and dependent shapes** ([#9](https://github.com/zspacelabs/bunsen-fdl-dev/issues/9)): an `Occurs` case for a column present when a condition on other values holds (`when:`), and shapes that depend on other columns' values or shapes.
