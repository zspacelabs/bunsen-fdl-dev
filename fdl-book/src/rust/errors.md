# Errors

## AppendError {#append-error}

A refused append is reported as one error value. Its fields hold the data, and `Display` renders a layout meant for reading in a crash log: a summary, numbered notes, the refused transaction in full, then the flow in full, with its YAML tagged `# [n]` so each line points back at its note, and each stage showing the row it leaves.

```text
pub struct AppendError {
    pub stage: usize,                         // n + 1, the stage being appended
    pub transaction: RowTransactionContract,  // the refused transaction, in full
    pub flow: RowProcessFlowContractIr,       // the flow under construction, unchanged
    pub rules: AssemblyRules,                 // the coercion rules in force
    pub refusals: Vec<AppendRefusal>,         // one or more, one per column
}
impl Display for AppendError { /* summary, numbered notes, transaction:, flow: */ }
impl std::error::Error for AppendError {}
```

Its records are the refusal records of [Building a Flow](../semantics/building-a-flow.md): a refusal keeps its own case, with a rule's attempt under `rule` as a `RuleAttempt`; a rule that is not permitted is still tried, so the message can say whether permitting it would help. A validation failure on a flow document takes the same shape: the flow is the stages that applied, and the transaction is the first stage that failed.

Rendered, for a flow under construction whose stage 1 projects away `gain`, with Extend permitted:

```text
append refused: stage 2 "scale" can't be added to flow "prepare_image": 1 problem

[1] new: stage 2 reads `gain`, which isn't in the flow's row at stage 1.
    The transaction selects it as op input `g`, which needs:
        g: {type: {sig: f64}}
    The row after stage 1 ("keep_image") has only:
        image: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
    The flow has never had a `gain`: it isn't in the flow's accepts, and no stage writes one.

[2] Rule Extend is permitted, and tried to fix [1]. It didn't work.
    Tried: adding `gain` to the flow's accepts, as op input `g` needs it:
        gain: {type: {sig: f64}}
    Every existing stage still applies with that edit. But stage 1 ("keep_image") is a
    project that keeps only `image`, so `gain` is removed before stage 2 could read it.
    The flow is unchanged.

[3] Fix: keep `gain` through stage 1, with `project: {image: image, gain: gain}`.
    Rule Extend then adds `gain` to the flow's accepts, and the append succeeds.

transaction (stage 2, refused):
  label: scale
  select: {x: image, g: gain}                                  # [1] gain: not in the row
  update: {image: x}
  op:
    accepts:
      columns:
        x: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
        g: {type: {sig: f64}}                      # [1] needed here
    yields:
      columns:
        x: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}

flow (unchanged):
  label: prepare_image
  accepts:                                                     # [2] Extend would add gain here
    columns:
      image: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
      seed:  {type: {sig: u64}}
  yields:
    columns:
      image: {type: {sig: {tensor: {dkind: float, dtype: f32, rank: 3}}}}
  stages:
    - label: keep_image                                        # stage 1
      project: {image: image}                                  # [2] keeps only image; gain removed
      # row after: image
```

With Extend not permitted, \[1\] is unchanged, and \[2\] becomes: "Rule Extend is not permitted. Permitting it wouldn't help here: stage 1's project would remove `gain`."
