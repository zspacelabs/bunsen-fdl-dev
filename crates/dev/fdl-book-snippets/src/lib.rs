//! The YAML the fdl book includes.
//!
//! The book (`fdl-book/`) shows its annotated examples and its JSON Schema only
//! by `{{#include}}`-ing them from this crate, so an example cannot drift from
//! the schema:
//!
//! - `snippets/examples/<id>.yaml`: one annotated example each, included by a
//!   chapter of `fdl-book/src/examples/` as `{{#include
//!   ../../../crates/dev/fdl-book-snippets/snippets/examples/<id>.yaml}}`.
//! - `snippets/schema/fdl.schema.yaml`: the shape of fdl documents, as JSON
//!   Schema 2020-12 written in YAML, included by the book's Documents › Schema
//!   chapter (`fdl-book/src/documents/schema.md`).
//! - `snippets/flows/<name>.yaml`: whole example flows, each a well-formed
//!   `RowProcessFlowContractTemplateDoc`. The TypeScript implementation's tests
//!   (`packages/`) fold each one, and read these same files.
//!
//! The tests below check that the schema is a valid 2020-12 schema, that every
//! example validates against the definition the tests' table names for it,
//! that every flow validates against the schema's root definition, and that
//! documents `parse_template` must refuse are refused.
//!
//! YAML is read with `serde-saphyr` into `serde_json::Value`, non-finite floats
//! kept as their YAML spellings (`.inf`, `.nan`): JSON values hold no
//! non-finite numbers, and the schema checks shape only. Booleans are YAML
//! 1.2's: only `true` and `false` (`y` is a name, not a boolean).
//!
//! Rename or remove an example only together with the chapters that include it.

#[cfg(test)]
mod tests {
    use std::{
        collections::BTreeSet,
        fs,
        path::PathBuf,
    };

    use serde_json::{
        Value,
        json,
    };

    /// What each example is. `Doc(d)`: the whole block is a `$defs` entry;
    /// `Map(d)` / `List(d)`: a map or list of them; `Keys`: the block's keys,
    /// each with its own; `Values`: the examples' value form (rows with
    /// values), which is not an fdl document and is not checked.
    enum Shape {
        Doc(&'static str),
        Map(&'static str),
        List(&'static str),
        Keys(&'static [(&'static str, Shape)]),
        Values,
    }
    use Shape::*;

    const FLOW: &str = "RowProcessFlowContractTemplateDoc";
    const TX: &str = "RowTransactionContractTemplateDoc";
    const ROW: &str = "RowContract";

    const EXAMPLES: &[(&str, Shape)] = &[
        ("c1-row-contract", Doc(ROW)),
        ("c2-row-process-contract", Doc("RowProcessContract")),
        ("c3-row-transaction-contract", Doc(TX)),
        ("c4-row-process-flow-contract", Doc(FLOW)),
        ("b1-contract", Doc(ROW)),
        ("b1-row", Values),
        ("b2-contracts", Map(ROW)),
        ("b3-row-contract", Doc(ROW)),
        ("b3-transaction", Doc(TX)),
        ("b3-result", Doc(ROW)),
        ("b3-project", Doc(TX)),
        ("b4-transactions", Map(TX)),
        ("b5-template", Doc(FLOW)),
        ("intro-flow-template", Doc(FLOW)),
        ("intro-row", Values),
        (
            "b5-signature-template",
            Doc("RowProcessSignatureTemplateDoc"),
        ),
        ("sig-flow-template", Doc(FLOW)),
        (
            "sig-signature-template",
            Doc("RowProcessSignatureTemplateDoc"),
        ),
        ("b5-flow", Doc(FLOW)),
        ("b6-flow", Doc(FLOW)),
        ("b6-appends", Map(TX)),
        ("b6-project-stage", Doc(TX)),
        ("b6-records", List("AppendRefusal")),
        ("b6-edit-failed", List("AppendRefusal")),
        (
            "b6-extend-open",
            Keys(&[("flow", Doc(FLOW)), ("read_bias", Doc(TX))]),
        ),
        ("b7-rows", Values),
        ("b7-open-out", Doc(FLOW)),
        (
            "b8-scalars",
            Keys(&[
                ("contract", Doc(ROW)),
                ("row", Values),
                ("sigs", Map("Sig")),
            ]),
        ),
        (
            "b9-meet",
            Keys(&[
                ("needs", Map("Column")),
                ("contract", Doc(ROW)),
                ("row", Values),
            ]),
        ),
        ("b10-renames", Doc(FLOW)),
        (
            "b11-lists",
            Keys(&[("contract", Doc(ROW)), ("wider", Doc(ROW)), ("row", Values)]),
        ),
        ("b12-template", Doc(FLOW)),
        ("b12-flow", Doc(FLOW)),
        ("b12-refused", Map(TX)),
        ("b12-op-paths", Map(TX)),
        (
            "b13-shapes",
            Keys(&[
                ("contract", Doc(ROW)),
                ("row", Values),
                ("sigs", Map("Sig")),
                ("flow", Doc(FLOW)),
            ]),
        ),
    ];

    fn snippets() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("snippets")
    }

    fn read_yaml(path: &PathBuf) -> Value {
        let text = fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        let mut options = serde_saphyr::Options::default();
        options.non_finite_float_policy = serde_saphyr::NonFiniteFloatPolicy::AsString;
        // YAML 1.2's core schema: only true and false are booleans (`y` is a
        // name).
        options.strict_booleans = true;
        serde_saphyr::from_str_with_options(&text, options)
            .unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    fn schema() -> Value {
        read_yaml(&snippets().join("schema/fdl.schema.yaml"))
    }

    /// A validator for one `$defs` entry of the schema.
    fn validator(definition: &str) -> jsonschema::Validator {
        let mut schema = schema();
        schema["$ref"] = json!(format!("#/$defs/{definition}"));
        jsonschema::draft202012::new(&schema).unwrap_or_else(|e| panic!("{definition}: {e}"))
    }

    /// Checks `value` against `shape`, pushing each problem; returns the number
    /// of documents checked.
    fn check(
        value: &Value,
        shape: &Shape,
        at: &str,
        problems: &mut Vec<String>,
    ) -> usize {
        match shape {
            Values => 0,
            Doc(d) => {
                for e in validator(d).iter_errors(value) {
                    problems.push(format!("{at}{}: {e}", e.instance_path()));
                }
                1
            }
            Map(d) => match value.as_object() {
                Some(m) => m
                    .iter()
                    .map(|(k, v)| check(v, &Doc(d), &format!("{at}.{k}"), problems))
                    .sum(),
                None => {
                    problems.push(format!("{at}: expected a map"));
                    0
                }
            },
            List(d) => match value.as_array() {
                Some(xs) => xs
                    .iter()
                    .enumerate()
                    .map(|(i, v)| check(v, &Doc(d), &format!("{at}[{i}]"), problems))
                    .sum(),
                None => {
                    problems.push(format!("{at}: expected a list"));
                    0
                }
            },
            Keys(keys) => {
                let got: BTreeSet<&str> = value
                    .as_object()
                    .map(|m| m.keys().map(String::as_str).collect())
                    .unwrap_or_default();
                let want: BTreeSet<&str> = keys.iter().map(|(k, _)| *k).collect();
                if got != want {
                    problems.push(format!("{at}: keys {got:?}, but the table says {want:?}"));
                    return 0;
                }
                keys.iter()
                    .map(|(k, s)| check(&value[*k], s, &format!("{at}.{k}"), problems))
                    .sum()
            }
        }
    }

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

    fn repo_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
    }

    /// The repository README copies the book's introduction; its YAML must be
    /// the book's files, exactly.
    #[test]
    fn readme_snippets_match_their_files() {
        let readme = fs::read_to_string(repo_root().join("README.md")).unwrap();
        let checked = check_readme_snippets(&readme, &repo_root()).unwrap();
        assert!(checked >= 4, "only {checked} README snippets found");
    }

    #[test]
    fn a_drifted_readme_snippet_is_refused() {
        let path = "crates/dev/fdl-book-snippets/snippets/examples/intro-row.yaml";
        let file = fs::read_to_string(repo_root().join(path)).unwrap();
        let good = format!("<!-- snippet: {path} -->\n```yaml\n{file}```\n");
        assert_eq!(check_readme_snippets(&good, &repo_root()), Ok(1));
        let drifted = good.replace("run_0042", "run_0043");
        assert!(
            check_readme_snippets(&drifted, &repo_root())
                .unwrap_err()
                .contains("differs")
        );
        let missing = "<!-- snippet: no/such.yaml -->\n```yaml\nx: 1\n```\n";
        assert!(check_readme_snippets(missing, &repo_root()).is_err());
    }

    #[test]
    fn the_schema_is_valid_json_schema_2020_12() {
        if let Err(e) = jsonschema::draft202012::meta::validate(&schema()) {
            panic!("the schema is not a valid 2020-12 schema: {e}");
        }
    }

    #[test]
    fn every_example_is_in_the_table_and_validates() {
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
        let mut n = 0;
        for (id, shape) in EXAMPLES {
            if files.contains(*id) {
                n += check(
                    &read_yaml(&dir.join(format!("{id}.yaml"))),
                    shape,
                    id,
                    &mut problems,
                );
            }
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
        assert!(n >= 50, "only {n} documents checked");
    }

    #[test]
    fn every_flow_validates_against_the_root_definition() {
        let dir = snippets().join("flows");
        let mut files: Vec<PathBuf> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|x| x == "yaml"))
            .collect();
        files.sort();
        assert!(!files.is_empty(), "no flows in {}", dir.display());
        let mut problems = Vec::new();
        for file in &files {
            let name = file.file_name().unwrap().to_string_lossy();
            check(&read_yaml(file), &Doc(FLOW), &name, &mut problems);
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    /// An f64 limit written as an infinity is an `ExtendedNumber`; NaN,
    /// which lies within no order, is not a limit. NaN is still a
    /// `FloatNumber`, in free-form data.
    #[test]
    fn non_finite_floats_are_numbers() {
        let read = |doc: &str| -> Value {
            let mut options = serde_saphyr::Options::default();
            options.non_finite_float_policy = serde_saphyr::NonFiniteFloatPolicy::AsString;
            serde_saphyr::from_str_with_options(doc, options).unwrap()
        };
        let sig = validator("Sig");
        for doc in ["{f64: {min: -.inf, max: .inf}}", "{f64: {max: 4}}"] {
            let value = read(doc);
            assert!(sig.is_valid(&value), "refused: {doc} read as {value}");
        }
        for doc in ["{f64: {min: .nan}}", "{f64: {min: 0, max: .nan}}"] {
            let value = read(doc);
            assert!(!sig.is_valid(&value), "accepted: {doc} read as {value}");
        }
        let node = validator("ValueNode");
        for doc in [".nan", "[.inf, -.inf, .nan]"] {
            let value = read(doc);
            assert!(node.is_valid(&value), "refused: {doc} read as {value}");
        }
    }

    /// `take`, the shorthand for a select and a drop of the same path, has
    /// `select`'s shape, and stands beside every open-transaction field.
    #[test]
    fn take_is_an_open_transaction_field() {
        let tx = validator(TX);
        for doc in [
            "{select: {s: sigma}, take: {x: image, h.k?: meta?.k?}, drop: [tmp]}",
            "{take: {h: {k: a.b}}, update: {image: out}, op: {}}",
        ] {
            let value: Value = serde_saphyr::from_str(doc).unwrap();
            assert!(tx.is_valid(&value), "refused: {doc}");
        }
    }

    /// No rank 0, for now (burn has no rank-0 tensor): a `tensor` or
    /// `tensor_data` sig or description has at least one axis.
    #[test]
    fn a_tensor_has_an_axis() {
        for (definition, doc, valid) in [
            (
                "ValueDescription",
                "{tensor_data: {dkind: float, dtype: f32, shape: [1]}}",
                true,
            ),
            (
                "ValueDescription",
                "{tensor_data: {dkind: float, dtype: f32, shape: []}}",
                false,
            ),
            (
                "ValueDescription",
                "{tensor_data: {dkind: float, dtype: f32, shape: [1], x: 1}}",
                false,
            ),
            (
                "ValueDescription",
                "{tensor: {dkind: float, dtype: f32, shape: [3, 64]}}",
                true,
            ),
            (
                "ValueDescription",
                "{tensor: {dkind: float, dtype: f32, shape: []}}",
                false,
            ),
            ("Sig", "{tensor: {dkind: float, dtype: f32, rank: 1}}", true),
            (
                "Sig",
                "{tensor: {dkind: float, dtype: f32, rank: 0}}",
                false,
            ),
            (
                "Sig",
                "{tensor: {dkind: float, dtype: f32, shape: []}}",
                false,
            ),
            (
                "Sig",
                "{tensor_data: {dkind: int, dtype: u8, rank: 0}}",
                false,
            ),
            (
                "Sig",
                "{tensor_data: {dkind: int, dtype: u8, shape: []}}",
                false,
            ),
            (
                "Sig",
                "{tensor_data: {dkind: int, dtype: u8, shape: [_]}}",
                true,
            ),
        ] {
            let value: Value = serde_saphyr::from_str(doc).unwrap();
            assert_eq!(
                validator(definition).is_valid(&value),
                valid,
                "{definition}: {doc}"
            );
        }
    }

    /// Documents `parse_template` refuses: each must fail the schema.
    #[test]
    fn refused_documents_fail_the_schema() {
        let cases: &[(&str, &str, &str)] = &[
            (
                "column with sig and row",
                "Column",
                "{type: {sig: unit, row: {columns: {}}}}",
            ),
            (
                "checks on a row",
                "ValueType",
                "{row: {columns: {}}, checks: [{check: finite}]}",
            ),
            (
                "dotted column name",
                ROW,
                "{columns: {a.b: {type: {sig: unit}}}}",
            ),
            ("bad process name", "Op", "{process: Vision.Denoise}"),
            (
                "u64 limit above 2^53 - 1",
                "Sig",
                "{u64: {max: 9007199254740992}}",
            ),
            (
                "i64 limit below -(2^53 - 1)",
                "Sig",
                "{i64: {min: -9007199254740993}}",
            ),
            ("carry without project", TX, "{carry: true, drop: [a]}"),
            ("project beside op", TX, "{project: {a: a}, op: {}}"),
            ("project beside take", TX, "{project: {a: a}, take: {x: a}}"),
            ("carry beside take", TX, "{take: {x: a}, carry: true}"),
            (
                "a mark above a take op path's leaf",
                TX,
                "{take: {x?.a: w}}",
            ),
            (
                "unknown occurs",
                "Column",
                "{occurs: sometimes, type: {sig: unit}}",
            ),
            ("unknown key", FLOW, "{stages: [], steps: []}"),
            ("config not a map", "Op", "{process: p, config: 2}"),
            (
                "unknown definition kind",
                FLOW,
                "{$definitions: {flow: {}}}",
            ),
            ("u64 below zero", "Sig", "{u64: {min: -1}}"),
            (
                "private (unmarked) definition with no value",
                FLOW,
                "{$definitions: {sig: {x: {description: d}}}}",
            ),
            (
                "bound on a config",
                FLOW,
                "{$definitions: {config: {k: {value: {a: 1}, bound: {a: 1}}}}}",
            ),
            (
                "bare value as a definition",
                FLOW,
                "{$definitions: {sig: {x: {tensor: {dkind: float, dtype: f32, rank: 1}}}}}",
            ),
            (
                "old $param form",
                FLOW,
                "{$definitions: {sig: {x: {$param: {description: d}}}}}",
            ),
            (
                "a signature with stages",
                "RowProcessSignatureTemplateDoc",
                "{stages: []}",
            ),
            ("f64 limit spelled as text", "Sig", "{f64: {max: inf}}"),
            ("f64 limit a string", "Sig", "{f64: {min: '0'}}"),
            (
                "a ? in a column name",
                ROW,
                "{columns: {a?: {type: {sig: unit}}}}",
            ),
            ("a doubled mark", TX, "{select: {a: b??}}"),
            ("a mark alone", TX, "{drop: [a.?]}"),
            ("a doubled mark on a write target", TX, "{write: {a??: b}}"),
            (
                "a mark above a project's out leaf",
                TX,
                "{project: {a?.b: c}}",
            ),
            ("a mark above an op path's leaf", TX, "{select: {x?.a: w}}"),
            ("a marked namespace key", TX, "{select: {x?: {a: w}}}"),
            (
                "a nested entry that is no path",
                TX,
                "{project: {x: {a: 1}}}",
            ),
            ("an empty constructed namespace", TX, "{select: {x: {}}}"),
            (
                "a column name that is no identifier",
                ROW,
                "{columns: {a-b: {type: {sig: unit}}}}",
            ),
            (
                "a column named $ref beside another",
                ROW,
                "{columns: {$ref: {type: {sig: unit}}, a: {type: {sig: unit}}}}",
            ),
            (
                "a column name starting with a digit",
                ROW,
                "{columns: {1a: {type: {sig: unit}}}}",
            ),
            ("a path link that is no identifier", TX, "{drop: [a.b-c]}"),
            (
                "a definition name that is no identifier",
                FLOW,
                "{$definitions: {sig: {my sig: {value: unit}}}}",
            ),
            ("a reference to no identifier", "ColumnSlot", "{$ref: a b}"),
            (
                "an unknown dtype",
                "Sig",
                "{tensor: {dkind: float, dtype: f23, rank: 1}}",
            ),
            (
                "a quantized dtype",
                "Sig",
                "{tensor_data: {dkind: int, dtype: q8, rank: 1}}",
            ),
            (
                "an unknown dkind",
                "Sig",
                "{tensor: {dkind: uint, dtype: u8, rank: 1}}",
            ),
        ];
        let accepted: Vec<&str> = cases
            .iter()
            .filter(|(_, d, doc)| {
                validator(d).is_valid(&serde_saphyr::from_str::<Value>(doc).unwrap())
            })
            .map(|(label, _, _)| *label)
            .collect();
        assert!(accepted.is_empty(), "accepted by the schema: {accepted:?}");
    }
}
