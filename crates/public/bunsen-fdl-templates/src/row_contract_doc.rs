//! `RowContractDocOf` and its parts: columns, value types, lists, checks.

use bunsen_fdl_base::RowName;
use derive_where::derive_where;
use indexmap::IndexMap;

use crate::{
    ConfigValue,
    DocForm,
    DocNode,
    DocPart,
    DocPath,
    DocProblemCode,
    DocReader,
    PlainForm,
    ReadDoc,
    SigDoc,
    WriteDoc,
    doc_form::{
        keys_with_definitions,
        put,
        read_definitions_field,
        write_definitions_field,
    },
};

/// A written `RowContract`, in form `F`.
///
/// [`RowContractDoc`] is the document form; the template form,
/// [`RowContractTemplateDoc`](crate::RowContractTemplateDoc), adds
/// `$definitions` and a slot at every column.
#[derive_where(Debug, Clone, PartialEq)]
pub struct RowContractDocOf<F: DocForm> {
    /// `$definitions`: names defined for this row and everything inside it.
    pub definitions: F::Definitions,
    /// Omitted: `deny`.
    pub undeclared: Option<UndeclaredDoc>,
    /// The columns, in written order, each name a `Name`. Omitted: none.
    pub columns: Option<IndexMap<String, F::Slot<ColumnContractDocOf<F>>>>,
}

/// A written `RowContract`: no definitions, no references.
pub type RowContractDoc = RowContractDocOf<PlainForm>;

/// `allow` or `deny`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UndeclaredDoc {
    /// `allow`.
    Allow,
    /// `deny`.
    Deny,
}

/// `always` or `maybe`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OccursDoc {
    /// `always`.
    Always,
    /// `maybe`.
    Maybe,
}

/// A written `ColumnContract`, in form `F`.
#[derive_where(Debug, Clone, PartialEq)]
pub struct ColumnContractDocOf<F: DocForm> {
    /// Omitted: `always`.
    pub occurs: Option<OccursDoc>,
    /// `type`: what the column holds.
    pub value_type: F::Slot<ValueTypeDocOf<F>>,
}

/// A written `ColumnContract`.
pub type ColumnContractDoc = ColumnContractDocOf<PlainForm>;

/// A written `ValueType`, in form `F`: a leaf (`sig` and `checks`), a `row`, or
/// a `list`.
///
/// Its reader requires at least one of `sig`, `row` and `list`; "no more than
/// one", and `checks` only beside `sig`, are field rules, `doc_to_ir`'s.
#[derive_where(Debug, Clone, PartialEq)]
pub struct ValueTypeDocOf<F: DocForm> {
    /// A leaf's sig.
    pub sig: Option<F::Slot<SigDoc>>,
    /// A leaf's checks.
    pub checks: Option<Vec<CheckRefDocOf<F>>>,
    /// A namespace value's contract.
    pub row: Option<F::Slot<RowContractDocOf<F>>>,
    /// A list's contract.
    pub list: Option<Box<ListDocOf<F>>>,
}

/// A written `ValueType`.
pub type ValueTypeDoc = ValueTypeDocOf<PlainForm>;

/// A written List, in form `F`.
#[derive_where(Debug, Clone, PartialEq)]
pub struct ListDocOf<F: DocForm> {
    /// The element type.
    pub of: F::Slot<ValueTypeDocOf<F>>,
    /// Omitted: no bound.
    pub min_len: Option<u64>,
    /// Omitted: no bound.
    pub max_len: Option<u64>,
    /// Omitted: none.
    pub checks: Option<Vec<CheckRefDocOf<F>>>,
}

/// A written List.
pub type ListDoc = ListDocOf<PlainForm>;

/// A written `CheckRef`, in form `F`: a bound check's name and its config.
#[derive_where(Debug, Clone, PartialEq)]
pub struct CheckRefDocOf<F: DocForm> {
    /// The check's name: `snake_case` segments joined by `::`.
    pub check: String,
    /// Its config. Omitted: `{}`.
    pub config: Option<F::Slot<ConfigValue>>,
}

/// A written `CheckRef`.
pub type CheckRefDoc = CheckRefDocOf<PlainForm>;

/// Whether `text` is a bound name (a process or a check): `snake_case`
/// segments joined by `::`.
pub fn is_bound_name(text: &str) -> bool {
    !text.is_empty()
        && text.split("::").all(|s| {
            let mut b = s.bytes();
            b.next().is_some_and(|c| c.is_ascii_lowercase())
                && b.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
        })
}

/// Reads a bound name (a process's or a check's) at `path`.
pub(crate) fn read_bound_name(
    node: &DocNode,
    path: &DocPath,
    reader: &mut DocReader,
    what: &str,
) -> Option<String> {
    let text = reader.text(node, path)?;
    if !is_bound_name(&text) {
        reader.refuse(
            Some(node),
            path,
            DocProblemCode::BadName,
            format!("a {what} name is snake_case segments joined by ::"),
        );
        return None;
    }
    Some(text)
}

pub(crate) fn read_checks<F: DocForm>(
    node: &DocNode,
    path: &DocPath,
    reader: &mut DocReader,
) -> Option<Vec<CheckRefDocOf<F>>> {
    if node.is_null() {
        return None;
    }
    let items = reader.list(node, path, "a list of checks")?;
    let mut out = Vec::with_capacity(items.len());
    for (i, c) in items.iter().enumerate() {
        if let Some(c) = CheckRefDocOf::<F>::read_doc(c, &path.index(i), reader) {
            out.push(c);
        }
    }
    Some(out)
}

fn write_checks<F: DocForm>(checks: &[CheckRefDocOf<F>]) -> DocNode {
    DocNode::list(checks.iter().map(WriteDoc::write_doc))
}

impl<F: DocForm> ReadDoc for RowContractDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let keys = keys_with_definitions::<F>(&["undeclared", "columns"]);
        let fields = reader.map(node, path, &keys, "a row contract {undeclared?, columns}")?;
        let definitions = read_definitions_field::<F>(&fields, path, reader);
        let undeclared = fields.get("undeclared").and_then(|n| {
            reader.word(
                n,
                &path.key("undeclared"),
                &[
                    ("allow", UndeclaredDoc::Allow),
                    ("deny", UndeclaredDoc::Deny),
                ],
            )
        });
        let columns = fields.given("columns").and_then(|n| {
            let cp = path.key("columns");
            let entries = reader.entries(n, &cp, "a map of name to column")?;
            let mut out = IndexMap::new();
            for (k, v) in entries {
                let p = cp.key(&k.name);
                if !RowName::is_identifier(&k.name) {
                    reader.refuse(
                        Some(v),
                        &p,
                        DocProblemCode::BadName,
                        "a column name is a Name, an ASCII identifier: a letter or _, then letters, digits and _; write a namespace as nesting",
                    );
                    continue;
                }
                if let Some(c) = F::read_slot::<ColumnContractDocOf<F>>(v, &p, reader) {
                    out.insert(k.name.clone(), c);
                }
            }
            Some(out)
        });
        Some(Self {
            definitions,
            undeclared,
            columns,
        })
    }
}

impl<F: DocForm> WriteDoc for RowContractDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![];
        write_definitions_field::<F>(&mut out, &self.definitions);
        put(&mut out, "undeclared", &self.undeclared, |u| {
            DocNode::text(match u {
                UndeclaredDoc::Allow => "allow",
                UndeclaredDoc::Deny => "deny",
            })
        });
        put(&mut out, "columns", &self.columns, |cs| {
            DocNode::map(cs.iter().map(|(k, c)| (k.clone(), F::write_slot(c))))
        });
        DocNode::map(out)
    }
}

impl<F: DocForm> DocPart for RowContractDocOf<F> {}

impl<F: DocForm> ReadDoc for ColumnContractDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let fields = reader.map(node, path, &["occurs", "type"], "a column {occurs?, type}")?;
        let occurs = fields.get("occurs").and_then(|n| {
            reader.word(
                n,
                &path.key("occurs"),
                &[("always", OccursDoc::Always), ("maybe", OccursDoc::Maybe)],
            )
        });
        let Some(t) = fields.get("type") else {
            reader.refuse(
                Some(node),
                path,
                DocProblemCode::MissingField,
                "a column needs a type: {sig, checks?} (a leaf), {row} (a namespace) or {list}",
            );
            return None;
        };
        let value_type = F::read_slot::<ValueTypeDocOf<F>>(t, &path.key("type"), reader)?;
        Some(Self { occurs, value_type })
    }
}

impl<F: DocForm> WriteDoc for ColumnContractDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![];
        put(&mut out, "occurs", &self.occurs, |o| {
            DocNode::text(match o {
                OccursDoc::Always => "always",
                OccursDoc::Maybe => "maybe",
            })
        });
        out.push(("type".to_string(), F::write_slot(&self.value_type)));
        DocNode::map(out)
    }
}

impl<F: DocForm> DocPart for ColumnContractDocOf<F> {}

impl<F: DocForm> ReadDoc for ValueTypeDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let fields = reader.map(
            node,
            path,
            &["sig", "checks", "row", "list"],
            "a type {sig, checks?}, {row} or {list}",
        )?;
        if !fields.has("sig") && !fields.has("row") && !fields.has("list") {
            reader.refuse(
                Some(node),
                path,
                DocProblemCode::MissingField,
                "a type needs a sig (a leaf), a row (a namespace) or a list",
            );
            return None;
        }
        let sig = fields
            .get("sig")
            .and_then(|n| F::read_slot::<SigDoc>(n, &path.key("sig"), reader));
        let checks = fields
            .get("checks")
            .and_then(|n| read_checks::<F>(n, &path.key("checks"), reader));
        let row = fields
            .get("row")
            .and_then(|n| F::read_slot::<RowContractDocOf<F>>(n, &path.key("row"), reader));
        let list = fields
            .get("list")
            .and_then(|n| ListDocOf::<F>::read_doc(n, &path.key("list"), reader))
            .map(Box::new);
        Some(Self {
            sig,
            checks,
            row,
            list,
        })
    }
}

impl<F: DocForm> WriteDoc for ValueTypeDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![];
        put(&mut out, "sig", &self.sig, |s| F::write_slot(s));
        put(&mut out, "checks", &self.checks, |c| write_checks(c));
        put(&mut out, "row", &self.row, |r| F::write_slot(r));
        put(&mut out, "list", &self.list, |l| l.write_doc());
        DocNode::map(out)
    }
}

impl<F: DocForm> DocPart for ValueTypeDocOf<F> {}

impl<F: DocForm> ReadDoc for ListDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let fields = reader.map(
            node,
            path,
            &["of", "min_len", "max_len", "checks"],
            "a list {of, min_len?, max_len?, checks?}",
        )?;
        let Some(of) = fields.get("of") else {
            reader.refuse(
                Some(node),
                path,
                DocProblemCode::MissingField,
                "a list needs of: its element type",
            );
            return None;
        };
        let of = F::read_slot::<ValueTypeDocOf<F>>(of, &path.key("of"), reader);
        let checks = fields
            .get("checks")
            .and_then(|n| read_checks::<F>(n, &path.key("checks"), reader));
        let min_len = fields
            .given("min_len")
            .and_then(|n| reader.natural(n, &path.key("min_len")));
        let max_len = fields
            .given("max_len")
            .and_then(|n| reader.natural(n, &path.key("max_len")));
        Some(Self {
            of: of?,
            min_len,
            max_len,
            checks,
        })
    }
}

impl<F: DocForm> WriteDoc for ListDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![("of".to_string(), F::write_slot(&self.of))];
        put(&mut out, "min_len", &self.min_len, |n| {
            DocNode::integer(*n as i64)
        });
        put(&mut out, "max_len", &self.max_len, |n| {
            DocNode::integer(*n as i64)
        });
        put(&mut out, "checks", &self.checks, |c| write_checks(c));
        DocNode::map(out)
    }
}

impl<F: DocForm> ReadDoc for CheckRefDocOf<F> {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let fields = reader.map(node, path, &["check", "config"], "a check {check, config?}")?;
        let at = path.key("check");
        let check = match fields.get("check") {
            None => {
                reader.refuse(
                    Some(node),
                    &at,
                    DocProblemCode::MissingField,
                    "a check needs its name: check",
                );
                None
            }
            Some(n) => read_bound_name(n, &at, reader, "check"),
        };
        let config = fields
            .get("config")
            .and_then(|n| F::read_slot::<ConfigValue>(n, &path.key("config"), reader));
        Some(Self {
            check: check?,
            config,
        })
    }
}

impl<F: DocForm> WriteDoc for CheckRefDocOf<F> {
    fn write_doc(&self) -> DocNode {
        let mut out = vec![("check".to_string(), DocNode::text(&self.check))];
        put(&mut out, "config", &self.config, |c| F::write_slot(c));
        DocNode::map(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_yaml_tree;

    fn read(text: &str) -> (Option<RowContractDoc>, Vec<(String, DocProblemCode)>) {
        let node = read_yaml_tree(text).unwrap();
        let mut r = DocReader::new();
        let row = RowContractDoc::read_doc(&node, &DocPath::root(), &mut r);
        let problems = r
            .problems()
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect();
        (row, problems)
    }

    fn at(
        path: &str,
        code: DocProblemCode,
    ) -> (String, DocProblemCode) {
        (path.to_string(), code)
    }

    #[test]
    fn a_row_contract_reads_and_writes_back() {
        let text = "{undeclared: allow, columns: {x: {occurs: maybe, type: {sig: f64, checks: [{check: in_range, config: {lo: 0}}]}}, m: {type: {row: {columns: {}}}}, l: {type: {list: {of: {sig: string}, max_len: 3}}}}}";
        let (row, problems) = read(text);
        assert!(problems.is_empty(), "{problems:?}");
        let row = row.unwrap();
        let mut r = DocReader::new();
        let back = RowContractDoc::read_doc(&row.write_doc(), &DocPath::root(), &mut r);
        assert_eq!(back, Some(row));
        assert!(r.problems().is_empty());
    }

    #[test]
    fn ref_and_definitions_are_unknown_keys_in_a_plain_doc() {
        use DocProblemCode::*;
        let (_, problems) =
            read("{$definitions: {}, columns: {x: {$ref: c}, y: {type: {sig: {$ref: s}}}}}");
        assert_eq!(
            problems,
            [
                at("$definitions", UnknownKey),
                at("columns.x.$ref", UnknownKey),
                at("columns.x", MissingField),
                at("columns.y.type.sig.$ref", UnknownVariant),
            ]
        );
    }

    #[test]
    fn every_problem_in_a_row_is_reported() {
        use DocProblemCode::*;
        let (_, problems) = read(
            "{columns: {a: {occurs: sometimes, type: {sig: f64}}, b: {kind: 1, type: {sig: {f64: {min: '0'}}}}, c: {}, d: {type: {list: {min_len: -1}}}, 1st: {type: {sig: f64}}, e: {type: {}}, f: {type: {sig: f64, checks: [{check: Bad}, {config: {}}, 3]}}}, extra: 1, undeclared: 3}",
        );
        assert_eq!(
            problems,
            [
                at("extra", UnknownKey),
                at("undeclared", WrongKind),
                at("columns.a.occurs", UnknownVariant),
                at("columns.b.kind", UnknownKey),
                at("columns.b.type.sig.f64.min", WrongKind),
                at("columns.c", MissingField),
                at("columns.d.type.list", MissingField),
                at("columns.1st", BadName),
                at("columns.e.type", MissingField),
                at("columns.f.type.checks[0].check", BadName),
                at("columns.f.type.checks[1].check", MissingField),
                at("columns.f.type.checks[2]", WrongKind),
            ]
        );
    }

    #[test]
    fn bound_names_are_snake_case_segments() {
        for good in ["a", "in_range", "image::crop2", "a_1::b"] {
            assert!(is_bound_name(good), "{good}");
        }
        for bad in ["", "A", "1a", "a::", "::a", "a-b", "a:b", "a b"] {
            assert!(!is_bound_name(bad), "{bad}");
        }
    }
}
