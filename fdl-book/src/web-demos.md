# Web Demos

The **fdl explorer** ([open it](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/)) is a web app that runs the TypeScript implementation (the `@fdl/*` packages) in the browser. It reads fdl documents as you edit them, and shows what the model makes of them: every problem with its path, and every judgement this book defines, worked out. It holds no data and sends nothing anywhere; each view opens on an example from this book, and every example can be edited.

| View | What it shows |
| --- | --- |
| [Rows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows) | A row contract and a row: the contract checked against the [Schema](documents/schema.md), both read, and `r ⊨ R` at each validation depth, each finding with its path ([RowContract](contracts/row-contract.md)). Beside it, two contracts: fit both ways, with the reasons it fails, the meet of each column both declare, and the join, written back as YAML. |
| [Flows](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/flows) | A flow document, folded from `accepts` stage by stage: the row contract after each stage, what the stage reads, writes, updates and drops, the refusal records of a stage that doesn't apply, the exit against `yields`, and the value id of every leaf ([RowProcessFlowContract](contracts/row-process-flow-contract.md), [Value IDs and Liveness](semantics/runs.md)). |
| [Templates](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/templates) | A flow template: its interface, each public definition settable, the document `template_to_doc` makes with those values, and its signature ([Templates](documents/templates.md)). The resolved document opens in the Flows view. |
| [Append](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append) | A flow built one transaction at a time ([Building a Flow](semantics/building-a-flow.md)): its definitions as cards and its input contract as a key tree, then transaction layers, each appended after those above it, new ones at the bottom. Each layer shows whether it was appended, its refusal records with their origins and the coercion rule tried, the edits its Extend or Strengthen made to the input (shown on the input too, with the layer that made them), and the row after it, each path marked by how it changed from the stage before. The Extend and Strengthen policies are set beside them; the assembled flow downloads as a flow document. |

Each page of [Annotated Examples](examples/index.md) whose example the explorer can show links to it, after the example. A view opens on one example by its file name:

- [Rows: the Introduction's contract and row](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/rows?example=c1-row-contract)
- [Flows: A Flow](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/flows?example=b5-flow)
- [Templates: A Flow, as a template](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/templates?example=b5-template)
- [Append: Assembly, its candidates appended](https://zspacelabs.ai/bunsen-fdl-dev/apps/explorer/#/append?example=b6-appends)

The explorer is built from `apps/explorer` in the [repository](https://github.com/zspacelabs/bunsen-fdl-dev), and published with this book.
