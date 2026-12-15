//! `TemplateForm`, `Slot`, definitions and `DefinitionValue`.

use bunsen_fdl_base::RowName;
use indexmap::IndexMap;

use crate::{
    ColumnContractDocOf,
    ConfigValue,
    DocForm,
    DocNode,
    DocNodeValue,
    DocPart,
    DocPath,
    DocProblemCode,
    DocReader,
    MapFields,
    ReadDoc,
    RowContractDocOf,
    RowProcessFlowContractDocOf,
    RowProcessSignatureDocOf,
    RowTransactionContractDocOf,
    RowTransactionOpDocOf,
    SigDoc,
    ValueTypeDocOf,
    WriteDoc,
};

/// The template form: a [`Slot`] at every position of a nameable kind, and
/// `$definitions` on flows, transactions, row contracts and signatures.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TemplateForm;

/// A position that takes a `T`: the value written in place, or a reference
/// to a definition.
///
/// A slot is a reference exactly when it is a map whose only key is `$ref`,
/// whatever its name holds: `{$ref: 3}` is a reference with a bad name.
#[derive(Debug, Clone, PartialEq)]
pub enum Slot<T> {
    /// The value, written in place.
    Inline(T),
    /// `{$ref: name}`: the definition of that name in scope.
    Ref(DefinitionRef),
}

/// `{$ref: name}`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DefinitionRef {
    /// The definition's name.
    pub name: String,
}

/// A definition's kind: the group it is defined in, and the slots it may
/// stand in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum DefinitionKind {
    /// Sigs, used where a column's `sig` stands.
    Sig,
    /// Value types, used as a column's `type`.
    Type,
    /// Column contracts, used as a column's contract.
    Column,
    /// Row contracts, used wherever a row contract stands.
    Row,
    /// Configs, used as a check's or an op's `config`.
    Config,
}

impl DefinitionKind {
    /// Every kind, in the canonical order of a definitions block.
    pub const ALL: [DefinitionKind; 5] =
        [Self::Sig, Self::Type, Self::Column, Self::Row, Self::Config];

    /// The kind's `snake_case` name: its group's key.
    pub fn name(self) -> &'static str {
        match self {
            Self::Sig => "sig",
            Self::Type => "type",
            Self::Column => "column",
            Self::Row => "row",
            Self::Config => "config",
        }
    }

    /// The kind named `name`.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.name() == name)
    }
}

/// The keys of a definition record.
pub(crate) const RECORD_KEYS: [&str; 4] = ["description", "value", "bound", "public"];

/// A definition: always this record, since the slot already says it is one.
/// Its name is its key; its kind, its group.
#[derive(Debug, Clone, PartialEq)]
pub struct DefinitionDoc<T> {
    /// What the definition is, for whoever reads or sets it.
    pub description: Option<String>,
    /// Its value. Absent on a public definition: it is unbound.
    pub value: Option<T>,
    /// What any value of it must fit.
    pub bound: Option<T>,
    /// At the root, whether it is part of the template's interface. Omitted:
    /// `false`.
    pub public: Option<bool>,
}

/// Names defined for a subtree, grouped by kind; one namespace of names.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DefinitionsDoc {
    /// Sigs.
    pub sig: IndexMap<String, DefinitionDoc<Slot<SigDoc>>>,
    /// Value types.
    pub r#type: IndexMap<String, DefinitionDoc<Slot<ValueTypeTemplateDoc>>>,
    /// Column contracts.
    pub column: IndexMap<String, DefinitionDoc<Slot<ColumnContractTemplateDoc>>>,
    /// Row contracts.
    pub row: IndexMap<String, DefinitionDoc<Slot<RowContractTemplateDoc>>>,
    /// Configs.
    pub config: IndexMap<String, DefinitionDoc<Slot<ConfigValue>>>,
}

/// A definition's value or bound, of any kind, in the template form: it may
/// hold references.
#[derive(Debug, Clone, PartialEq)]
pub enum DefinitionValue {
    /// A sig.
    Sig(Slot<SigDoc>),
    /// A value type.
    Type(Slot<ValueTypeTemplateDoc>),
    /// A column contract.
    Column(Slot<ColumnContractTemplateDoc>),
    /// A row contract.
    Row(Slot<RowContractTemplateDoc>),
    /// A config.
    Config(Slot<ConfigValue>),
}

/// One definition of a block, of any kind: [`DefinitionsDoc::entries`].
#[derive(Debug, Clone, PartialEq)]
pub struct DefinitionEntry {
    /// Its kind: its group.
    pub kind: DefinitionKind,
    /// Its name.
    pub name: String,
    /// Its description.
    pub description: Option<String>,
    /// Its value.
    pub value: Option<DefinitionValue>,
    /// Its bound.
    pub bound: Option<DefinitionValue>,
    /// Whether it is marked public.
    pub public: bool,
}

/// A written `RowContract` with definitions and references.
pub type RowContractTemplateDoc = RowContractDocOf<TemplateForm>;
/// A written `ColumnContract` with references.
pub type ColumnContractTemplateDoc = ColumnContractDocOf<TemplateForm>;
/// A written `ValueType` with references.
pub type ValueTypeTemplateDoc = ValueTypeDocOf<TemplateForm>;
/// A written `RowTransactionContract` with definitions and references.
pub type RowTransactionContractTemplateDoc = RowTransactionContractDocOf<TemplateForm>;
/// A written `RowTransactionOp` with references.
pub type RowTransactionOpTemplateDoc = RowTransactionOpDocOf<TemplateForm>;
/// A written `RowProcessFlowContract` with definitions and references.
pub type RowProcessFlowContractTemplateDoc = RowProcessFlowContractDocOf<TemplateForm>;
/// A written `RowProcessSignature` with definitions and references.
pub type RowProcessSignatureTemplateDoc = RowProcessSignatureDocOf<TemplateForm>;

impl DefinitionValue {
    /// Its kind.
    pub fn kind(&self) -> DefinitionKind {
        match self {
            Self::Sig(_) => DefinitionKind::Sig,
            Self::Type(_) => DefinitionKind::Type,
            Self::Column(_) => DefinitionKind::Column,
            Self::Row(_) => DefinitionKind::Row,
            Self::Config(_) => DefinitionKind::Config,
        }
    }

    /// Reads a value of `kind` from `node`: a slot of that kind, so it may be
    /// a reference.
    pub fn read(
        kind: DefinitionKind,
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        Some(match kind {
            DefinitionKind::Sig => Self::Sig(TemplateForm::read_slot(node, path, reader)?),
            DefinitionKind::Type => Self::Type(TemplateForm::read_slot(node, path, reader)?),
            DefinitionKind::Column => Self::Column(TemplateForm::read_slot(node, path, reader)?),
            DefinitionKind::Row => Self::Row(TemplateForm::read_slot(node, path, reader)?),
            DefinitionKind::Config => Self::Config(TemplateForm::read_slot(node, path, reader)?),
        })
    }

    /// The value as a tree.
    pub fn write_doc(&self) -> DocNode {
        match self {
            Self::Sig(s) => s.write_doc(),
            Self::Type(s) => s.write_doc(),
            Self::Column(s) => s.write_doc(),
            Self::Row(s) => s.write_doc(),
            Self::Config(s) => s.write_doc(),
        }
    }
}

impl DefinitionsDoc {
    /// Every definition of the block, in canonical group order (`sig`,
    /// `type`, `column`, `row`, `config`), written order within a group.
    pub fn entries(&self) -> Vec<DefinitionEntry> {
        fn group<T: Clone>(
            out: &mut Vec<DefinitionEntry>,
            kind: DefinitionKind,
            defs: &IndexMap<String, DefinitionDoc<Slot<T>>>,
            wrap: fn(Slot<T>) -> DefinitionValue,
        ) {
            for (name, d) in defs {
                out.push(DefinitionEntry {
                    kind,
                    name: name.clone(),
                    description: d.description.clone(),
                    value: d.value.clone().map(wrap),
                    bound: d.bound.clone().map(wrap),
                    public: d.public == Some(true),
                });
            }
        }
        let mut out = vec![];
        group(
            &mut out,
            DefinitionKind::Sig,
            &self.sig,
            DefinitionValue::Sig,
        );
        group(
            &mut out,
            DefinitionKind::Type,
            &self.r#type,
            DefinitionValue::Type,
        );
        group(
            &mut out,
            DefinitionKind::Column,
            &self.column,
            DefinitionValue::Column,
        );
        group(
            &mut out,
            DefinitionKind::Row,
            &self.row,
            DefinitionValue::Row,
        );
        group(
            &mut out,
            DefinitionKind::Config,
            &self.config,
            DefinitionValue::Config,
        );
        out
    }

    /// Whether the block defines nothing.
    pub fn is_empty(&self) -> bool {
        self.sig.is_empty()
            && self.r#type.is_empty()
            && self.column.is_empty()
            && self.row.is_empty()
            && self.config.is_empty()
    }
}

/// Whether `node` is a reference: a map whose only key is `$ref`.
pub(crate) fn is_ref(node: &DocNode) -> bool {
    matches!(&node.value, DocNodeValue::Map(e) if e.len() == 1 && e[0].0.name == "$ref")
}

/// One definition of a block, as written: its kind, name, record and path.
pub(crate) struct WrittenDefinition<'n> {
    pub kind: DefinitionKind,
    pub name: &'n str,
    pub node: &'n DocNode,
    pub path: DocPath,
}

/// The definitions of a `$definitions` block at `path`, in canonical group
/// order, written order within a group. A block or a group that isn't a map
/// is refused (`wrong_kind`), and a group that names no kind
/// (`unknown_key`).
pub(crate) fn written_definitions<'n>(
    block: &'n DocNode,
    path: &DocPath,
    reader: &mut DocReader,
) -> Vec<WrittenDefinition<'n>> {
    let Some(groups) = block.entries() else {
        reader.wrong_kind(
            block,
            path,
            "a $definitions block, a map of definition kinds to definitions",
        );
        return vec![];
    };
    for (k, g) in groups {
        match DefinitionKind::from_name(&k.name) {
            None => {
                let names: Vec<&str> = DefinitionKind::ALL.iter().map(|k| k.name()).collect();
                reader.refuse(
                    Some(g),
                    &path.key(&k.name),
                    DocProblemCode::UnknownKey,
                    format!(
                        "unknown definition kind '{}'; expected one of: {}",
                        k.name,
                        names.join(", ")
                    ),
                );
            }
            Some(_) if g.entries().is_none() => {
                reader.wrong_kind(
                    g,
                    &path.key(&k.name),
                    "a group, a map of names to definitions",
                );
            }
            Some(_) => {}
        }
    }
    let mut out = vec![];
    for kind in DefinitionKind::ALL {
        let Some(group) = block.get(kind.name()).and_then(DocNode::entries) else {
            continue;
        };
        for (name, node) in group {
            out.push(WrittenDefinition {
                kind,
                name: &name.name,
                node,
                path: path.key(kind.name()).key(&name.name),
            });
        }
    }
    out
}

/// A definition's record: its fields, if it is a well-formed one. A name
/// that isn't a `Name` is refused (`bad_name`), and the record still read;
/// a bare value written where the record stands (`x: {tensor: …}`, `x: f64`)
/// is one problem, at the definition (`bare_definition`); a record with a
/// key it doesn't have is refused at each such key (`unknown_key`).
pub(crate) fn definition_record<'n>(
    def: &WrittenDefinition<'n>,
    reader: &mut DocReader,
) -> Option<MapFields<'n>> {
    let p = &def.path;
    if !RowName::is_identifier(def.name) {
        reader.refuse(
            Some(def.node),
            p,
            DocProblemCode::BadName,
            "a definition name is a Name, an ASCII identifier: a letter or _, then letters, digits and _",
        );
    }
    let keys: Vec<&str> = def
        .node
        .entries()
        .map(|e| e.iter().map(|(k, _)| k.name.as_str()).collect())
        .unwrap_or_default();
    let bare = def.node.entries().is_none()
        || (!keys.is_empty() && !keys.iter().any(|k| RECORD_KEYS.contains(k)));
    if bare {
        reader.refuse(
            Some(def.node),
            p,
            DocProblemCode::BareDefinition,
            format!(
                "a definition is a record; to give it a value, write `{}: {{value: …}}`",
                def.name
            ),
        );
        return None;
    }
    let before = reader.problems().len();
    let fields = reader.map(def.node, p, &RECORD_KEYS, "a definition record")?;
    (reader.problems().len() == before).then_some(fields)
}

fn read_group<T: DocPart>(
    defs: &[WrittenDefinition<'_>],
    kind: DefinitionKind,
    reader: &mut DocReader,
) -> IndexMap<String, DefinitionDoc<Slot<T>>> {
    let mut out = IndexMap::new();
    for def in defs.iter().filter(|d| d.kind == kind) {
        let Some(fields) = definition_record(def, reader) else {
            continue;
        };
        let p = &def.path;
        let doc = DefinitionDoc {
            description: fields
                .get("description")
                .and_then(|n| reader.text(n, &p.key("description"))),
            value: fields
                .get("value")
                .and_then(|n| TemplateForm::read_slot::<T>(n, &p.key("value"), reader)),
            bound: fields
                .get("bound")
                .and_then(|n| TemplateForm::read_slot::<T>(n, &p.key("bound"), reader)),
            public: fields
                .get("public")
                .and_then(|n| reader.bool(n, &p.key("public"))),
        };
        out.insert(def.name.to_string(), doc);
    }
    out
}

fn write_group<T: DocPart>(
    out: &mut Vec<(String, DocNode)>,
    key: &str,
    defs: &IndexMap<String, DefinitionDoc<Slot<T>>>,
) {
    if defs.is_empty() {
        return;
    }
    let node = DocNode::map(defs.iter().map(|(name, d)| {
        let mut fields = vec![];
        if let Some(s) = &d.description {
            fields.push(("description".to_string(), DocNode::text(s)));
        }
        if let Some(v) = &d.value {
            fields.push(("value".to_string(), v.write_doc()));
        }
        if let Some(b) = &d.bound {
            fields.push(("bound".to_string(), b.write_doc()));
        }
        if let Some(p) = d.public {
            fields.push(("public".to_string(), DocNode::bool(p)));
        }
        (name.clone(), DocNode::map(fields))
    }));
    out.push((key.to_string(), node));
}

impl DocForm for TemplateForm {
    type Definitions = Option<DefinitionsDoc>;
    type Slot<T: DocPart> = Slot<T>;

    const DEFINITIONS_KEY: Option<&'static str> = Some("$definitions");

    fn read_slot<T: DocPart>(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Slot<T>> {
        if is_ref(node) {
            let target = node.get("$ref")?;
            return match target.as_text() {
                Some(name) => Some(Slot::Ref(DefinitionRef {
                    name: name.to_string(),
                })),
                None => {
                    reader.wrong_kind(target, &path.key("$ref"), "a reference's name, text");
                    None
                }
            };
        }
        T::read_doc(node, path, reader).map(Slot::Inline)
    }

    fn write_slot<T: DocPart>(slot: &Slot<T>) -> DocNode {
        slot.write_doc()
    }

    fn read_definitions(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Option<DefinitionsDoc>> {
        let defs = written_definitions(node, path, reader);
        Some(Some(DefinitionsDoc {
            sig: read_group(&defs, DefinitionKind::Sig, reader),
            r#type: read_group(&defs, DefinitionKind::Type, reader),
            column: read_group(&defs, DefinitionKind::Column, reader),
            row: read_group(&defs, DefinitionKind::Row, reader),
            config: read_group(&defs, DefinitionKind::Config, reader),
        }))
    }

    fn write_definitions(definitions: &Option<DefinitionsDoc>) -> Option<DocNode> {
        let defs = definitions.as_ref()?;
        let mut out = vec![];
        write_group(&mut out, "sig", &defs.sig);
        write_group(&mut out, "type", &defs.r#type);
        write_group(&mut out, "column", &defs.column);
        write_group(&mut out, "row", &defs.row);
        write_group(&mut out, "config", &defs.config);
        Some(DocNode::map(out))
    }
}

impl<T: DocPart> ReadDoc for Slot<T> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        TemplateForm::read_slot(node, path, reader)
    }
}

impl<T: DocPart> WriteDoc for Slot<T> {
    fn write_doc(&self) -> DocNode {
        match self {
            Self::Inline(x) => x.write_doc(),
            Self::Ref(r) => DocNode::map([("$ref".to_string(), DocNode::text(&r.name))]),
        }
    }
}

impl<T: DocPart> DocPart for Slot<T> {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_yaml_tree;

    fn read_column(text: &str) -> (Option<Slot<ColumnContractTemplateDoc>>, Vec<String>) {
        let node = read_yaml_tree(text).unwrap();
        let mut r = DocReader::new();
        let c = TemplateForm::read_slot(&node, &DocPath::root().key("c"), &mut r);
        (c, r.problems().iter().map(|p| p.path.to_string()).collect())
    }

    fn read_block(text: &str) -> (DefinitionsDoc, Vec<(String, DocProblemCode)>) {
        let node = read_yaml_tree(text).unwrap();
        let mut r = DocReader::new();
        let defs = TemplateForm::read_definitions(&node, &DocPath::parse("$definitions"), &mut r)
            .unwrap()
            .unwrap();
        let problems = r
            .problems()
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect();
        (defs, problems)
    }

    #[test]
    fn a_slot_is_a_reference_exactly_when_its_only_key_is_ref() {
        let (c, problems) = read_column("{$ref: note}");
        assert!(problems.is_empty());
        assert_eq!(
            c,
            Some(Slot::Ref(DefinitionRef {
                name: "note".into()
            }))
        );
        let (_, problems) = read_column("{$ref: note, occurs: maybe}");
        assert_eq!(problems, ["c.$ref", "c"]);
        let (_, problems) = read_column("{$ref: 3}");
        assert_eq!(problems, ["c.$ref"]);
        let (c, problems) = read_column("{type: {sig: {$ref: s}}}");
        assert!(problems.is_empty());
        let Some(Slot::Inline(c)) = c else { panic!() };
        let Slot::Inline(t) = c.value_type else {
            panic!()
        };
        assert!(matches!(t.sig, Some(Slot::Ref(_))));
    }

    #[test]
    fn a_definition_is_always_the_record() {
        use DocProblemCode::*;
        let (defs, problems) = read_block(
            "{sig: {x: {tensor: {dkind: float, dtype: f32, rank: 1}}, y: {value: f64, public: yes}, z: f64, w: {value: f64, extra: 1}, 1v: {value: bool}}, flow: {}, row: 3}",
        );
        assert_eq!(
            problems,
            [
                ("$definitions.flow".to_string(), UnknownKey),
                ("$definitions.row".to_string(), WrongKind),
                ("$definitions.sig.x".to_string(), BareDefinition),
                ("$definitions.sig.y.public".to_string(), WrongKind),
                ("$definitions.sig.z".to_string(), BareDefinition),
                ("$definitions.sig.w.extra".to_string(), UnknownKey),
                ("$definitions.sig.1v".to_string(), BadName),
            ]
        );
        assert_eq!(defs.sig.keys().collect::<Vec<_>>(), ["y", "1v"]);
        let (_, problems) = read_block("[1]");
        assert_eq!(problems, [("$definitions".to_string(), WrongKind)]);
        let (defs, problems) = read_block("{sig: {e: {}}}");
        assert!(problems.is_empty());
        assert_eq!(defs.sig["e"].value, None);
    }

    #[test]
    fn entries_are_in_canonical_group_order() {
        let (defs, problems) = read_block(
            "{config: {k: {value: {a: 1}}}, sig: {b: {value: f64}, a: {value: bool, public: true}}}",
        );
        assert!(problems.is_empty());
        let names: Vec<(DefinitionKind, String, bool)> = defs
            .entries()
            .into_iter()
            .map(|e| (e.kind, e.name, e.public))
            .collect();
        assert_eq!(
            names,
            [
                (DefinitionKind::Sig, "b".to_string(), false),
                (DefinitionKind::Sig, "a".to_string(), true),
                (DefinitionKind::Config, "k".to_string(), false)
            ]
        );
        assert!(!defs.is_empty());
        assert!(DefinitionsDoc::default().is_empty());
        let written = TemplateForm::write_definitions(&Some(defs.clone())).unwrap();
        let mut r = DocReader::new();
        let back = TemplateForm::read_definitions(&written, &DocPath::root(), &mut r);
        assert_eq!(back, Some(Some(defs)));
    }

    #[test]
    fn kinds_have_their_group_names() {
        for k in DefinitionKind::ALL {
            assert_eq!(DefinitionKind::from_name(k.name()), Some(k));
        }
        assert_eq!(DefinitionKind::from_name("flow"), None);
        let node = read_yaml_tree("{$ref: s}").unwrap();
        let mut r = DocReader::new();
        let v =
            DefinitionValue::read(DefinitionKind::Sig, &node, &DocPath::root(), &mut r).unwrap();
        assert_eq!(v.kind(), DefinitionKind::Sig);
        assert_eq!(v.write_doc().to_value_node(), node.to_value_node());
    }
}
