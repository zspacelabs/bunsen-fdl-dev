//! The Rust runner of the conformance corpus.
//!
//! `conformance/` at the repository root holds case files, documents and one
//! expected file per case; its README is the format, and this crate follows
//! it, refusing anything it doesn't describe. `cargo test` runs every case of
//! the operations `bunsen-fdl-templates` implements (`parse_template`,
//! `template_validity`, `template_to_doc`, `interface`, `unbound`,
//! `template_signature`) and checks each against its expected file; every
//! case of another operation is an explicit skip, counted by operation with
//! its reason, and printed. The TypeScript runner (`packages/conformance`)
//! blesses the expected files; this one only checks.

use std::{
    collections::BTreeMap,
    fmt,
    fs,
    path::{
        Path,
        PathBuf,
    },
};

use bunsen_fdl_base::ValueNode;
use bunsen_fdl_templates::{
    DefinitionEnvironment,
    DocKey,
    DocNode,
    DocNodeValue,
    DocProblem,
    DocProblems,
    InterfaceEntry,
    RowContractTemplateDoc,
    RowProcessFlowContractTemplateDoc,
    RowTransactionContractTemplateDoc,
    TemplateValues,
    WriteDoc,
    interface,
    read_template,
    read_yaml_tree,
    template_signature,
    template_to_doc,
    template_validity,
    testing::StandInDefinitionJudge,
    unbound,
};

/// The repository root: every `file` input is a path from it.
pub fn repository_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

/// A case file's or a case's problem: the corpus is malformed, not the
/// implementation.
#[derive(Debug, Clone, PartialEq)]
pub struct CorpusError(pub String);

impl fmt::Display for CorpusError {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "malformed corpus: {}", self.0)
    }
}

impl std::error::Error for CorpusError {}

fn corpus_error(message: impl Into<String>) -> CorpusError {
    CorpusError(message.into())
}

/// Each operation, and the keys its case takes beside `id`, `why`,
/// `operation` and `result_equals`: required, then optional.
const OPERATIONS: &[(&str, &[&str], &[&str])] = &[
    ("parse_template", &["input"], &["concept"]),
    ("template_validity", &["template"], &["env"]),
    ("template_to_doc", &["template"], &["values", "env"]),
    ("interface", &["template"], &[]),
    ("unbound", &["template"], &[]),
    ("template_signature", &["template"], &[]),
    ("doc_to_ir", &["document"], &["concept"]),
    ("apply", &["row", "transaction"], &[]),
    ("append", &["flow", "transaction"], &["rules"]),
    ("assemble", &["flow"], &["rules"]),
    ("validate", &["flow", "mode"], &[]),
];

/// The operations this runner skips, each with its reason.
pub const SKIPPED_OPERATIONS: &[(&str, &str)] = &[
    (
        "doc_to_ir",
        "no Rust doc_to_ir yet: the contracts crate's (field rules, the IR and ir_to_doc)",
    ),
    (
        "apply",
        "no Rust transaction semantics yet: the contracts crate's",
    ),
    ("append", "no Rust assembly yet: the contracts crate's"),
    ("assemble", "no Rust assembly yet: the contracts crate's"),
    (
        "validate",
        "no Rust flow validation yet: the contracts crate's",
    ),
];

const CASE_KEYS: &[&str] = &["id", "why", "operation", "result_equals"];

/// One case of a case file.
#[derive(Debug, Clone)]
pub struct Case {
    /// Its case file's name, without `.yaml`.
    pub file: String,
    /// Its id: also its expected file's name.
    pub id: String,
    /// Its operation.
    pub operation: String,
    /// The whole case, as written.
    pub body: DocNode,
}

/// A case file: its label and its cases, in order.
#[derive(Debug, Clone)]
pub struct CaseFile {
    /// Its name, without `.yaml`.
    pub name: String,
    /// Its label.
    pub label: String,
    /// Its cases.
    pub cases: Vec<Case>,
}

fn read_file(path: &Path) -> Result<DocNode, CorpusError> {
    let text =
        fs::read_to_string(path).map_err(|e| corpus_error(format!("{}: {e}", path.display())))?;
    read_yaml_tree(&text).map_err(|e| corpus_error(format!("{}: {e}", path.display())))
}

fn only_keys(
    node: &DocNode,
    allowed: &[&str],
    what: &str,
) -> Result<(), CorpusError> {
    let entries = node
        .entries()
        .ok_or_else(|| corpus_error(format!("{what} is not a map")))?;
    for (k, _) in entries {
        if !allowed.contains(&k.name.as_str()) {
            return Err(corpus_error(format!(
                "{what}: unknown key '{}'; expected one of {}",
                k.name,
                allowed.join(", ")
            )));
        }
    }
    Ok(())
}

fn is_case_id(id: &str) -> bool {
    let mut b = id.bytes();
    b.next().is_some_and(|c| c.is_ascii_lowercase())
        && b.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

/// Checks a case's form, and gives it as a [`Case`].
///
/// # Errors
///
/// A case with no `snake_case` id, an unknown operation, a key the operation
/// doesn't take, or a required argument missing.
pub fn read_case(
    file: &str,
    body: &DocNode,
) -> Result<Case, CorpusError> {
    let id = body
        .get("id")
        .and_then(DocNode::as_text)
        .filter(|id| is_case_id(id))
        .ok_or_else(|| corpus_error(format!("{file}: a case has an id, in snake_case")))?;
    let what = format!("{file}: case {id}");
    let operation = body
        .get("operation")
        .and_then(DocNode::as_text)
        .unwrap_or("");
    let Some((_, required, optional)) = OPERATIONS.iter().find(|(o, ..)| *o == operation) else {
        return Err(corpus_error(format!(
            "{what}: unknown operation '{operation}'"
        )));
    };
    let allowed: Vec<&str> = CASE_KEYS
        .iter()
        .chain(required.iter())
        .chain(optional.iter())
        .copied()
        .collect();
    only_keys(body, &allowed, &what)?;
    for k in *required {
        if body.get(k).is_none() {
            return Err(corpus_error(format!("{what}: {operation} needs '{k}'")));
        }
    }
    Ok(Case {
        file: file.to_string(),
        id: id.to_string(),
        operation: operation.to_string(),
        body: body.clone(),
    })
}

/// Every case file under `conformance/cases/`, by name, each case's form
/// checked.
///
/// # Errors
///
/// A case file that isn't `{label, cases}`, a malformed case, or an id used
/// twice in one file.
pub fn case_files(corpus: &Path) -> Result<Vec<CaseFile>, CorpusError> {
    let dir = corpus.join("cases");
    let mut names: Vec<String> = fs::read_dir(&dir)
        .map_err(|e| corpus_error(format!("{}: {e}", dir.display())))?
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter_map(|f| f.strip_suffix(".yaml").map(str::to_string))
        .collect();
    names.sort();
    names
        .into_iter()
        .map(|name| {
            let doc = read_file(&dir.join(format!("{name}.yaml")))?;
            only_keys(&doc, &["label", "cases"], &name)?;
            let label = doc
                .get("label")
                .and_then(DocNode::as_text)
                .ok_or_else(|| corpus_error(format!("{name}: a case file has a label")))?;
            let Some(DocNodeValue::List(items)) = doc.get("cases").map(|c| &c.value) else {
                return Err(corpus_error(format!(
                    "{name}: a case file has a list of cases"
                )));
            };
            let cases = items
                .iter()
                .map(|c| read_case(&name, c))
                .collect::<Result<Vec<_>, _>>()?;
            for (i, c) in cases.iter().enumerate() {
                if cases[..i].iter().any(|d| d.id == c.id) {
                    return Err(corpus_error(format!(
                        "{name}: the id {} is used twice",
                        c.id
                    )));
                }
            }
            Ok(CaseFile {
                name,
                label: label.to_string(),
                cases,
            })
        })
        .collect()
}

/// Where a case's expected result is: `expected/<case file>/<id>.yaml`.
pub fn expected_file(
    corpus: &Path,
    case: &Case,
) -> PathBuf {
    corpus
        .join("expected")
        .join(&case.file)
        .join(format!("{}.yaml", case.id))
}

// ── inputs ───────────────────────────────────────────────────────────────

/// A step of a path into a document: a key, or a list item.
#[derive(Debug, Clone, PartialEq)]
enum Step {
    Key(String),
    Item(usize),
}

/// A path into a document: keys joined by `.`, list items as `[i]`.
fn steps(path: &str) -> Result<Vec<Step>, CorpusError> {
    let mut out = vec![];
    for part in path.split('.') {
        let (key, rest) = part.split_at(part.find('[').unwrap_or(part.len()));
        if !key.is_empty() {
            out.push(Step::Key(key.to_string()));
        }
        let mut rest = rest;
        while !rest.is_empty() {
            let close = rest
                .find(']')
                .ok_or_else(|| corpus_error(format!("bad path {path}")))?;
            let i = rest[1..close]
                .parse()
                .map_err(|_| corpus_error(format!("bad path {path}")))?;
            out.push(Step::Item(i));
            rest = &rest[close + 1..];
        }
    }
    Ok(out)
}

fn child_mut<'n>(
    node: &'n mut DocNode,
    step: &Step,
) -> Option<&'n mut DocNode> {
    match (&mut node.value, step) {
        (DocNodeValue::Map(entries), Step::Key(k)) => entries
            .iter_mut()
            .find(|(e, _)| e.name == *k)
            .map(|(_, v)| v),
        (DocNodeValue::List(items), Step::Item(i)) => items.get_mut(*i),
        _ => None,
    }
}

fn at(
    root: &DocNode,
    path: &str,
) -> Result<DocNode, CorpusError> {
    let mut node = root.clone();
    for s in steps(path)? {
        node = child_mut(&mut node, &s)
            .ok_or_else(|| corpus_error(format!("no node at {path}")))?
            .clone();
    }
    Ok(node)
}

/// An edit, `{set: path, to: value}` or `{remove: path}`, made in place.
fn apply_edit(
    root: &mut DocNode,
    edit: &DocNode,
) -> Result<(), CorpusError> {
    only_keys(edit, &["set", "to", "remove"], "an edit")?;
    let (path, to) = match (edit.get("set"), edit.get("to"), edit.get("remove")) {
        (Some(p), Some(to), None) => (p, Some(to)),
        (None, None, Some(p)) => (p, None),
        _ => {
            return Err(corpus_error(
                "an edit is {set: path, to: value} or {remove: path}",
            ));
        }
    };
    let path = path
        .as_text()
        .ok_or_else(|| corpus_error("an edit's path is text"))?;
    let mut s = steps(path)?;
    let last = s
        .pop()
        .ok_or_else(|| corpus_error("an edit's path is empty"))?;
    let mut holder = &mut *root;
    for step in &s {
        holder =
            child_mut(holder, step).ok_or_else(|| corpus_error(format!("no node at {path}")))?;
    }
    match (&mut holder.value, last, to) {
        (DocNodeValue::Map(entries), Step::Key(k), Some(to)) => {
            match entries.iter_mut().find(|(e, _)| e.name == k) {
                Some((_, v)) => *v = to.clone(),
                None => entries.push((
                    DocKey {
                        name: k,
                        source: None,
                    },
                    to.clone(),
                )),
            }
        }
        (DocNodeValue::Map(entries), Step::Key(k), None) => {
            let before = entries.len();
            entries.retain(|(e, _)| e.name != k);
            if entries.len() == before {
                return Err(corpus_error(format!("no node at {path}")));
            }
        }
        (DocNodeValue::List(items), Step::Item(i), Some(to)) if i < items.len() => {
            items[i] = to.clone()
        }
        (DocNodeValue::List(items), Step::Item(i), None) if i < items.len() => {
            items.remove(i);
        }
        _ => return Err(corpus_error(format!("no map or list holds {path}"))),
    }
    Ok(())
}

/// An input, read: its YAML text, when it is given as text (a `text`, or a
/// whole `file`), and its document.
#[derive(Debug, Clone)]
pub struct Input {
    /// The text, for an input given as text.
    pub text: Option<String>,
    /// The document; `Err` with the text's problems when the text isn't
    /// YAML fdl reads.
    pub doc: Result<DocNode, DocProblems>,
}

/// The result of an earlier, accepted case of the same file, by id.
pub type ResultOf<'a> = dyn Fn(&str) -> Result<DocNode, CorpusError> + 'a;

/// An input: `{text}`, `{file, key?, edits?}`, `{inline, edits?}` or
/// `{result_of, key?, edits?}`.
///
/// # Errors
///
/// An input of no form the README gives, a file that can't be read, or a
/// key or edit that names no node.
pub fn read_input(
    x: &DocNode,
    result_of: &ResultOf<'_>,
) -> Result<Input, CorpusError> {
    only_keys(
        x,
        &["text", "file", "inline", "result_of", "key", "edits"],
        "an input",
    )?;
    let sources: Vec<&str> = ["text", "file", "inline", "result_of"]
        .into_iter()
        .filter(|k| x.get(k).is_some())
        .collect();
    if sources.len() != 1 {
        return Err(corpus_error(
            "an input has one of text, file, inline and result_of",
        ));
    }
    if let Some(t) = x.get("text") {
        let text = t
            .as_text()
            .filter(|_| x.get("key").is_none() && x.get("edits").is_none())
            .ok_or_else(|| corpus_error("a text input is {text}"))?;
        return Ok(Input {
            text: Some(text.to_string()),
            doc: read_yaml_tree(text),
        });
    }
    let edits: &[DocNode] = match x.get("edits").map(|e| &e.value) {
        None => &[],
        Some(DocNodeValue::List(items)) => items,
        Some(_) => return Err(corpus_error("edits is a list")),
    };
    let key = x.get("key").map(|k| {
        k.as_text()
            .map(str::to_string)
            .ok_or_else(|| corpus_error("a key is text"))
    });
    let key = key.transpose()?;
    let mut text = None;
    let mut doc = if let Some(f) = x.get("file") {
        let f = f
            .as_text()
            .ok_or_else(|| corpus_error("a file is a path"))?;
        let path = repository_root().join(f);
        let t = fs::read_to_string(&path).map_err(|e| corpus_error(format!("{f}: {e}")))?;
        let doc = read_yaml_tree(&t);
        if key.is_none() && edits.is_empty() {
            return Ok(Input { text: Some(t), doc });
        }
        text = Some(t);
        doc.map_err(|e| corpus_error(format!("{f}: {e}")))?
    } else if let Some(i) = x.get("inline") {
        if key.is_some() {
            return Err(corpus_error("an inline input has no key"));
        }
        i.clone()
    } else {
        let id = x
            .get("result_of")
            .and_then(DocNode::as_text)
            .ok_or_else(|| corpus_error("result_of names a case"))?;
        result_of(id)?
    };
    let _ = text;
    if let Some(k) = &key {
        doc = at(&doc, k)?;
    }
    for e in edits {
        apply_edit(&mut doc, e)?;
    }
    Ok(Input {
        text: None,
        doc: Ok(doc),
    })
}

// ── outcomes ─────────────────────────────────────────────────────────────

/// A document problem as the corpus compares it: path, code, related paths.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct ProblemEntry {
    /// The path, as the book writes paths (`(root)` for the whole text).
    pub path: String,
    /// The code.
    pub code: String,
    /// The related paths, in their order.
    pub related: Vec<String>,
}

impl fmt::Display for ProblemEntry {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{} {}", self.path, self.code)?;
        if !self.related.is_empty() {
            write!(f, " (related: {})", self.related.join(", "))?;
        }
        Ok(())
    }
}

/// A case's outcome, in the corpus's form.
#[derive(Debug, Clone)]
pub struct Outcome {
    /// `accepted`, `refused` or `invalid`.
    pub outcome: String,
    /// The result, if one is given.
    pub result: Option<ValueNode>,
    /// The problems, each once, sorted.
    pub problems: Vec<ProblemEntry>,
}

fn entries(problems: &[DocProblem]) -> Vec<ProblemEntry> {
    let mut out: Vec<ProblemEntry> = problems
        .iter()
        .map(|p| ProblemEntry {
            path: p.path.to_string(),
            code: p.code.name().to_string(),
            related: p.related.iter().map(|r| r.to_string()).collect(),
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

fn accepted(result: Option<ValueNode>) -> Outcome {
    Outcome {
        outcome: "accepted".into(),
        result,
        problems: vec![],
    }
}

fn refused(problems: &[DocProblem]) -> Outcome {
    Outcome {
        outcome: "refused".into(),
        result: None,
        problems: entries(problems),
    }
}

/// An expected file, read: its outcome, result and problems.
///
/// # Errors
///
/// A file that can't be read, or isn't `{outcome, result?, problems?}`
/// with problems `{path, code, related?}`.
pub fn read_expected(path: &Path) -> Result<Outcome, CorpusError> {
    let doc = read_file(path)?;
    only_keys(
        &doc,
        &["outcome", "result", "problems"],
        &path.display().to_string(),
    )?;
    let outcome = doc
        .get("outcome")
        .and_then(DocNode::as_text)
        .ok_or_else(|| corpus_error(format!("{}: no outcome", path.display())))?;
    let mut problems = vec![];
    if let Some(DocNodeValue::List(items)) = doc.get("problems").map(|p| &p.value) {
        for p in items {
            let text = |k: &str| p.get(k).and_then(DocNode::as_text).map(str::to_string);
            let (Some(path), Some(code)) = (text("path"), text("code")) else {
                return Err(corpus_error(format!(
                    "{}: a document problem is {{path, code, related?}}",
                    path.display()
                )));
            };
            let related = match p.get("related").map(|r| &r.value) {
                Some(DocNodeValue::List(rs)) => rs
                    .iter()
                    .filter_map(|r| r.as_text().map(str::to_string))
                    .collect(),
                _ => vec![],
            };
            problems.push(ProblemEntry {
                path,
                code,
                related,
            });
        }
    }
    problems.sort();
    problems.dedup();
    Ok(Outcome {
        outcome: outcome.to_string(),
        result: doc.get("result").map(DocNode::to_value_node),
        problems,
    })
}

fn entry_doc(e: &InterfaceEntry) -> ValueNode {
    let mut out = vec![
        ("name".to_string(), DocNode::text(&e.name)),
        ("kind".to_string(), DocNode::text(e.kind.name())),
    ];
    if let Some(d) = &e.description {
        out.push(("description".to_string(), DocNode::text(d)));
    }
    if let Some(b) = &e.bound {
        out.push(("bound".to_string(), b.clone()));
    }
    if let Some(v) = &e.value {
        out.push(("value".to_string(), v.clone()));
    }
    DocNode::map(out).to_value_node()
}

/// The environment a case gives, and the problems reading it found.
fn environment(case: &Case) -> (Option<DefinitionEnvironment>, Vec<DocProblem>) {
    match case.body.get("env") {
        None => (None, vec![]),
        Some(node) => {
            let (env, problems) = DefinitionEnvironment::read(node);
            (Some(env), problems)
        }
    }
}

type Flow = RowProcessFlowContractTemplateDoc;

/// Runs a case of an operation the runner implements, and gives its outcome.
///
/// # Errors
///
/// A malformed input or argument: the corpus's mistake.
pub fn run(
    case: &Case,
    result_of: &ResultOf<'_>,
) -> Result<Outcome, CorpusError> {
    let judge = &StandInDefinitionJudge;
    let input = |k: &str| read_input(case.body.get(k).expect("a required key"), result_of);
    let document =
        |k: &str| -> Result<Result<DocNode, DocProblems>, CorpusError> { Ok(input(k)?.doc) };
    Ok(match case.operation.as_str() {
        "parse_template" => {
            let doc = match document("input")? {
                Ok(doc) => doc,
                Err(e) => return Ok(refused(e.problems())),
            };
            let concept = case
                .body
                .get("concept")
                .map(|c| c.as_text().unwrap_or(""))
                .unwrap_or("row_process_flow_contract");
            let read = match concept {
                "row_process_flow_contract" => read_template::<Flow>(&doc).map(|_| ()),
                "row_transaction_contract" => {
                    read_template::<RowTransactionContractTemplateDoc>(&doc).map(|_| ())
                }
                "row_contract" => read_template::<RowContractTemplateDoc>(&doc).map(|_| ()),
                other => return Err(corpus_error(format!("unknown concept '{other}'"))),
            };
            match read {
                Ok(()) => accepted(Some(doc.to_value_node())),
                Err(e) => refused(e.problems()),
            }
        }
        "template_validity" | "template_to_doc" => {
            let doc = document("template")?.map_err(|e| corpus_error(e.to_string()))?;
            let (env, mut problems) = environment(case);
            let outcome = if case.operation == "template_validity" {
                template_validity::<Flow>(&doc, env.as_ref(), judge).map(|()| None)
            } else {
                let mut values = TemplateValues::new();
                if let Some(v) = case.body.get("values") {
                    let entries = v.entries().ok_or_else(|| corpus_error("values is a map"))?;
                    for (k, x) in entries {
                        values = values.with(k.name.clone(), x.clone());
                    }
                }
                template_to_doc::<Flow>(&doc, &values, env.as_ref(), judge)
                    .map(|d| Some(d.write_doc().to_value_node()))
            };
            match outcome {
                Ok(result) if problems.is_empty() => accepted(result),
                Ok(_) => refused(&problems),
                Err(e) => {
                    problems.extend(e.into_problems());
                    refused(&problems)
                }
            }
        }
        "interface" | "unbound" => {
            let doc = document("template")?.map_err(|e| corpus_error(e.to_string()))?;
            let query = if case.operation == "unbound" {
                unbound::<Flow>
            } else {
                interface::<Flow>
            };
            match query(&doc, None, judge) {
                Ok(entries) => accepted(Some(ValueNode::List(
                    entries.iter().map(entry_doc).collect(),
                ))),
                Err(e) => refused(e.problems()),
            }
        }
        "template_signature" => {
            let doc = document("template")?.map_err(|e| corpus_error(e.to_string()))?;
            match template_signature(&doc, None, judge) {
                Ok(s) => accepted(Some(s.write_doc().to_value_node())),
                Err(e) => refused(e.problems()),
            }
        }
        other => return Err(corpus_error(format!("the runner doesn't run {other}"))),
    })
}

/// How a case's outcome differs from its expected file, if it does.
pub fn compare(
    got: &Outcome,
    want: &Outcome,
) -> Option<String> {
    let mut why = vec![];
    if got.outcome != want.outcome {
        why.push(format!(
            "outcome {} where {} is expected",
            got.outcome, want.outcome
        ));
    }
    if got.result != want.result {
        why.push(format!(
            "result\n      got  {:?}\n      want {:?}",
            got.result, want.result
        ));
    }
    if got.problems != want.problems {
        let missing: Vec<String> = want
            .problems
            .iter()
            .filter(|p| !got.problems.contains(p))
            .map(|p| p.to_string())
            .collect();
        let extra: Vec<String> = got
            .problems
            .iter()
            .filter(|p| !want.problems.contains(p))
            .map(|p| p.to_string())
            .collect();
        why.push(format!(
            "problems: missing [{}], extra [{}]",
            missing.join("; "),
            extra.join("; ")
        ));
    }
    (!why.is_empty()).then(|| why.join("\n    "))
}

/// The `result` of the case `id` of `file`, from its expected file: what an
/// input `{result_of: id}` reads.
///
/// # Errors
///
/// No such case, an expected file that can't be read, or one with no result.
pub fn earlier_result(
    corpus: &Path,
    file: &CaseFile,
    id: &str,
) -> Result<DocNode, CorpusError> {
    let case = file
        .cases
        .iter()
        .find(|c| c.id == id)
        .ok_or_else(|| corpus_error(format!("result_of names no case {id}")))?;
    let doc = read_file(&expected_file(corpus, case))?;
    doc.get("result")
        .cloned()
        .ok_or_else(|| corpus_error(format!("{id} has no result")))
}

/// A run of the whole corpus: what ran, what passed, what was skipped, and
/// every failure.
#[derive(Debug, Default)]
pub struct CorpusRun {
    /// Cases run, by operation.
    pub ran: BTreeMap<String, usize>,
    /// Cases passed, by operation.
    pub passed: BTreeMap<String, usize>,
    /// Cases skipped, by operation.
    pub skipped: BTreeMap<String, usize>,
    /// Each failure: the case, and how it differs.
    pub failures: Vec<String>,
}

impl fmt::Display for CorpusRun {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        let total = |m: &BTreeMap<String, usize>| m.values().sum::<usize>();
        writeln!(
            f,
            "conformance (Rust): {} run, {} passed, {} failed, {} skipped",
            total(&self.ran),
            total(&self.passed),
            self.failures.len(),
            total(&self.skipped)
        )?;
        for (op, n) in &self.ran {
            writeln!(
                f,
                "  ran     {op}: {n} ({} passed)",
                self.passed.get(op).copied().unwrap_or(0)
            )?;
        }
        for (op, n) in &self.skipped {
            let why = SKIPPED_OPERATIONS
                .iter()
                .find(|(o, _)| o == op)
                .map_or("", |(_, w)| *w);
            writeln!(f, "  skipped {op}: {n} ({why})")?;
        }
        for fail in &self.failures {
            writeln!(f, "  FAILED {fail}")?;
        }
        Ok(())
    }
}

/// Runs every case of the corpus at `corpus`.
///
/// # Errors
///
/// The corpus is malformed: a case file, a case, an input, or an expected
/// file the README doesn't describe, or an expected file no case has.
pub fn run_corpus(corpus: &Path) -> Result<CorpusRun, CorpusError> {
    let mut out = CorpusRun::default();
    let files = case_files(corpus)?;
    for file in &files {
        let result_of = |id: &str| earlier_result(corpus, file, id);
        for case in &file.cases {
            let op = case.operation.clone();
            if SKIPPED_OPERATIONS.iter().any(|(o, _)| *o == op) {
                *out.skipped.entry(op).or_default() += 1;
                continue;
            }
            *out.ran.entry(op.clone()).or_default() += 1;
            let want = read_expected(&expected_file(corpus, case))?;
            let got = run(case, &result_of)?;
            let mut why = compare(&got, &want);
            if why.is_none()
                && let Some(claim) = case.body.get("result_equals")
            {
                let claim = read_input(claim, &result_of)?
                    .doc
                    .map_err(|e| corpus_error(e.to_string()))?;
                if got.result != Some(claim.to_value_node()) {
                    why = Some("the result isn't what result_equals states".into());
                }
            }
            match why {
                None => *out.passed.entry(op).or_default() += 1,
                Some(why) => out
                    .failures
                    .push(format!("{}/{} ({op}):\n    {why}", case.file, case.id)),
            }
        }
    }
    orphans(corpus, &files)?;
    Ok(out)
}

/// Every expected file is a case's.
fn orphans(
    corpus: &Path,
    files: &[CaseFile],
) -> Result<(), CorpusError> {
    let dir = corpus.join("expected");
    for d in fs::read_dir(&dir).map_err(|e| corpus_error(e.to_string()))? {
        let d = d.map_err(|e| corpus_error(e.to_string()))?;
        let name = d.file_name().to_string_lossy().to_string();
        let file = files.iter().find(|f| f.name == name);
        for e in fs::read_dir(d.path()).map_err(|e| corpus_error(e.to_string()))? {
            let e = e.map_err(|e| corpus_error(e.to_string()))?;
            let id = e
                .file_name()
                .to_string_lossy()
                .trim_end_matches(".yaml")
                .to_string();
            if !file.is_some_and(|f| f.cases.iter().any(|c| c.id == id)) {
                return Err(corpus_error(format!(
                    "expected/{name}/{id}.yaml is no case's"
                )));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn corpus() -> PathBuf {
        repository_root().join("conformance")
    }

    fn node(text: &str) -> DocNode {
        read_yaml_tree(text).unwrap()
    }

    fn no_results(_: &str) -> Result<DocNode, CorpusError> {
        Err(corpus_error("no results here"))
    }

    /// Every case of the corpus: those of the template operations run and
    /// agree with their expected files; the others are skipped, counted, and
    /// printed with their reasons.
    #[test]
    fn the_corpus_agrees() {
        let run = run_corpus(&corpus()).unwrap_or_else(|e| panic!("{e}"));
        println!("{run}");
        assert!(run.failures.is_empty(), "{run}");
        for (op, ..) in OPERATIONS {
            let skipped = SKIPPED_OPERATIONS.iter().any(|(o, _)| o == op);
            let counted = if skipped { &run.skipped } else { &run.ran };
            assert!(counted.get(*op).is_some_and(|n| *n > 0), "{op} has cases");
        }
    }

    #[test]
    fn a_malformed_case_is_the_corpus_s_mistake() {
        assert!(read_case("f", &node("{operation: interface, template: {inline: {}}}")).is_err());
        assert!(
            read_case(
                "f",
                &node("{id: Bad, operation: interface, template: {inline: {}}}")
            )
            .is_err()
        );
        assert!(read_case("f", &node("{id: a, operation: frobnicate}")).is_err());
        assert!(read_case("f", &node("{id: a, operation: interface}")).is_err());
        assert!(
            read_case(
                "f",
                &node("{id: a, operation: interface, template: {inline: {}}, extra: 1}")
            )
            .is_err()
        );
        let c = read_case(
            "f",
            &node("{id: a, operation: interface, template: {inline: {}}}"),
        )
        .unwrap();
        assert_eq!(c.operation, "interface");
    }

    #[test]
    fn inputs_and_edits() {
        let i = read_input(
            &node("{inline: {a: {b: [1, 2]}}, edits: [{set: 'a.b[0]', to: 3}, {remove: 'a.b[1]'}, {set: c, to: x}]}"),
            &no_results,
        )
        .unwrap();
        assert_eq!(
            i.doc.unwrap().to_value_node(),
            node("{a: {b: [3]}, c: x}").to_value_node()
        );
        let t = read_input(&node("{text: 'a: 1'}"), &no_results).unwrap();
        assert_eq!(t.text.as_deref(), Some("a: 1"));
        let r = read_input(&node("{result_of: x, key: a}"), &|_| Ok(node("{a: 2}"))).unwrap();
        assert_eq!(r.doc.unwrap().to_value_node(), ValueNode::Number(2.0));
        assert!(read_input(&node("{inline: {}, key: a}"), &no_results).is_err());
        assert!(read_input(&node("{inline: {}, text: x}"), &no_results).is_err());
        assert!(read_input(&node("{inline: {a: 1}, edits: [{remove: b}]}"), &no_results).is_err());
        assert!(read_input(&node("{result_of: x}"), &no_results).is_err());
        assert_eq!(
            steps("stages[0].op[1][2]").unwrap(),
            [
                Step::Key("stages".into()),
                Step::Item(0),
                Step::Key("op".into()),
                Step::Item(1),
                Step::Item(2)
            ]
        );
    }

    #[test]
    fn an_earlier_result_is_read_from_its_expected_file() {
        let files = case_files(&corpus()).unwrap();
        let file = files.iter().find(|f| f.name == "templates").unwrap();
        let accepted = file
            .cases
            .iter()
            .find(|c| c.operation == "template_to_doc")
            .unwrap();
        let result = earlier_result(&corpus(), file, &accepted.id).unwrap();
        assert!(result.get("stages").is_some(), "{result:?}");
        assert!(earlier_result(&corpus(), file, "no_such_case").is_err());
        let refused = file
            .cases
            .iter()
            .find(|c| c.id == "a_body_malformed_outside_any_definition")
            .unwrap();
        assert!(earlier_result(&corpus(), file, &refused.id).is_err());
    }

    #[test]
    fn outcomes_compare_by_structure() {
        let want = Outcome {
            outcome: "refused".into(),
            result: None,
            problems: vec![ProblemEntry {
                path: "a".into(),
                code: "wrong_kind".into(),
                related: vec![],
            }],
        };
        assert_eq!(compare(&want, &want), None);
        let got = accepted(Some(ValueNode::Null));
        let why = compare(&got, &want).unwrap();
        assert!(why.contains("outcome accepted"));
        assert!(why.contains("missing [a wrong_kind]"));
        assert!(corpus_error("x").to_string().contains("malformed corpus"));
    }
}
