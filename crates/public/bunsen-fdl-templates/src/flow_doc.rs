//! Transactions, flows and signatures.

use bunsen_fdl_base::RowName;
use derive_where::derive_where;
use indexmap::IndexMap;

use crate::{
    ConfigValue,
    DocForm,
    DocNode,
    DocNodeValue,
    DocPart,
    DocPath,
    DocProblemCode,
    DocReader,
    MapFields,
    PlainForm,
    ReadDoc,
    RowContractDocOf,
    WriteDoc,
    doc_form::{
        keys_with_definitions,
        put,
        read_definitions_field,
        write_definitions_field,
    },
    row_contract_doc::read_bound_name,
};

/// Whether `text` is a marked path: `Name`s joined by `.`, each optionally
/// ending in `?` (`a?.b`).
///
/// Where a mark may stand (an out path's last link only, a namespace key's
/// none) is a field rule, `doc_to_ir`'s.
pub fn is_marked_path(text: &str) -> bool {
    text.split('.')
        .all(|link| RowName::is_identifier(link.strip_suffix('?').unwrap_or(link)))
}

/// An entry of `select`, `take` or `project`: an outer path, or the entries
/// of a namespace its key constructs.
#[derive(Debug, Clone, PartialEq)]
pub enum OutPathsDoc {
    /// The outer path, a marked path.
    Path(String),
    /// A namespace's own entries.
    Namespace(IndexMap<String, OutPathsDoc>),
}

const BAD_PATH: &str = "expected a path: Names (ASCII identifiers) joined by '.', each marked name? if it may be absent";

fn read_marked_path(
    node: &DocNode,
    path: &DocPath,
    reader: &mut DocReader,
) -> Option<String> {
    match node.as_text() {
        Some(t) if is_marked_path(t) => Some(t.to_string()),
        _ => {
            reader.refuse(Some(node), path, DocProblemCode::BadPath, BAD_PATH);
            None
        }
    }
}

fn read_key_path(
    key: &str,
    node: &DocNode,
    path: &DocPath,
    reader: &mut DocReader,
) -> bool {
    let ok = is_marked_path(key);
    if !ok {
        reader.refuse(Some(node), path, DocProblemCode::BadPath, BAD_PATH);
    }
    ok
}

impl OutPathsDoc {
    fn read_map(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<IndexMap<String, OutPathsDoc>> {
        let entries = reader.entries(
            node,
            path,
            "a map, out path: source path, or out path: {a namespace's entries}",
        )?;
        let mut out = IndexMap::new();
        for (k, v) in entries {
            let p = path.key(&k.name);
            if !read_key_path(&k.name, v, &p, reader) {
                continue;
            }
            let entry = match &v.value {
                DocNodeValue::Map(_) => Self::read_map(v, &p, reader).map(Self::Namespace),
                _ => read_marked_path(v, &p, reader).map(Self::Path),
            };
            if let Some(e) = entry {
                out.insert(k.name.clone(), e);
            }
        }
        Some(out)
    }

    fn write_map(map: &IndexMap<String, OutPathsDoc>) -> DocNode {
        DocNode::map(map.iter().map(|(k, v)| {
            (
                k.clone(),
                match v {
                    Self::Path(p) => DocNode::text(p),
                    Self::Namespace(m) => Self::write_map(m),
                },
            )
        }))
    }
}

fn read_bindings(
    node: &DocNode,
    path: &DocPath,
    reader: &mut DocReader,
) -> Option<IndexMap<String, String>> {
    let entries = reader.entries(node, path, "a map, target: source")?;
    let mut out = IndexMap::new();
    for (k, v) in entries {
        let p = path.key(&k.name);
        let key = read_key_path(&k.name, v, &p, reader);
        let value = read_marked_path(v, &p, reader);
        if let (true, Some(value)) = (key, value) {
            out.insert(k.name.clone(), value);
        }
    }
    Some(out)
}

fn write_bindings(map: &IndexMap<String, String>) -> DocNode {
    DocNode::map(map.iter().map(|(k, v)| (k.clone(), DocNode::text(v))))
}

/// A written `RowTransactionContract`, in form `F`, its action flattened
/// beside `label` and `description`.
///
/// `take` is kept as written: it is shorthand for a `select` and a `drop` of
/// the same paths, which `doc_to_ir` expands.
#[derive_where(Debug, Clone, PartialEq)]
pub struct RowTransactionContractDocOf<F: DocForm> {
    /// A one-line label.
    pub label: Option<String>,
    /// Markdown.
    pub description: Option<String>,
    /// `$definitions`, for this stage and everything inside it.
    pub definitions: F::Definitions,
    /// Op path ← outer path.
    pub select: Option<IndexMap<String, OutPathsDoc>>,
    /// Op path ← outer path, each outer path also dropped.
    pub take: Option<IndexMap<String, OutPathsDoc>>,
    /// Paths released.
    pub drop: Option<Vec<String>>,
    /// Outer path ← op path.
    pub write: Option<IndexMap<String, String>>,
    /// Outer path ← op path.
    pub update: Option<IndexMap<String, String>>,
    /// The op.
    pub op: Option<RowTransactionOpDocOf<F>>,
    /// Out path ← outer path: a `Project` action's keys.
    pub project: Option<IndexMap<String, OutPathsDoc>>,
    /// With `project`: carry the columns it neither reads nor names.
    pub carry: Option<bool>,
}

/// A written `RowTransactionContract`.
pub type RowTransactionContractDoc = RowTransactionContractDocOf<PlainForm>;

/// A written `RowTransactionOp`, in form `F`.
#[derive_where(Debug, Clone, PartialEq)]
pub struct RowTransactionOpDocOf<F: DocForm> {
    /// The bound process's name.
    pub process: Option<String>,
    /// The process's parameters.
    pub config: Option<F::Slot<ConfigValue>>,
    /// Omitted: the empty closed row.
    pub accepts: Option<F::Slot<RowContractDocOf<F>>>,
    /// Omitted: the empty closed row.
    pub yields: Option<F::Slot<RowContractDocOf<F>>>,
}

/// A written `RowTransactionOp`.
pub type RowTransactionOpDoc = RowTransactionOpDocOf<PlainForm>;

/// A written `RowProcessFlowContract`, in form `F`.
#[derive_where(Debug, Clone, PartialEq)]
pub struct RowProcessFlowContractDocOf<F: DocForm> {
    /// A one-line label.
    pub label: Option<String>,
    /// Markdown.
    pub description: Option<String>,
    /// `$definitions`: at the root, the template's interface and its private
    /// definitions.
    pub definitions: F::Definitions,
    /// Omitted: the empty closed row.
    pub accepts: Option<F::Slot<RowContractDocOf<F>>>,
    /// Omitted: the empty closed row.
    pub yields: Option<F::Slot<RowContractDocOf<F>>>,
    /// Omitted: none.
    pub stages: Option<Vec<RowTransactionContractDocOf<F>>>,
}

/// A written `RowProcessFlowContract`.
pub type RowProcessFlowContractDoc = RowProcessFlowContractDocOf<PlainForm>;

/// A written `RowProcessSignature`, in form `F`: a flow without `stages`.
#[derive_where(Debug, Clone, PartialEq)]
pub struct RowProcessSignatureDocOf<F: DocForm> {
    /// A one-line label.
    pub label: Option<String>,
    /// Markdown.
    pub description: Option<String>,
    /// `$definitions`.
    pub definitions: F::Definitions,
    /// Omitted: the empty closed row.
    pub accepts: Option<F::Slot<RowContractDocOf<F>>>,
    /// Omitted: the empty closed row.
    pub yields: Option<F::Slot<RowContractDocOf<F>>>,
}

/// A written `RowProcessSignature`.
pub type RowProcessSignatureDoc = RowProcessSignatureDocOf<PlainForm>;

fn text_field(
    fields: &MapFields<'_>,
    key: &str,
    path: &DocPath,
    reader: &mut DocReader,
) -> Option<String> {
    fields.get(key).and_then(|n| reader.text(n, &path.key(key)))
}

fn row_slot<F: DocForm>(
    fields: &MapFields<'_>,
    key: &str,
    path: &DocPath,
    reader: &mut DocReader,
) -> Option<F::Slot<RowContractDocOf<F>>> {
    fields
        .get(key)
        .and_then(|n| F::read_slot::<RowContractDocOf<F>>(n, &path.key(key), reader))
}

impl<F: DocForm> ReadDoc for RowTransactionOpDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        if node.is_null() {
            return Some(Self {
                process: None,
                config: None,
                accepts: None,
                yields: None,
            });
        }
        let fields = reader.map(
            node,
            path,
            &["process", "config", "accepts", "yields"],
            "an op {process?, config?, accepts?, yields?}",
        )?;
        let process = fields
            .get("process")
            .and_then(|n| read_bound_name(n, &path.key("process"), reader, "process"));
        Some(Self {
            process,
            config: fields
                .get("config")
                .and_then(|n| F::read_slot::<ConfigValue>(n, &path.key("config"), reader)),
            accepts: row_slot::<F>(&fields, "accepts", path, reader),
            yields: row_slot::<F>(&fields, "yields", path, reader),
        })
    }
}

impl<F: DocForm> WriteDoc for RowTransactionOpDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![];
        put(&mut out, "process", &self.process, |s| DocNode::text(s));
        put(&mut out, "config", &self.config, |c| F::write_slot(c));
        put(&mut out, "accepts", &self.accepts, |r| F::write_slot(r));
        put(&mut out, "yields", &self.yields, |r| F::write_slot(r));
        DocNode::map(out)
    }
}

impl<F: DocForm> DocPart for RowTransactionOpDocOf<F> {}

impl<F: DocForm> ReadDoc for RowTransactionContractDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let keys = keys_with_definitions::<F>(&[
            "label",
            "description",
            "select",
            "take",
            "drop",
            "write",
            "update",
            "op",
            "project",
            "carry",
        ]);
        let fields = reader.map(
            node,
            path,
            &keys,
            "a transaction {select?, take?, drop?, write?, update?, op?} or {project, carry?}",
        )?;
        let definitions = read_definitions_field::<F>(&fields, path, reader);
        let label = text_field(&fields, "label", path, reader);
        let description = text_field(&fields, "description", path, reader);
        let out_paths = |key: &str, reader: &mut DocReader| {
            fields
                .given(key)
                .and_then(|n| OutPathsDoc::read_map(n, &path.key(key), reader))
        };
        let select = out_paths("select", reader);
        let take = out_paths("take", reader);
        let project = out_paths("project", reader);
        let drop = fields.given("drop").and_then(|n| {
            let p = path.key("drop");
            let items = reader.list(n, &p, "a list of paths")?;
            Some(
                items
                    .iter()
                    .enumerate()
                    .filter_map(|(i, x)| read_marked_path(x, &p.index(i), reader))
                    .collect(),
            )
        });
        let write = fields
            .given("write")
            .and_then(|n| read_bindings(n, &path.key("write"), reader));
        let update = fields
            .given("update")
            .and_then(|n| read_bindings(n, &path.key("update"), reader));
        let op = fields
            .get("op")
            .and_then(|n| RowTransactionOpDocOf::<F>::read_doc(n, &path.key("op"), reader));
        let carry = fields
            .get("carry")
            .and_then(|n| reader.bool(n, &path.key("carry")));
        Some(Self {
            label,
            description,
            definitions,
            select,
            take,
            drop,
            write,
            update,
            op,
            project,
            carry,
        })
    }
}

impl<F: DocForm> WriteDoc for RowTransactionContractDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![];
        put(&mut out, "label", &self.label, |s| DocNode::text(s));
        put(&mut out, "description", &self.description, |s| {
            DocNode::text(s)
        });
        write_definitions_field::<F>(&mut out, &self.definitions);
        put(&mut out, "select", &self.select, OutPathsDoc::write_map);
        put(&mut out, "take", &self.take, OutPathsDoc::write_map);
        put(&mut out, "drop", &self.drop, |d| {
            DocNode::list(d.iter().map(DocNode::text))
        });
        put(&mut out, "write", &self.write, write_bindings);
        put(&mut out, "update", &self.update, write_bindings);
        put(&mut out, "op", &self.op, WriteDoc::write_doc);
        put(&mut out, "project", &self.project, OutPathsDoc::write_map);
        put(&mut out, "carry", &self.carry, |b| DocNode::bool(*b));
        DocNode::map(out)
    }
}

impl<F: DocForm> DocPart for RowTransactionContractDocOf<F> {}

impl<F: DocForm> ReadDoc for RowProcessFlowContractDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let keys =
            keys_with_definitions::<F>(&["label", "description", "accepts", "yields", "stages"]);
        let fields = reader.map(
            node,
            path,
            &keys,
            "a flow {label?, description?, accepts?, yields?, stages?}",
        )?;
        let definitions = read_definitions_field::<F>(&fields, path, reader);
        let stages = fields.given("stages").and_then(|n| {
            let sp = path.key("stages");
            let items = reader.list(n, &sp, "a list of transactions")?;
            let mut out = Vec::with_capacity(items.len());
            let mut ok = true;
            for (i, t) in items.iter().enumerate() {
                match RowTransactionContractDocOf::<F>::read_doc(t, &sp.index(i), reader) {
                    Some(t) => out.push(t),
                    None => ok = false,
                }
            }
            ok.then_some(out)
        });
        Some(Self {
            label: text_field(&fields, "label", path, reader),
            description: text_field(&fields, "description", path, reader),
            definitions,
            accepts: row_slot::<F>(&fields, "accepts", path, reader),
            yields: row_slot::<F>(&fields, "yields", path, reader),
            stages,
        })
    }
}

impl<F: DocForm> WriteDoc for RowProcessFlowContractDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![];
        put(&mut out, "label", &self.label, |s| DocNode::text(s));
        put(&mut out, "description", &self.description, |s| {
            DocNode::text(s)
        });
        write_definitions_field::<F>(&mut out, &self.definitions);
        put(&mut out, "accepts", &self.accepts, |r| F::write_slot(r));
        put(&mut out, "yields", &self.yields, |r| F::write_slot(r));
        put(&mut out, "stages", &self.stages, |s| {
            DocNode::list(s.iter().map(WriteDoc::write_doc))
        });
        DocNode::map(out)
    }
}

impl<F: DocForm> DocPart for RowProcessFlowContractDocOf<F> {}

impl<F: DocForm> ReadDoc for RowProcessSignatureDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let keys = keys_with_definitions::<F>(&["label", "description", "accepts", "yields"]);
        let fields = reader.map(
            node,
            path,
            &keys,
            "a signature {label?, description?, accepts?, yields?}",
        )?;
        let definitions = read_definitions_field::<F>(&fields, path, reader);
        Some(Self {
            label: text_field(&fields, "label", path, reader),
            description: text_field(&fields, "description", path, reader),
            definitions,
            accepts: row_slot::<F>(&fields, "accepts", path, reader),
            yields: row_slot::<F>(&fields, "yields", path, reader),
        })
    }
}

impl<F: DocForm> WriteDoc for RowProcessSignatureDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![];
        put(&mut out, "label", &self.label, |s| DocNode::text(s));
        put(&mut out, "description", &self.description, |s| {
            DocNode::text(s)
        });
        write_definitions_field::<F>(&mut out, &self.definitions);
        put(&mut out, "accepts", &self.accepts, |r| F::write_slot(r));
        put(&mut out, "yields", &self.yields, |r| F::write_slot(r));
        DocNode::map(out)
    }
}

impl<F: DocForm> DocPart for RowProcessSignatureDocOf<F> {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_yaml_tree;

    fn read<T: ReadDoc>(text: &str) -> (Option<T>, Vec<(String, DocProblemCode)>) {
        let node = read_yaml_tree(text).unwrap();
        let mut r = DocReader::new();
        let doc = T::read_doc(&node, &DocPath::root(), &mut r);
        let problems = r
            .problems()
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect();
        (doc, problems)
    }

    fn at(
        path: &str,
        code: DocProblemCode,
    ) -> (String, DocProblemCode) {
        (path.to_string(), code)
    }

    #[test]
    fn a_flow_reads_and_writes_back() {
        let text = "{label: L, description: D, accepts: {columns: {x: {type: {sig: f64}}}}, stages: [{select: {a: x, n: {b: y?}}, take: {c: z}, drop: [w], write: {v: a}, update: {u: b}, op: {process: scale, config: {k: 1}, accepts: {columns: {}}}}, {project: {p: x}, carry: true}]}";
        let (flow, problems) = read::<RowProcessFlowContractDoc>(text);
        assert!(problems.is_empty(), "{problems:?}");
        let flow = flow.unwrap();
        let mut r = DocReader::new();
        let back = RowProcessFlowContractDoc::read_doc(&flow.write_doc(), &DocPath::root(), &mut r);
        assert_eq!(back, Some(flow));
        let (sig, problems) = read::<RowProcessSignatureDoc>("{label: L, yields: {columns: {}}}");
        assert!(problems.is_empty());
        let sig = sig.unwrap();
        let mut r = DocReader::new();
        let back = RowProcessSignatureDoc::read_doc(&sig.write_doc(), &DocPath::root(), &mut r);
        assert_eq!(back, Some(sig));
    }

    #[test]
    fn paths_are_names_joined_by_dots() {
        use DocProblemCode::*;
        assert!(is_marked_path("a?.b"));
        assert!(!is_marked_path("a..b"));
        assert!(!is_marked_path("1a"));
        let (_, problems) = read::<RowTransactionContractDoc>(
            "{select: {x: 1st, 'a b': c, n: {m: 3}}, drop: [ok, '2'], write: {'x-y': 'p q'}, take: [1]}",
        );
        assert_eq!(
            problems,
            [
                at("select.x", BadPath),
                at("select.a b", BadPath),
                at("select.n.m", BadPath),
                at("take", WrongKind),
                at("drop[1]", BadPath),
                at("write.x-y", BadPath),
                at("write.x-y", BadPath),
            ]
        );
    }

    #[test]
    fn every_unknown_key_is_refused_at_its_own_path() {
        use DocProblemCode::*;
        let (_, problems) = read::<RowProcessFlowContractDoc>(
            "{steps: [], accepts: {columns: {x: {type: {kind: 1, sig: f64}}}}, stages: [{op: {proc: x, process: 3}}], label: 1}",
        );
        assert_eq!(
            problems,
            [
                at("steps", UnknownKey),
                at("stages[0].op.proc", UnknownKey),
                at("stages[0].op.process", WrongKind),
                at("label", WrongKind),
                at("accepts.columns.x.type.kind", UnknownKey),
            ]
        );
        let (op, problems) = read::<RowTransactionOpDoc>("null");
        assert!(problems.is_empty());
        assert_eq!(op.unwrap().process, None);
        let (_, problems) = read::<RowTransactionOpDoc>("{process: Bad}");
        assert_eq!(problems, [at("process", BadName)]);
    }
}
