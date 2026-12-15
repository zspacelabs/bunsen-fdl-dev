# Conformance

fdl is specified once, in this book, and implemented more than once: in TypeScript today, in Rust next, and in Python and Java once dependent types are resolved and the spec is settled. The **conformance corpus**, `conformance/` at the root of the repository, is how the implementations are held to the same answers: example documents, the operations of this book run on them, and the result of each, stored as files. Every implementation runs the same cases against the same files, so two implementations agree exactly when both pass, and a new one needs only a runner. Its `README.md` is the whole format, written so a runner can be built from it alone.

## What It Pins

- **Operations:** `parse_template` and the YAML readings of [YAML 1.2](reading-and-writing.md#yaml-12); template validity, `template_to_doc` with caller values and environments, `interface`, `unbound` and `template_signature` ([Templates](templates.md)); `doc_to_ir`, its result written back by `ir_to_doc` in canonical form ([Reading and Writing](reading-and-writing.md)); a transaction applied to a row state ([RowTransactionContract](../contracts/row-transaction-contract.md)); and `append`, and the assembly of a flow's stages one by one, with their refusal records ([Building a Flow](../semantics/building-a-flow.md)).
- **The book's examples,** read where the book includes them from: every outcome the [Annotated Examples](../examples/index.md) state, such as b5's template expanding to b5's flow, the cases of Refused Transactions, and Assembly's table under each rule set, is a case with its result in a file.
- **Larger examples of its own,** each saying what it exercises: an image pipeline and a training update written as templates (optional columns, namespaces, public and private definitions with bounds), the FDTD leapfrog tick as a template, a template whose interface and signature need care, a fragment resolved through an environment, a row contract with every kind of value, and documents refused at each stage, with every problem at its path.
- **One case per rule** where a rule has edges: each spelling in YAML 1.2's table, each template validity rule, each environment rule, and checking around a failed value.
- **Every problem's code** ([Document Problems](problems.md)), beside its path, and the related paths of those that name other places.

## How Results Compare

- **Results are files, in no one language's form:** a canonical document, a template, a list of interface entries, or a list of problems, as YAML. A runner's bless mode writes them from its implementation, and a change of outcome shows up as a diff in review.
- **Documents compare by [ValueNode Equality](../contracts/terms.md#valuenode-equality):** numbers by value, maps whatever their key order. Whether a number was written as an integer or a float isn't compared, since not every implementation keeps it past reading.
- **Problems compare by their structure, never their message.** Messages are each implementation's own. A document problem compares by its path, its code and its related paths ([Document Problems](problems.md)); a refusal record by its stage, column and case, its origin, and the coercion rule tried for it.

**Why files.** Each implementation testing itself lets the two drift apart unseen; running one implementation against another needs both in one harness, and a third would need to run against each. Files make the corpus the reference: implementations agree through it, and Python or Java later add a runner and nothing else. The cost is review: an expected file is written by one implementation, so a bug there is pinned until a reader or another runner catches it, and every intended change of outcome is a diff to read against this book.

**Why path and code.** A path alone catches a problem reported at the wrong place, or not at all, but not two different problems at one place, nor one problem called another; a message can't be compared, since each implementation words its own. A code per rule, from the book's list, closes that gap without fixing any wording: two implementations agree on a problem when they agree on where it is, what case it is, and what other places it names.

**Not yet pinned:** `validate` and its report ([Validation](validation.md)), satisfaction and fit, `finalize` and `init`. A `parse_template` that checks form alone is what the book specifies; an implementation may read further at that stage, so the corpus's `parse_template` cases are written to have the same answer either way.
