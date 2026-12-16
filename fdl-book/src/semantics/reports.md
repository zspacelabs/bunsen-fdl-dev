# Reports

What every operation's report must carry, whatever renders it:

- **Every problem, not the first.** An operation goes on after a problem where it can.
- **A path to each problem:** the document key path for `parse_template`, `template_to_doc` and `doc_to_ir`; the stage and column for `append` and a stage validation refuses; the key path into the flow's document for validation's other problems (an open input or output, and a shortfall at `yields.columns.<c>`).
- **A record, not only a message.** Each problem is data a tool can read: a document problem's path, code and related paths ([Document Problems](../documents/problems.md)), a refusal record of [Building a Flow](building-a-flow.md); the message is rendered from it.

- **A refusal keeps its own case.** A coercion rule's attempt to fix it is recorded with it, not as a case of its own ([Building a Flow](building-a-flow.md)).
- **Rules are tried even when not permitted**, so a report says whether permitting one would help.
- **A refused append reports the transaction and the flow in full**, with each problem pointed at in both. The Rust rendering is [AppendError](../rust/errors.md#append-error).
