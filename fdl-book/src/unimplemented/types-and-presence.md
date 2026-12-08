# Types and Presence

- **Sig wildcards and an Any type.** Today a tensor's or an Ext's sig fits only an equal one ([RowContract](../contracts/row-contract.md)). Wildcards (`{tensor: {dkind: float, dtype: _, rank: 3}}`) would make a definition's `bound` useful for them too, as it already is for scalars, rows and lists ([Templates](../documents/templates.md)).
- **Shapes**, first as checks.
- **Conditional presence**: an `Occurs` case for a column present when a condition on other values holds.
