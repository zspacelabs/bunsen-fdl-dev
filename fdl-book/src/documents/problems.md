# Document Problems

Reading a document, and turning a template into one, can fail in many places at once. Each operation that reads (`parse_template`, `template_to_doc` and template validity, `doc_to_ir`, and `interface`, `unbound` and `template_signature`, which refuse an invalid template) reports every problem it finds ([Reports](../semantics/reports.md)), each as a record; so does [validation](validation.md) of a flow, for what it finds at a path of the flow's document:

```text
DocumentProblem = {
  path: Path,
  code: ProblemCode,
  related: [Path],
  message: Text,
}
```

- `DocumentProblem`: One way a document, a template or a caller's value is not one the operation reads.
  - `path`: The node it is about, as written: keys joined by `.`, list items as `[i]`, `(root)` for the whole text. A caller's value is under `$values.<name>`, an environment entry at `$env[d].<name>` ([Templates](templates.md)).
  - `code`: What case of problem it is, from the list below: stable, `snake_case`, and the same in every implementation.
  - `related`: The other places the problem involves, where it has some, in a stated order: every definition of a name defined twice, say. Empty for most.
  - `message`: Text for a person, rendered from the rest. Each implementation words its own; nothing compares it.

## Categories

Each code has one category, and so does each case of a refusal record ([below](#problem-codes-and-refusal-records)): what happened, in a small set every implementation maps onto its own error types.

| Category | What happened |
|----|----|
| `malformed` | Something in the document is present, but not what its form or its field rules expect: an unknown key, a value of the wrong kind, a tag fdl doesn't read, a name that isn't one. |
| `absent` | A name doesn't resolve: a reference with no definition in scope, a caller's value for no public definition, a public definition given no value, an output column the stages don't give, a column a stage reads or edits that isn't in the row. |
| `constraint` | A stated rule between values broke: a limit above its other end, a name defined twice, a value outside its bound, a rule of assembly. |
| `unsupported` | A valid request fdl doesn't do yet: rank 0, a named axis ([Future Work](../beyond/future/types-and-presence.md)), an integer past [the integer bound](reading-and-writing.md#the-integer-bound-an-implementation-gap). |

The four are categories of the error model bunsen, the library fdl's Rust crates run on, is moving to, with the same meanings; its other categories (a setting that forbids an operation, a host failure, a resource not reachable now) never arise from reading a document. So once a bunsen release brings that model, the Rust crates raise each document problem as a bunsen error of its category, and a caller sorts them as it sorts any other: an `unsupported` problem is not the writer's mistake; the others are.

## The Codes

Where a code is raised, exactly: **`parse_template`** for the document's form, and the YAML it is written in; **`doc_to_ir`** for the form again and a Doc type's field rules ([Type Documents](type-documents.md)); **templates** for template validity and `template_to_doc` ([Templates](templates.md)), and so for `interface`, `unbound` and `template_signature`, which give an invalid template's validity problems; **`validate`** for a flow's rules beyond its document's form ([Validation](validation.md)). A field rule's code is never raised at `parse_template`, nor by `template_to_doc`'s check of the document it gives, which is form alone ([Form and Field Rules](reading-and-writing.md#form-and-field-rules)): an implementation whose reader checks both in one pass leaves the field rules' problems out there. Template validity reads a definition's value as its kind, field rules included, so a field rule's code is raised there too, at a path through the definition's `value`. A form's code is raised by `doc_to_ir` too, which reads a document's form before its field rules; the column names the first stage that raises it. The [schemas](schema.md) follow the same line: the template schema states the form, the contract schema the form and the field rules.

### Reading YAML

| Code | Category | Raised by | Meaning |
|----|----|----|----|
| `yaml_syntax` | malformed | `parse_template` | The text isn't YAML, or an alias names no anchor. At `(root)`. |
| `duplicate_key` | malformed | `parse_template` | A key is written twice in one map. |
| `key_not_text` | malformed | `parse_template` | A key is a list or a map. |
| `unknown_tag` | malformed | `parse_template` | A tag other than YAML 1.2's core ones: `!!binary`, `!!timestamp`, `!mine`, the bare `!` ([YAML 1.2](reading-and-writing.md#yaml-12)). |
| `tag_mismatch` | malformed | `parse_template` | A core tag on a text or a node it doesn't read: `!!int 1.5`, `!!map` on a list. |
| `recursive_alias` | malformed | `parse_template` | An alias inside the node its anchor marks. |
| `alias_limit` | constraint | `parse_template` | Aliases expand past the reader's limit. At `(root)`. |
| `integer_out_of_range` | unsupported | `parse_template`; `doc_to_ir`, for a row's value | An integer past [the integer bound](reading-and-writing.md#the-integer-bound-an-implementation-gap), ±(2⁵³ − 1), an implementation gap: a literal, wherever it stands, or an integer of the form (a limit, a rank, an axis, a length), or an `i64` or `u64` value of a row, written as a float with no fraction. |

### Form and Field Rules

| Code | Category | Raised by | Meaning |
|----|----|----|----|
| `unknown_key` | malformed | `parse_template`, templates | A key the form doesn't have; in a template, also a definition kind that isn't one (`$definitions.flow`), and a key a definition record doesn't have. |
| `misplaced_key` | malformed | `doc_to_ir`, templates | A key the form has, where it can't stand: a `config` with no `process`, `checks` on a row or beside `list`, a key of an open transaction beside `project`, `carry` with no `project`; in a template, a `bound` on a config definition, `public` on a nested one. |
| `wrong_kind` | malformed | `parse_template`, templates | A value of the wrong kind for its field: not a map, a list, text, a boolean, a non-negative integer, a `ValueNode`, as the field takes; in a template, also a reference's name that isn't text, a `$definitions` block or group that isn't a map, an environment entry that isn't one. |
| `not_one_variant` | malformed | `parse_template` | A closed choice written as a map with no key, or with more than one: `{f64: {}, bool: {}}`. |
| `unknown_variant` | malformed | `parse_template`, templates | A variant tag, or a word of a closed list, that names no case: `{tensr: …}`, `occurs: sometimes`, `dkind: uint`, a policy word; an environment entry's kind. |
| `unknown_dtype` | malformed | `parse_template` | A dtype that isn't on [fdl's list](../contracts/terms.md#why-fdl-owns-its-dtypes), a quantized one included. |
| `missing_field` | malformed | `parse_template`, templates | A required field is absent: a column's `type`, a list's `of`, a check's `check`, an `ext`'s `type_name`, a tensor's `dkind`, `dtype`, or `rank` or `shape`, a type with none of `sig`, `row` and `list`; a private definition's `value`; an environment entry's `kind` or `value`. |
| `field_conflict` | malformed | `doc_to_ir` | Fields of which only one may stand, together: two of `sig`, `row` and `list` in one type, or a tensor's `rank` and `shape`. At the node that holds them. |
| `bad_name` | malformed | `parse_template`, templates | A name that isn't spelled as its rule says: a `Name` that isn't an ASCII identifier (a column, a definition, an environment entry, a name in a `named` policy), or a process or check name that isn't `snake_case` segments joined by `::`. |
| `bad_path` | malformed | `parse_template` | A path that isn't `Name`s joined by `.`. |
| `misplaced_mark` | malformed | `doc_to_ir` | A `?` where the path takes none: inside an out path, or on a namespace key. |
| `empty_namespace` | malformed | `doc_to_ir` | A namespace an out path constructs, with no entry. |
| `not_one_line` | malformed | `doc_to_ir` | A label that is empty, or more than one line. |
| `dkind_mismatch` | constraint | `doc_to_ir` | A `dkind` that isn't its dtype's kind. At `dkind`; related: its `dtype`. |
| `min_above_max` | constraint | `doc_to_ir` | A limit above its other end: `min` above `max`, `min_len` above `max_len`. At the node that holds both. |
| `nan_limit` | constraint | `doc_to_ir` | An `f64` limit that is NaN. |
| `shape_mismatch` | constraint | `doc_to_ir` | A tensor value's data doesn't have the shape its description states. |
| `duplicate_path` | constraint | `doc_to_ir` | One path written twice: two keys of a `select`, `take`, `write`, `update` or `project` (or a `select` and a `take`) naming it, or a path dropped twice. At the later; related: the first. |
| `mark_conflict` | constraint | `doc_to_ir` | `take` drops a path also dropped with other marks. At the `take` key; related: where the path is dropped first. |
| `duplicate_name` | constraint | `doc_to_ir` | A name listed twice in a `named` policy. At the later; related: the first. |
| `rank_zero` | unsupported | `parse_template` | A tensor or tensor_data of rank 0, by `rank: 0` or an empty `shape`: burn, the value library, has none. |
| `named_axis` | unsupported | `parse_template` | An axis written as a name; an axis is a size or `_`. |

### Templates

| Code | Category | Raised by | Meaning |
|----|----|----|----|
| `unresolved_reference` | absent | templates | A reference with no definition of its name in scope. At its `$ref`. |
| `reference_kind_mismatch` | malformed | templates | A reference whose nearest definition is of another kind than its slot takes. At its `$ref`. |
| `duplicate_definition` | constraint | templates | A name defined in several groups of one block. At the block; related: every definition of it, in the canonical group order. |
| `depends_on_itself` | constraint | templates | A definition whose value reaches itself. At each definition on the cycle; related: the cycle's other definitions, in its order from there. |
| `bare_definition` | malformed | `parse_template`, templates | A definition written as a bare value, none of its keys a record key. At the definition. |
| `outside_bound` | constraint | templates | A value that doesn't fit its definition's bound: at the definition, or at `$values.<name>` for a caller's value; related: the bound. |
| `unbound` | absent | `template_to_doc` | A public definition with no value, given none. At the definition. |
| `not_in_interface` | absent | `template_to_doc` | A caller's value for a name that is no root definition. At `$values.<name>`. |
| `not_public` | absent | `template_to_doc` | A caller's value for a root definition that isn't public. At `$values.<name>`. |
| `reference_in_caller_value` | malformed | `template_to_doc` | A reference inside a caller's value. At its `$ref`. |
| `definitions_in_caller_value` | malformed | `template_to_doc` | A `$definitions` block inside a caller's value, whatever its kind. At the block's key. |

### Validation

A flow's stage that doesn't apply is reported with refusal records, not codes (below); these are the problems validation finds at a path of the flow's document ([Validation](validation.md#problems)).

| Code | Category | Raised by | Meaning |
|----|----|----|----|
| `open_flow_row` | constraint | `validate` | The flow's input or output allows undeclared columns; a flow's rows are closed. At `accepts.undeclared` or `yields.undeclared`. |
| `output_absent` | absent | `validate`, complete mode | A column `F.yields` requires, which the last stage's row doesn't declare: an `Absent` shortfall. At `yields.columns.<c>`. |
| `output_unfit` | constraint | `validate`, complete mode | A column the last stage's row declares, which, kept to the paths `F.yields` declares, doesn't fit `F.yields`' column: an `Unfit` shortfall. At `yields.columns.<c>`. |

In prefix mode a shortfall is no problem, only an entry of the report's `missing`; the codes name the same two cases as `ShortfallCase`, as problems.

## Every Problem, Once

- **Each at the node it is about.** A problem inside a definition's value is at its path through `value`, a problem with a caller's value under `$values.<name>`, never where a reference brings the value.
- **Checking goes around a failed value.** A reference to a value that failed (a caller's value refused, a definition whose value is refused or that is unbound, a name defined twice, or a reference that doesn't resolve) adds no problem of its own: its slot is poisoned. The rest of the value that holds it is still checked, so one run reports every independent problem, and each once ([Templates](templates.md#checking-around-a-failed-value)).
- **Problems compare by path, code and related paths,** as a set: the [conformance corpus](conformance.md) holds them so, and two problems at one path with different codes are two.

## Problem Codes and Refusal Records

`apply`, `append`, assembly and validation refuse a transaction with refusal records ([Building a Flow](../semantics/building-a-flow.md)), not with document problems: a record is about a column at a stage of a semantic value, and its `case` (`WriteDeclared`, `OpMismatch`, …) is what a code is to a document problem, a stable name a tool reads. The two lists are separate: a document problem means the text can't become a semantic value, a refusal record that a value read can't take its next stage. They never share a name, and both are written in `snake_case` as data (`write_declared`, `op_mismatch`).

Both vocabularies carry categories, the same four: each code has one (the tables above), and so does each refusal case (the table of messages and fixes in [Building a Flow](../semantics/building-a-flow.md#refusal-records)). A column that isn't there to read or edit (`new`, `gone`, `update_undeclared`, `drop_undeclared`) is `absent`; every other case is a rule of assembly broken, a `constraint`, an op row left open (`open_row`) included, as an open flow row is. The category is a function of the case, so a refusal record keeps its shape and doesn't hold it: a tool looks it up by the case, and the corpus, which compares the case, needs nothing more. So every case fdl reports has a category, and a caller sorts a refused append as it sorts a document problem. A shortfall of validation's report is no third vocabulary here: as a problem it is `output_absent` or `output_unfit`, which have theirs. The Rust rendering of a refused append is [AppendError](../rust/errors.md#append-error).

## Why Codes per Rule

- **Weighed:** messages alone, which is what the readers had; a code per place that raises a problem; a code per rule broken, shared by every place that breaks it; and for the categories, a list of fdl's own, or the categories of the Rust crates' error library, and for refusal records, no category, a category in each record, or one per case.
- **Chosen:** a code per rule (`wrong_kind` wherever a value is of the wrong kind), with a path to say where. A tool or a test reads the code without parsing text, and two implementations agree on a problem when they agree on its path and its code, whatever each says in its message. A code per place would fix each implementation's structure into the spec, and grow with every field. The categories are four of bunsen's, so the Rust crates need no table of their own, and the other implementations get a sorting that means the same. A refusal case takes one of the same four, so every case fdl reports has a category; it is looked up by the case, not held in the record, since it follows from the case, and a field would be one more thing every expected file of the corpus holds and agrees on.
- **What it costs:** a code is coarser than a message: `missing_field` doesn't say which field (the path does). A new code is a change to this list, to every implementation and to the corpus's expected files. Some category choices are a judgement: a key written twice in YAML is `malformed` (it isn't YAML), while a name defined twice in a template is a `constraint` (a stated rule of templates); a tag fdl doesn't read is `malformed`, though `!!binary` is valid YAML, since a document is fdl's form of YAML; a caller's value for a private definition is `absent`, as a name that isn't there to be set; a quantized dtype is `unknown_dtype`, `malformed`, since a document has no spelling for one, and only a value library's quantized tensor, met at run time, is `unsupported`; an open flow row is a `constraint`, not `malformed`: `undeclared: allow` is fdl's form, valid in any row contract, and only a rule about a flow's rows forbids it there, which is the line between the two (malformed is not the format; a constraint is the format, with a stated rule broken); an integer past [the integer bound](reading-and-writing.md#the-integer-bound-an-implementation-gap) is `unsupported`, as rank 0 is: a valid value fdl can't carry yet (an implementation gap, with its lifting planned), where `alias_limit` is a `constraint`, a limit the reader sets on purpose; a shortfall is `absent` when the column isn't there and a `constraint` when it is there and doesn't fit; an update or a drop of an undeclared column is `absent`, a name the row doesn't resolve, while a write onto a declared one is a `constraint`; an open op row is a `constraint`, as an open flow row is, and so are `op_mismatch` and `target_conflict`, which Building a Flow also calls not well formed: rules between two parts of a transaction, as a path written twice is.
- **What is planned:** the Rust crates raise document problems as bunsen errors of their category once a bunsen release brings that error model, the many problems of one run as one error that holds them all, each with its path and code, and a refused append's records, once the Rust crates assemble flows, each by its case's category; until then, their own error types carry the same paths and codes.
