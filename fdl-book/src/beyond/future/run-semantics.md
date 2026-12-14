# Run Semantics

**Status: not modeled yet.** Discussed in [#10](https://github.com/zspacelabs/bunsen-fdl-dev/issues/10). A run's semantics bring in what monitors see and how a run exits early, and neither is designed.

Drafts of a run, checked runs, run failure records and ports are in [Drafts](../drafts.md#run-semantics).

The static parts runs depend on are specified: [Value IDs and Liveness](../../semantics/runs.md) (the plan, `ReleaseMode`, `Mᵢ`), satisfaction and `ValidationDepth` ([RowContract](../../contracts/row-contract.md)), and `init` ([Binding](../../semantics/binding.md)).

## Open

- **What a run exposes as it goes**: the moments it can be observed at (started, a call, a stage, released, finished, failed), and a trace as a record.
- **Monitors**: judging a run while it goes; whether a monitor may only stop a run, never change it; advisory outcomes (warn instead of fail).
- **Early exit**: how a run that stops partway reports what it did and what it held.
- **Per-element processing** ([#11](https://github.com/zspacelabs/bunsen-fdl-dev/issues/11)): running a process on each element of a list. Other dataflow systems do it by exploding the list into rows and regrouping after (Spark's `explode` and `collect_list`, `UNNEST`), or by functions over the list (`transform`, Polars' `list.eval`); both are control constructs.
- **Addresses into nested runs**: a problem's path through nested flows.
- **Ports**: delivering rows between runs, and what happens to a row that is never received. The contract part is drafted ([Ports](../drafts.md#ports)).
