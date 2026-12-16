//! The YAML the fdl book includes.
//!
//! The book (`fdl-book/`) shows its annotated examples and its JSON Schemas
//! only by `{{#include}}`-ing them from this crate, so an example cannot drift
//! from the schemas:
//!
//! - `snippets/examples/<id>.yaml`: one annotated example each, included by a
//!   chapter of `fdl-book/src/examples/` as `{{#include
//!   ../../../crates/dev/fdl-book-snippets/snippets/examples/<id>.yaml}}`.
//! - `snippets/schema/`: fdl's two JSON Schemas (2020-12, written in YAML),
//!   included by the book's Documents › Schema chapter
//!   (`fdl-book/src/documents/schema.md`): `fdl-template.schema.yaml`, the form
//!   of a template, what `parse_template` accepts; `fdl-contract.schema.yaml`,
//!   resolved documents, what `doc_to_ir` accepts, whose Doc types `$ref` the
//!   template schema's and narrow them; and `unstated-rules.yaml`, the rules of
//!   the two stages the schemas can't state, by problem code or, for a rule no
//!   code names alone, by name with the corpus cases that show it.
//! - `snippets/flows/<name>.yaml`: whole example flows, each a well-formed
//!   `RowProcessFlowContractDoc`. The TypeScript implementation's tests
//!   (`packages/`) fold each one, and read these same files.
//!
//! The tests below check that both schemas are valid 2020-12 schemas, that
//! every example validates against the definition the tests' table names for
//! it, that every flow validates against the contract schema's root, that
//! documents a stage must refuse are refused by its schema, and, over every
//! input of the conformance corpus (`conformance/`) and every example, that
//! each schema agrees with its stage both ways: the template schema accepts
//! a document exactly when `parse_template` (`bunsen-fdl-templates`) does,
//! and the contract schema exactly when `doc_to_ir` does (the corpus's
//! expected files, until a Rust `doc_to_ir` exists), but for the cases
//! `unstated-rules.yaml` explains, which are counted and printed.
//!
//! YAML is read with `serde-saphyr` into `serde_json::Value`, or, for the
//! both-ways tests, with the template reader's own pass 1, whose tree is
//! handed to the schema; either way non-finite floats are kept as their YAML
//! spellings (`.inf`, `.nan`): JSON values hold no non-finite numbers.
//! Booleans are YAML 1.2's: only `true` and `false` (`y` is a name, not a
//! boolean).
//!
//! Rename or remove an example only together with the chapters that include it.

#[cfg(test)]
mod tests {
    use std::{
        cell::RefCell,
        collections::{
            BTreeMap,
            BTreeSet,
            HashMap,
        },
        fs,
        path::PathBuf,
        rc::Rc,
    };

    use bunsen_fdl_templates::{
        ColumnContractTemplateDoc,
        DocNode,
        DocNodeValue,
        DocPath,
        DocProblem,
        DocProblemCode,
        DocReader,
        ReadDoc,
        RowContractTemplateDoc,
        RowProcessFlowContractTemplateDoc,
        RowProcessSignatureTemplateDoc,
        RowTransactionContractTemplateDoc,
        SigDoc,
        read_template,
        read_yaml_tree,
    };
    use fdl_conformance::{
        Case,
        case_files,
        earlier_result,
        expected_file,
        read_expected,
        read_input,
        repository_root,
    };
    use serde_json::{
        Map,
        Value,
        json,
    };

    // ── the schemas ──────────────────────────────────────────────────────

    /// One of fdl's two schemas.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
    enum Schema {
        Template,
        Contract,
    }
    use Schema::*;

    impl Schema {
        const ALL: [Schema; 2] = [Template, Contract];

        fn file(self) -> &'static str {
            match self {
                Template => "fdl-template.schema.yaml",
                Contract => "fdl-contract.schema.yaml",
            }
        }

        fn id(self) -> String {
            format!("urn:fdl:schema:{}", self.file())
        }

        fn name(self) -> &'static str {
            match self {
                Template => "template",
                Contract => "contract",
            }
        }

        fn json(self) -> Value {
            read_yaml(&snippets().join("schema").join(self.file()))
        }
    }

    /// A `$defs` entry of one schema.
    type Def = (Schema, &'static str);

    const FLOW: Def = (Template, "RowProcessFlowContractTemplateDoc");
    const TX: Def = (Template, "RowTransactionContractTemplateDoc");
    const ROW: Def = (Template, "RowContractTemplateDoc");
    const SIGNATURE: Def = (Template, "RowProcessSignatureTemplateDoc");
    const COLUMN: Def = (Template, "ColumnContractTemplateDoc");
    const SIG: Def = (Template, "SigTemplateDoc");
    const FLOW_DOC: Def = (Contract, "RowProcessFlowContractDoc");
    const TX_DOC: Def = (Contract, "RowTransactionContractDoc");
    const ROW_DOC: Def = (Contract, "RowContractDoc");
    const SIG_DOC: Def = (Contract, "SigDoc");

    /// Both schemas, in one registry, so the contract schema's `$ref`s into
    /// the template schema resolve; validators compiled once each.
    struct Schemas {
        registry: jsonschema::Registry<'static>,
        validators: RefCell<HashMap<Def, Rc<jsonschema::Validator>>>,
    }

    impl Schemas {
        fn new() -> Self {
            let mut builder = jsonschema::Registry::new();
            for s in Schema::ALL {
                builder = builder
                    .add(s.id(), jsonschema::Resource::from_contents(s.json()))
                    .unwrap();
            }
            Schemas {
                registry: builder.prepare().unwrap(),
                validators: RefCell::default(),
            }
        }

        /// A validator for one `$defs` entry.
        fn validator(
            &self,
            def: Def,
        ) -> Rc<jsonschema::Validator> {
            self.validators
                .borrow_mut()
                .entry(def)
                .or_insert_with(|| {
                    let schema = json!({
                        "$schema": "https://json-schema.org/draft/2020-12/schema",
                        "$ref": format!("{}#/$defs/{}", def.0.id(), def.1),
                    });
                    Rc::new(
                        jsonschema::draft202012::options()
                            .with_registry(&self.registry)
                            .build(&schema)
                            .unwrap_or_else(|e| panic!("{def:?}: {e}")),
                    )
                })
                .clone()
        }

        fn is_valid(
            &self,
            def: Def,
            value: &Value,
        ) -> bool {
            self.validator(def).is_valid(value)
        }
    }

    // ── reading ──────────────────────────────────────────────────────────

    fn snippets() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("snippets")
    }

    fn read_yaml(path: &PathBuf) -> Value {
        let text = fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        yaml(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    fn yaml(text: &str) -> Result<Value, serde_saphyr::Error> {
        let mut options = serde_saphyr::Options::default();
        options.non_finite_float_policy = serde_saphyr::NonFiniteFloatPolicy::AsString;
        // YAML 1.2's core schema: only true and false are booleans (`y` is a
        // name).
        options.strict_booleans = true;
        serde_saphyr::from_str_with_options(text, options)
    }

    /// A located tree as the schemas see it: non-finite floats as their YAML
    /// spellings.
    fn to_json(node: &DocNode) -> Value {
        match &node.value {
            DocNodeValue::Null => Value::Null,
            DocNodeValue::Bool(b) => Value::Bool(*b),
            DocNodeValue::Integer(i) => json!(i),
            DocNodeValue::Float(x) if x.is_nan() => json!(".nan"),
            DocNodeValue::Float(x) if x.is_infinite() => {
                json!(if *x > 0.0 { ".inf" } else { "-.inf" })
            }
            DocNodeValue::Float(x) => json!(x),
            DocNodeValue::Text(t) => json!(t),
            DocNodeValue::List(items) => Value::Array(items.iter().map(to_json).collect()),
            DocNodeValue::Map(entries) => Value::Object(
                entries
                    .iter()
                    .map(|(k, v)| (k.name.clone(), to_json(v)))
                    .collect::<Map<_, _>>(),
            ),
        }
    }

    // ── the examples ─────────────────────────────────────────────────────

    /// What each example is. `Doc(d)`: the whole block is a `$defs` entry;
    /// `Map(d)` / `List(d)`: a map or list of them; `Keys`: the block's keys,
    /// each with its own; `Values`: the examples' value form (rows with
    /// values), which is not an fdl document and is not checked. A template
    /// names a template schema entry, a resolved document a contract schema
    /// entry (which holds the template form too).
    enum Shape {
        Doc(Def),
        Map(Def),
        List(Def),
        Keys(&'static [(&'static str, Shape)]),
        Values,
    }
    use Shape::*;

    const EXAMPLES: &[(&str, Shape)] = &[
        ("c1-row-contract", Doc(ROW_DOC)),
        (
            "c2-row-process-contract",
            Doc((Contract, "RowProcessContractDoc")),
        ),
        ("c3-row-transaction-contract", Doc(TX_DOC)),
        ("c4-row-process-flow-contract", Doc(FLOW_DOC)),
        ("b1-contract", Doc(ROW_DOC)),
        ("b1-row", Values),
        ("b2-contracts", Map(ROW_DOC)),
        ("b3-row-contract", Doc(ROW_DOC)),
        ("b3-transaction", Doc(TX_DOC)),
        ("b3-result", Doc(ROW_DOC)),
        ("b3-project", Doc(TX_DOC)),
        ("b4-transactions", Map(TX_DOC)),
        ("b5-template", Doc(FLOW)),
        ("intro-flow-template", Doc(FLOW)),
        ("intro-row", Values),
        ("b5-signature-template", Doc(SIGNATURE)),
        ("sig-flow-template", Doc(FLOW)),
        ("sig-signature-template", Doc(SIGNATURE)),
        ("b5-flow", Doc(FLOW_DOC)),
        ("b6-flow", Doc(FLOW_DOC)),
        ("b6-appends", Map(TX_DOC)),
        ("b6-project-stage", Doc(TX_DOC)),
        ("b6-records", List((Contract, "AppendRefusal"))),
        ("b6-edit-failed", List((Contract, "AppendRefusal"))),
        (
            "b6-extend-open",
            Keys(&[("flow", Doc(FLOW_DOC)), ("read_bias", Doc(TX_DOC))]),
        ),
        ("b7-rows", Values),
        ("b7-open-out", Doc(FLOW_DOC)),
        (
            "b8-scalars",
            Keys(&[
                ("contract", Doc(ROW_DOC)),
                ("row", Values),
                ("sigs", Map(SIG_DOC)),
            ]),
        ),
        (
            "b9-meet",
            Keys(&[
                ("needs", Map((Contract, "ColumnContractDoc"))),
                ("contract", Doc(ROW_DOC)),
                ("row", Values),
            ]),
        ),
        ("b10-renames", Doc(FLOW_DOC)),
        (
            "b11-lists",
            Keys(&[
                ("contract", Doc(ROW_DOC)),
                ("wider", Doc(ROW_DOC)),
                ("row", Values),
            ]),
        ),
        ("b12-template", Doc(FLOW)),
        ("b12-flow", Doc(FLOW_DOC)),
        ("b12-refused", Map(TX_DOC)),
        ("b12-op-paths", Map(TX_DOC)),
        (
            "b13-shapes",
            Keys(&[
                ("contract", Doc(ROW_DOC)),
                ("row", Values),
                ("sigs", Map(SIG_DOC)),
                ("flow", Doc(FLOW_DOC)),
            ]),
        ),
    ];

    /// Each document of an example, with the entry the table names for it.
    fn documents<'v>(
        value: &'v Value,
        shape: &Shape,
        at: &str,
        out: &mut Vec<(String, Def, &'v Value)>,
        problems: &mut Vec<String>,
    ) {
        match shape {
            Values => {}
            Doc(d) => out.push((at.to_string(), *d, value)),
            Map(d) => match value.as_object() {
                Some(m) => {
                    for (k, v) in m {
                        out.push((format!("{at}.{k}"), *d, v));
                    }
                }
                None => problems.push(format!("{at}: expected a map")),
            },
            List(d) => match value.as_array() {
                Some(xs) => {
                    for (i, v) in xs.iter().enumerate() {
                        out.push((format!("{at}[{i}]"), *d, v));
                    }
                }
                None => problems.push(format!("{at}: expected a list")),
            },
            Keys(keys) => {
                let got: BTreeSet<&str> = value
                    .as_object()
                    .map(|m| m.keys().map(String::as_str).collect())
                    .unwrap_or_default();
                let want: BTreeSet<&str> = keys.iter().map(|(k, _)| *k).collect();
                if got != want {
                    problems.push(format!("{at}: keys {got:?}, but the table says {want:?}"));
                    return;
                }
                for (k, s) in *keys {
                    documents(&value[*k], s, &format!("{at}.{k}"), out, problems);
                }
            }
        }
    }

    /// Every example file's documents, and the table's problems.
    fn example_documents() -> (Vec<(String, Def, Value)>, Vec<String>) {
        let dir = snippets().join("examples");
        let files: BTreeSet<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".yaml"))
            .map(|n| n.trim_end_matches(".yaml").to_string())
            .collect();
        let table: BTreeSet<String> = EXAMPLES.iter().map(|(id, _)| id.to_string()).collect();
        let mut problems = Vec::new();
        for id in files.difference(&table) {
            problems.push(format!("examples/{id}.yaml is not in the table"));
        }
        for id in table.difference(&files) {
            problems.push(format!("the table names {id}, which has no file"));
        }
        let mut out = vec![];
        for (id, shape) in EXAMPLES {
            if files.contains(*id) {
                let value = read_yaml(&dir.join(format!("{id}.yaml")));
                let mut docs = vec![];
                documents(&value, shape, id, &mut docs, &mut problems);
                out.extend(docs.into_iter().map(|(at, d, v)| (at, d, v.clone())));
            }
        }
        (out, problems)
    }

    fn flow_files() -> Vec<PathBuf> {
        let dir = snippets().join("flows");
        let mut files: Vec<PathBuf> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|x| x == "yaml"))
            .collect();
        files.sort();
        assert!(!files.is_empty(), "no flows in {}", dir.display());
        files
    }

    // ── the README ───────────────────────────────────────────────────────

    /// The YAML blocks `readme` marks `<!-- snippet: <path> -->`, each
    /// compared with the file at `root`/`path`: the number that match, or the
    /// first that doesn't.
    fn check_readme_snippets(
        readme: &str,
        root: &std::path::Path,
    ) -> Result<usize, String> {
        let marker = "<!-- snippet: ";
        let mut checked = 0;
        let mut rest = readme;
        while let Some(i) = rest.find(marker) {
            rest = &rest[i + marker.len()..];
            let end = rest.find(" -->").ok_or("an unterminated snippet marker")?;
            let path = &rest[..end];
            let block = rest
                .split_once("```yaml\n")
                .and_then(|(_, after)| after.split_once("\n```"))
                .map(|(yaml, _)| yaml)
                .ok_or(format!("no yaml block after the marker for {path}"))?;
            let file = fs::read_to_string(root.join(path)).map_err(|e| format!("{path}: {e}"))?;
            if block != file.trim_end_matches('\n') {
                return Err(format!("README's copy of {path} differs from the file"));
            }
            checked += 1;
        }
        Ok(checked)
    }

    /// The repository README copies the book's introduction; its YAML must be
    /// the book's files, exactly.
    #[test]
    fn readme_snippets_match_their_files() {
        let readme = fs::read_to_string(repository_root().join("README.md")).unwrap();
        let checked = check_readme_snippets(&readme, &repository_root()).unwrap();
        assert!(checked >= 4, "only {checked} README snippets found");
    }

    #[test]
    fn a_drifted_readme_snippet_is_refused() {
        let path = "crates/dev/fdl-book-snippets/snippets/examples/intro-row.yaml";
        let file = fs::read_to_string(repository_root().join(path)).unwrap();
        let good = format!("<!-- snippet: {path} -->\n```yaml\n{file}```\n");
        assert_eq!(check_readme_snippets(&good, &repository_root()), Ok(1));
        let drifted = good.replace("run_0042", "run_0043");
        assert!(
            check_readme_snippets(&drifted, &repository_root())
                .unwrap_err()
                .contains("differs")
        );
        let missing = "<!-- snippet: no/such.yaml -->\n```yaml\nx: 1\n```\n";
        assert!(check_readme_snippets(missing, &repository_root()).is_err());
    }

    // ── the schemas, the examples and the flows ──────────────────────────

    #[test]
    fn both_schemas_are_valid_json_schema_2020_12() {
        for s in Schema::ALL {
            let json = s.json();
            assert_eq!(json["$id"], json!(s.id()));
            if let Err(e) = jsonschema::draft202012::meta::validate(&json) {
                panic!("the {} schema is not a valid 2020-12 schema: {e}", s.name());
            }
        }
        // And each compiles, the contract schema's references into the
        // template schema resolved.
        let schemas = Schemas::new();
        schemas.validator(FLOW);
        schemas.validator(FLOW_DOC);
    }

    #[test]
    fn every_example_is_in_the_table_and_validates() {
        let schemas = Schemas::new();
        let (docs, mut problems) = example_documents();
        for (at, def, value) in &docs {
            for e in schemas.validator(*def).iter_errors(value) {
                problems.push(format!("{at}{}: {e}", e.instance_path()));
            }
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
        assert!(docs.len() >= 50, "only {} documents checked", docs.len());
    }

    #[test]
    fn every_flow_validates_against_the_contract_root() {
        let schemas = Schemas::new();
        let mut problems = Vec::new();
        for file in flow_files() {
            let name = file.file_name().unwrap().to_string_lossy().into_owned();
            for e in schemas.validator(FLOW_DOC).iter_errors(&read_yaml(&file)) {
                problems.push(format!("{name}{}: {e}", e.instance_path()));
            }
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    /// An f64 limit written as an infinity is an `ExtendedNumber`; NaN,
    /// which lies within no order, is not a limit, by a field rule: the
    /// template schema takes it, the contract schema refuses it. NaN is
    /// still a `FloatNumber`, in free-form data.
    #[test]
    fn non_finite_floats_are_numbers() {
        let schemas = Schemas::new();
        for doc in ["{f64: {min: -.inf, max: .inf}}", "{f64: {max: 4}}"] {
            let value = yaml(doc).unwrap();
            assert!(schemas.is_valid(SIG, &value), "refused: {doc}");
            assert!(schemas.is_valid(SIG_DOC, &value), "refused: {doc}");
        }
        for doc in ["{f64: {min: .nan}}", "{f64: {min: 0, max: .nan}}"] {
            let value = yaml(doc).unwrap();
            assert!(schemas.is_valid(SIG, &value), "refused: {doc}");
            assert!(!schemas.is_valid(SIG_DOC, &value), "accepted: {doc}");
        }
        for doc in [".nan", "[.inf, -.inf, .nan]"] {
            let value = yaml(doc).unwrap();
            assert!(
                schemas.is_valid((Template, "ValueNode"), &value),
                "refused: {doc}"
            );
        }
    }

    /// `take`, the shorthand for a select and a drop of the same path, has
    /// `select`'s shape, and stands beside every open-transaction field.
    #[test]
    fn take_is_an_open_transaction_field() {
        let schemas = Schemas::new();
        for doc in [
            "{select: {s: sigma}, take: {x: image, h.k?: meta?.k?}, drop: [tmp]}",
            "{take: {h: {k: a.b}}, update: {image: out}, op: {}}",
        ] {
            let value = yaml(doc).unwrap();
            assert!(schemas.is_valid(TX_DOC, &value), "refused: {doc}");
        }
    }

    /// No rank 0, for now (burn has no rank-0 tensor): a `tensor` or
    /// `tensor_data` sig or description has at least one axis. Form: both
    /// schemas refuse it.
    #[test]
    fn a_tensor_has_an_axis() {
        let schemas = Schemas::new();
        let description = (Contract, "ValueDescriptionDoc");
        for (def, doc, valid) in [
            (
                description,
                "{tensor_data: {dkind: float, dtype: f32, shape: [1]}}",
                true,
            ),
            (
                description,
                "{tensor_data: {dkind: float, dtype: f32, shape: []}}",
                false,
            ),
            (
                description,
                "{tensor_data: {dkind: float, dtype: f32, shape: [1], x: 1}}",
                false,
            ),
            (
                description,
                "{tensor: {dkind: float, dtype: f32, shape: [3, 64]}}",
                true,
            ),
            (
                description,
                "{tensor: {dkind: float, dtype: f32, shape: []}}",
                false,
            ),
            (
                description,
                "{tensor: {dkind: int, dtype: f32, shape: [3]}}",
                false,
            ),
            (SIG, "{tensor: {dkind: float, dtype: f32, rank: 1}}", true),
            (SIG, "{tensor: {dkind: float, dtype: f32, rank: 0}}", false),
            (
                SIG,
                "{tensor: {dkind: float, dtype: f32, shape: []}}",
                false,
            ),
            (
                SIG,
                "{tensor_data: {dkind: int, dtype: u8, rank: 0}}",
                false,
            ),
            (
                SIG,
                "{tensor_data: {dkind: int, dtype: u8, shape: []}}",
                false,
            ),
            (
                SIG,
                "{tensor_data: {dkind: int, dtype: u8, shape: [_]}}",
                true,
            ),
        ] {
            let value = yaml(doc).unwrap();
            assert_eq!(schemas.is_valid(def, &value), valid, "{def:?}: {doc}");
            if def == SIG {
                assert_eq!(
                    schemas.is_valid(SIG_DOC, &value),
                    valid,
                    "{SIG_DOC:?}: {doc}"
                );
            }
        }
    }

    /// Which stage refuses a document: `parse_template` (its form: both
    /// schemas refuse it) or `doc_to_ir` (a field rule: the template schema
    /// takes it, the contract schema refuses it).
    #[derive(Debug, Clone, Copy, PartialEq)]
    enum RefusedBy {
        Form,
        FieldRule,
    }

    /// Documents a stage refuses, each refused by that stage's schema, and
    /// taken by the template schema when it is a field rule's.
    #[test]
    fn refused_documents_fail_their_schemas() {
        use RefusedBy::*;
        let column_doc = (Contract, "ColumnContractDoc");
        let op = (Template, "RowTransactionOpTemplateDoc");
        let op_doc = (Contract, "RowTransactionOpDoc");
        let cases: &[(&str, Def, Def, &str, RefusedBy)] = &[
            (
                "column with sig and row",
                COLUMN,
                column_doc,
                "{type: {sig: unit, row: {columns: {}}}}",
                FieldRule,
            ),
            (
                "checks on a row",
                (Template, "ValueTypeTemplateDoc"),
                (Contract, "ValueTypeDoc"),
                "{row: {columns: {}}, checks: [{check: finite}]}",
                FieldRule,
            ),
            (
                "a type with none of sig, row and list",
                (Template, "ValueTypeTemplateDoc"),
                (Contract, "ValueTypeDoc"),
                "{checks: []}",
                Form,
            ),
            (
                "dotted column name",
                ROW,
                ROW_DOC,
                "{columns: {a.b: {type: {sig: unit}}}}",
                Form,
            ),
            (
                "bad process name",
                op,
                op_doc,
                "{process: Vision.Denoise}",
                Form,
            ),
            (
                "config without process",
                op,
                op_doc,
                "{config: {a: 1}}",
                FieldRule,
            ),
            (
                "u64 limit above 2^53 - 1",
                SIG,
                SIG_DOC,
                "{u64: {max: 9007199254740992}}",
                Form,
            ),
            (
                "i64 limit below -(2^53 - 1)",
                SIG,
                SIG_DOC,
                "{i64: {min: -9007199254740993}}",
                Form,
            ),
            (
                "a rank past 2^53 - 1",
                SIG,
                SIG_DOC,
                "{tensor: {dkind: float, dtype: f32, rank: 1e20}}",
                Form,
            ),
            (
                "carry without project",
                TX,
                TX_DOC,
                "{carry: true, drop: [a]}",
                FieldRule,
            ),
            (
                "project beside op",
                TX,
                TX_DOC,
                "{project: {a: a}, op: {}}",
                FieldRule,
            ),
            (
                "project beside take",
                TX,
                TX_DOC,
                "{project: {a: a}, take: {x: a}}",
                FieldRule,
            ),
            (
                "carry beside take",
                TX,
                TX_DOC,
                "{take: {x: a}, carry: true}",
                FieldRule,
            ),
            (
                "a path dropped twice",
                TX,
                TX_DOC,
                "{drop: [a, a]}",
                FieldRule,
            ),
            (
                "a mark above a take op path's leaf",
                TX,
                TX_DOC,
                "{take: {x?.a: w}}",
                FieldRule,
            ),
            (
                "a label on two lines",
                FLOW,
                FLOW_DOC,
                "{label: \"a\\nb\"}",
                FieldRule,
            ),
            (
                "unknown occurs",
                COLUMN,
                column_doc,
                "{occurs: sometimes, type: {sig: unit}}",
                Form,
            ),
            (
                "unknown key",
                FLOW,
                FLOW_DOC,
                "{stages: [], steps: []}",
                Form,
            ),
            (
                "config not a map",
                op,
                op_doc,
                "{process: p, config: 2}",
                Form,
            ),
            (
                "unknown definition kind",
                FLOW,
                FLOW_DOC,
                "{$definitions: {flow: {}}}",
                Form,
            ),
            ("u64 below zero", SIG, SIG_DOC, "{u64: {min: -1}}", Form),
            (
                "bare value as a definition",
                FLOW,
                FLOW_DOC,
                "{$definitions: {sig: {x: {tensor: {dkind: float, dtype: f32, rank: 1}}}}}",
                Form,
            ),
            (
                "old $param form",
                FLOW,
                FLOW_DOC,
                "{$definitions: {sig: {x: {$param: {description: d}}}}}",
                Form,
            ),
            (
                "a signature with stages",
                SIGNATURE,
                (Contract, "RowProcessSignatureDoc"),
                "{stages: []}",
                Form,
            ),
            (
                "f64 limit spelled as text",
                SIG,
                SIG_DOC,
                "{f64: {max: inf}}",
                Form,
            ),
            (
                "f64 limit a string",
                SIG,
                SIG_DOC,
                "{f64: {min: '0'}}",
                Form,
            ),
            ("a NaN limit", SIG, SIG_DOC, "{f64: {min: .nan}}", FieldRule),
            (
                "tensor with rank and shape",
                SIG,
                SIG_DOC,
                "{tensor: {dkind: float, dtype: f32, rank: 2, shape: [_, _]}}",
                FieldRule,
            ),
            (
                "tensor with neither rank nor shape",
                SIG,
                SIG_DOC,
                "{tensor: {dkind: float, dtype: f32}}",
                Form,
            ),
            (
                "a ? in a column name",
                ROW,
                ROW_DOC,
                "{columns: {a?: {type: {sig: unit}}}}",
                Form,
            ),
            ("a doubled mark", TX, TX_DOC, "{select: {a: b??}}", Form),
            ("a mark alone", TX, TX_DOC, "{drop: [a.?]}", Form),
            (
                "a doubled mark on a write target",
                TX,
                TX_DOC,
                "{write: {a??: b}}",
                Form,
            ),
            (
                "a mark above a project's out leaf",
                TX,
                TX_DOC,
                "{project: {a?.b: c}}",
                FieldRule,
            ),
            (
                "a mark above an op path's leaf",
                TX,
                TX_DOC,
                "{select: {x?.a: w}}",
                FieldRule,
            ),
            (
                "a marked namespace key",
                TX,
                TX_DOC,
                "{select: {x?: {a: w}}}",
                FieldRule,
            ),
            (
                "a nested entry that is no path",
                TX,
                TX_DOC,
                "{project: {x: {a: 1}}}",
                Form,
            ),
            (
                "an empty constructed namespace",
                TX,
                TX_DOC,
                "{select: {x: {}}}",
                FieldRule,
            ),
            (
                "a column name that is no identifier",
                ROW,
                ROW_DOC,
                "{columns: {a-b: {type: {sig: unit}}}}",
                Form,
            ),
            (
                "a column named $ref beside another",
                ROW,
                ROW_DOC,
                "{columns: {$ref: {type: {sig: unit}}, a: {type: {sig: unit}}}}",
                Form,
            ),
            (
                "a column name starting with a digit",
                ROW,
                ROW_DOC,
                "{columns: {1a: {type: {sig: unit}}}}",
                Form,
            ),
            (
                "a path link that is no identifier",
                TX,
                TX_DOC,
                "{drop: [a.b-c]}",
                Form,
            ),
            (
                "a definition name that is no identifier",
                FLOW,
                FLOW_DOC,
                "{$definitions: {sig: {my sig: {value: unit}}}}",
                Form,
            ),
            (
                "a reference to no identifier",
                (Template, "ColumnSlot"),
                column_doc,
                "{$ref: a b}",
                Form,
            ),
            (
                "an unknown dtype",
                SIG,
                SIG_DOC,
                "{tensor: {dkind: float, dtype: f23, rank: 1}}",
                Form,
            ),
            (
                "a quantized dtype",
                SIG,
                SIG_DOC,
                "{tensor_data: {dkind: int, dtype: q8, rank: 1}}",
                Form,
            ),
            (
                "an unknown dkind",
                SIG,
                SIG_DOC,
                "{tensor: {dkind: uint, dtype: u8, rank: 1}}",
                Form,
            ),
            (
                "a dkind that isn't its dtype's kind",
                SIG,
                SIG_DOC,
                "{tensor: {dkind: int, dtype: f32, rank: 1}}",
                FieldRule,
            ),
        ];
        let schemas = Schemas::new();
        let mut wrong = vec![];
        for (label, template, contract, doc, by) in cases {
            let value = yaml(doc).unwrap();
            if schemas.is_valid(*template, &value) != (*by == FieldRule) {
                wrong.push(format!("{label}: the template schema"));
            }
            if schemas.is_valid(*contract, &value) {
                wrong.push(format!("{label}: the contract schema accepts it"));
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    /// A template, valid in form, is no resolved document: the contract
    /// schema refuses its references and its definitions.
    #[test]
    fn the_contract_schema_refuses_template_syntax() {
        let schemas = Schemas::new();
        for doc in [
            "{accepts: {columns: {x: {$ref: x}}}}",
            "{accepts: {columns: {x: {type: {$ref: t}}}}}",
            "{accepts: {columns: {x: {type: {sig: {$ref: s}}}}}}",
            "{accepts: {$ref: r}}",
            "{$definitions: {sig: {s: {value: unit}}}}",
            "{stages: [{$definitions: {sig: {s: {value: unit}}}}]}",
            "{accepts: {$definitions: {sig: {s: {value: unit}}}}}",
        ] {
            let value = yaml(doc).unwrap();
            assert!(schemas.is_valid(FLOW, &value), "template refused: {doc}");
            assert!(
                !schemas.is_valid(FLOW_DOC, &value),
                "contract accepted: {doc}"
            );
        }
    }

    // ── both ways ────────────────────────────────────────────────────────

    /// `unstated-rules.yaml`, for one schema: the codes of the rules it
    /// can't state, and the corpus cases (`<case file>/<case id>`) of the
    /// named rules, each with its rule's name.
    #[derive(Default)]
    struct Unstated {
        codes: BTreeSet<String>,
        cases: BTreeMap<String, String>,
    }

    /// `unstated-rules.yaml`, by schema.
    fn unstated_rules() -> BTreeMap<Schema, Unstated> {
        let rules = read_yaml(&snippets().join("schema/unstated-rules.yaml"));
        let mut out: BTreeMap<Schema, Unstated> = BTreeMap::new();
        let strings = |v: &Value| -> Vec<String> {
            v.as_array()
                .unwrap_or_else(|| panic!("a list: {v}"))
                .iter()
                .map(|x| x.as_str().unwrap().to_string())
                .collect()
        };
        for rule in rules.as_array().expect("a list of rules") {
            let keys: BTreeSet<&str> = rule
                .as_object()
                .expect("a rule is a map")
                .keys()
                .map(String::as_str)
                .collect();
            assert!(
                keys == BTreeSet::from(["codes", "schemas", "why"])
                    || keys == BTreeSet::from(["rule", "cases", "schemas", "why"]),
                "a rule is {{codes, schemas, why}} or {{rule, cases, schemas, why}}: {rule}"
            );
            assert!(rule["why"].as_str().is_some_and(|w| !w.is_empty()));
            for s in strings(&rule["schemas"]) {
                let schema = Schema::ALL
                    .into_iter()
                    .find(|x| x.name() == s)
                    .unwrap_or_else(|| panic!("no schema {s}"));
                let entry = out.entry(schema).or_default();
                match rule.get("rule") {
                    None => entry.codes.extend(strings(&rule["codes"])),
                    Some(name) => {
                        let name = name.as_str().expect("a rule's name is text");
                        for c in strings(&rule["cases"]) {
                            entry.cases.insert(c, name.to_string());
                        }
                    }
                }
            }
        }
        out
    }

    #[test]
    fn the_unstated_rules_are_the_books_codes_and_the_corpus_cases() {
        let unstated = unstated_rules();
        let corpus: BTreeSet<String> = case_files(&repository_root().join("conformance"))
            .unwrap()
            .iter()
            .flat_map(|f| f.cases.iter().map(case_name))
            .collect();
        for (schema, rules) in &unstated {
            for c in &rules.codes {
                assert!(
                    DocProblemCode::from_name(c).is_some(),
                    "{c} ({}) is no problem code",
                    schema.name()
                );
            }
            for (case, name) in &rules.cases {
                assert!(
                    corpus.contains(case),
                    "{name} ({}): no corpus case {case}",
                    schema.name()
                );
                assert!(
                    DocProblemCode::from_name(name).is_none()
                        && name.chars().all(|c| c.is_ascii_lowercase() || c == '_'),
                    "{name}: a rule's name is snake_case, and no problem code"
                );
            }
        }
        // What the template schema can't state, the contract schema can't
        // either: it holds the template form.
        assert!(
            unstated[&Template]
                .codes
                .is_subset(&unstated[&Contract].codes)
        );
        assert!(
            unstated[&Template]
                .cases
                .iter()
                .all(|(c, n)| unstated[&Contract].cases.get(c) == Some(n))
        );
    }

    /// A named rule's case is left out only while the schema and the stage
    /// disagree on it: once they agree, the schema states the rule, and the
    /// run says to take the case off the list.
    #[test]
    fn a_named_rule_the_schema_states_is_a_disagreement() {
        let schemas = Schemas::new();
        let probe = |case: &str, text: &str, stage: &[&str]| Probe {
            origin: format!("{case}.input"),
            case: Some(case.to_string()),
            def: ROW,
            doc: read_yaml_tree(text).map_err(|e| e.into_problems()),
            stage: stage.iter().map(|c| c.to_string()).collect(),
        };
        let unstated = Unstated {
            codes: BTreeSet::new(),
            cases: BTreeMap::from([
                ("f/quoted".to_string(), "a_rule".to_string()),
                ("f/stated".to_string(), "a_rule".to_string()),
            ]),
        };
        let run = BothWays::run(
            &schemas,
            &unstated,
            &[
                probe(
                    "f/quoted",
                    "{columns: {x: {type: {sig: {f64: {max: '.inf'}}}}}}",
                    &["wrong_kind"],
                ),
                probe(
                    "f/stated",
                    "{columns: {x: {type: {sig: {f64: {max: '1'}}}}}}",
                    &["wrong_kind"],
                ),
            ],
        );
        assert_eq!(run.excluded.len(), 2);
        assert_eq!(run.disagreements.len(), 1, "{:?}", run.disagreements);
        assert!(run.disagreements[0].starts_with("f/stated.input"));
    }

    /// One document, the stage's answer for it, and where it came from.
    struct Probe {
        origin: String,
        /// The corpus case it is an argument of (`<case file>/<case id>`).
        case: Option<String>,
        def: Def,
        /// The document as the implementation's YAML reader gave it, or the
        /// reader's problems.
        doc: Result<DocNode, Vec<DocProblem>>,
        /// The stage's problems' codes: none when it accepts.
        stage: Vec<String>,
    }

    /// How a schema and its stage compare over probes.
    #[derive(Default)]
    struct BothWays {
        accepted: usize,
        refused: usize,
        excluded: Vec<String>,
        disagreements: Vec<String>,
    }

    impl BothWays {
        fn run(
            schemas: &Schemas,
            unstated: &Unstated,
            probes: &[Probe],
        ) -> Self {
            let mut out = BothWays::default();
            let mut seen = BTreeSet::new();
            for p in probes {
                let key = match &p.doc {
                    Ok(doc) => format!("{:?} {}", p.def, to_json(doc)),
                    Err(_) => format!("{:?} {}", p.def, p.origin),
                };
                if !seen.insert(key) {
                    continue;
                }
                if let Some(name) = p.case.as_ref().and_then(|c| unstated.cases.get(c)) {
                    // A named rule: the schema and the stage disagree on it,
                    // or the schema states it after all.
                    if let Ok(doc) = &p.doc
                        && schemas.is_valid(p.def, &to_json(doc)) == p.stage.is_empty()
                    {
                        out.disagreements.push(format!(
                            "{}: listed under {name}, but the schema and the stage agree; take it off the list",
                            p.origin
                        ));
                    }
                    out.excluded
                        .push(format!("{} [{}] ({name})", p.origin, p.stage.join(", ")));
                    continue;
                }
                if !p.stage.is_empty() && p.stage.iter().all(|c| unstated.codes.contains(c)) {
                    out.excluded
                        .push(format!("{} [{}]", p.origin, p.stage.join(", ")));
                    continue;
                }
                let Ok(doc) = &p.doc else {
                    out.disagreements.push(format!(
                        "{}: the YAML reader refused it with a code the list doesn't give: [{}]",
                        p.origin,
                        p.stage.join(", ")
                    ));
                    continue;
                };
                let value = to_json(doc);
                let by_schema = schemas.is_valid(p.def, &value);
                let by_stage = p.stage.is_empty();
                if by_schema != by_stage {
                    let errors: Vec<String> = schemas
                        .validator(p.def)
                        .iter_errors(&value)
                        .map(|e| format!("{}: {e}", e.instance_path()))
                        .collect();
                    out.disagreements.push(format!(
                        "{} ({}): the stage {} [{}], the schema {} {errors:?}",
                        p.origin,
                        p.def.1,
                        if by_stage { "accepts" } else { "refuses" },
                        p.stage.join(", "),
                        if by_schema { "accepts" } else { "refuses" },
                    ));
                } else if by_stage {
                    out.accepted += 1;
                } else {
                    out.refused += 1;
                }
            }
            out
        }

        fn report(
            &self,
            schema: Schema,
            stage: &str,
        ) -> String {
            let mut out = format!(
                "{} schema ⇔ {stage}: {} documents agree ({} accepted, {} refused), {} excluded by the unstated rules, {} disagree",
                schema.name(),
                self.accepted + self.refused,
                self.accepted,
                self.refused,
                self.excluded.len(),
                self.disagreements.len(),
            );
            for e in &self.excluded {
                out.push_str(&format!("\n  excluded: {e}"));
            }
            out
        }
    }

    /// The document arguments of a corpus case, each with the template
    /// schema's entry for its concept.
    fn case_documents(case: &Case) -> Vec<(&'static str, Def)> {
        let concept = || match case.body.get("concept").and_then(DocNode::as_text) {
            None | Some("row_process_flow_contract") => FLOW,
            Some("row_transaction_contract") => TX,
            Some("row_contract") => ROW,
            Some(other) => panic!("{}/{}: unknown concept {other}", case.file, case.id),
        };
        match case.operation.as_str() {
            "parse_template" => vec![("input", concept())],
            "doc_to_ir" => vec![("document", concept())],
            "template_validity" | "template_to_doc" | "interface" | "unbound"
            | "template_signature" => vec![("template", FLOW)],
            "apply" => vec![("row", ROW), ("transaction", TX)],
            "append" => vec![("flow", FLOW), ("transaction", TX)],
            "assemble" | "validate" => vec![("flow", FLOW)],
            other => panic!("{}/{}: unknown operation {other}", case.file, case.id),
        }
    }

    /// The contract schema's entry for a template schema entry's concept.
    fn contract_def(def: Def) -> Def {
        match def {
            FLOW => FLOW_DOC,
            TX => TX_DOC,
            ROW => ROW_DOC,
            SIGNATURE => (Contract, "RowProcessSignatureDoc"),
            COLUMN => (Contract, "ColumnContractDoc"),
            SIG => SIG_DOC,
            other => panic!("no contract entry for {other:?}"),
        }
    }

    /// A document argument of a corpus case: its origin, its template
    /// entry, the case, and the document as read.
    type CorpusDocument = (String, Def, Case, Result<DocNode, Vec<DocProblem>>);

    /// A corpus case as `unstated-rules.yaml` names it.
    fn case_name(case: &Case) -> String {
        format!("{}/{}", case.file, case.id)
    }

    /// Every document argument of every corpus case.
    fn corpus_documents() -> Vec<CorpusDocument> {
        let corpus = repository_root().join("conformance");
        let mut out = vec![];
        for file in case_files(&corpus).unwrap() {
            let result_of = |id: &str| earlier_result(&corpus, &file, id);
            for case in &file.cases {
                for (key, def) in case_documents(case) {
                    let input = read_input(case.body.get(key).unwrap(), &result_of)
                        .unwrap_or_else(|e| panic!("{}/{}: {e}", case.file, case.id));
                    out.push((
                        format!("{}/{}.{key}", case.file, case.id),
                        def,
                        case.clone(),
                        input.doc.map_err(|e| e.into_problems()),
                    ));
                }
            }
        }
        out
    }

    /// `parse_template` of `doc` as the concept whose template form `def` is:
    /// the codes of its problems; `None` for a concept no template reader
    /// reads.
    fn parse_template(
        def: Def,
        doc: &DocNode,
    ) -> Option<Vec<String>> {
        fn read<T: ReadDoc>(doc: &DocNode) -> Vec<DocProblem> {
            let mut reader = DocReader::new();
            let read = T::read_doc(doc, &DocPath::root(), &mut reader);
            reader
                .finish(read)
                .err()
                .map(|e| e.into_problems())
                .unwrap_or_default()
        }
        let problems = match def {
            FLOW => read_template::<RowProcessFlowContractTemplateDoc>(doc).err(),
            TX => read_template::<RowTransactionContractTemplateDoc>(doc).err(),
            ROW => read_template::<RowContractTemplateDoc>(doc).err(),
            SIGNATURE => read_template::<RowProcessSignatureTemplateDoc>(doc).err(),
            COLUMN => return Some(codes(&read::<ColumnContractTemplateDoc>(doc))),
            SIG => return Some(codes(&read::<SigDoc>(doc))),
            _ => return None,
        };
        Some(codes(
            &problems.map(|e| e.into_problems()).unwrap_or_default(),
        ))
    }

    fn codes(problems: &[DocProblem]) -> Vec<String> {
        let set: BTreeSet<String> = problems.iter().map(|p| p.code.name().to_string()).collect();
        set.into_iter().collect()
    }

    /// A probe of the template schema: `doc` read by `parse_template`.
    fn template_probe(
        origin: String,
        case: Option<String>,
        def: Def,
        doc: Result<DocNode, Vec<DocProblem>>,
    ) -> Probe {
        let stage = match &doc {
            Ok(d) => parse_template(def, d).expect("a concept with a template reader"),
            Err(problems) => codes(problems),
        };
        Probe {
            origin,
            case,
            def,
            doc,
            stage,
        }
    }

    /// The template schema accepts a document exactly when `parse_template`
    /// does, over every input of the corpus and every example, but for the
    /// documents whose every problem is of a rule the schema can't state.
    #[test]
    fn the_template_schema_accepts_what_parse_template_accepts() {
        let mut probes = vec![];
        for (origin, def, case, doc) in corpus_documents() {
            probes.push(template_probe(origin, Some(case_name(&case)), def, doc));
        }
        let (examples, problems) = example_documents();
        assert!(problems.is_empty(), "{problems:?}");
        let mut no_reader = 0;
        for (at, def, value) in examples {
            let template = match def {
                (Template, _) => def,
                (Contract, name) => {
                    match [FLOW, TX, ROW, SIGNATURE, COLUMN, SIG]
                        .into_iter()
                        .find(|t| contract_def(*t).1 == name)
                    {
                        Some(t) => t,
                        None => {
                            // A refusal record, a process contract: no
                            // template reader reads one.
                            no_reader += 1;
                            continue;
                        }
                    }
                }
            };
            let text = serde_json::to_string(&value).unwrap();
            let doc = read_yaml_tree(&text).map_err(|e| e.into_problems());
            probes.push(template_probe(
                format!("examples/{at}"),
                None,
                template,
                doc,
            ));
        }
        for file in flow_files() {
            let text = fs::read_to_string(&file).unwrap();
            let doc = read_yaml_tree(&text).map_err(|e| e.into_problems());
            let name = file.file_name().unwrap().to_string_lossy().into_owned();
            probes.push(template_probe(format!("flows/{name}"), None, FLOW, doc));
        }
        let schemas = Schemas::new();
        let run = BothWays::run(&schemas, &unstated_rules()[&Template], &probes);
        println!("{}", run.report(Template, "parse_template"));
        println!("  (examples no template reader reads, left out: {no_reader})");
        assert!(
            run.disagreements.is_empty(),
            "{}",
            run.disagreements.join("\n")
        );
        assert!(
            run.refused >= 30 && run.accepted >= 150,
            "too few documents"
        );
    }

    /// The contract schema accepts a resolved document exactly when
    /// `doc_to_ir` does, over the corpus: its `doc_to_ir` cases, as their
    /// expected files say (Rust has no `doc_to_ir` yet), and the documents
    /// `apply`, `append`, `assemble` and `validate` take, which `doc_to_ir`
    /// accepts by the corpus's rule. But for the documents whose every
    /// problem is of a rule the schema can't state.
    #[test]
    fn the_contract_schema_accepts_what_doc_to_ir_accepts() {
        let corpus = repository_root().join("conformance");
        let mut probes = vec![];
        for (origin, def, case, doc) in corpus_documents() {
            let stage = match case.operation.as_str() {
                "doc_to_ir" => {
                    let want = read_expected(&expected_file(&corpus, &case)).unwrap();
                    let set: BTreeSet<String> = want.problems.into_iter().map(|p| p.code).collect();
                    set.into_iter().collect()
                }
                "apply" | "append" | "assemble" | "validate" => vec![],
                _ => continue,
            };
            probes.push(Probe {
                origin,
                case: Some(case_name(&case)),
                def: contract_def(def),
                doc,
                stage,
            });
        }
        let schemas = Schemas::new();
        let run = BothWays::run(&schemas, &unstated_rules()[&Contract], &probes);
        println!("{}", run.report(Contract, "doc_to_ir"));
        assert!(
            run.disagreements.is_empty(),
            "{}",
            run.disagreements.join("\n")
        );
        assert!(run.refused >= 10 && run.accepted >= 50, "too few documents");
    }
}
