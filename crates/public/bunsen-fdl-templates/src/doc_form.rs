//! `DocForm`, `DocPart`, `PlainForm` and `WriteDoc`.

use std::fmt::Debug;

use crate::{
    ConfigValue,
    DocNode,
    DocPath,
    DocReader,
    MapFields,
    ReadDoc,
};

/// A document type written back as a [`DocNode`] tree, in canonical form:
/// keys in the order the type lists them, absent fields omitted.
pub trait WriteDoc {
    /// The tree.
    fn write_doc(&self) -> DocNode;
}

/// What every part of a document meets: comparable, cloneable, and read and
/// written through [`ReadDoc`] and [`WriteDoc`].
///
/// Stated once, so a [`DocForm`]'s `Slot` can require it of what it holds.
pub trait DocPart: Debug + Clone + PartialEq + ReadDoc + WriteDoc + 'static {}

/// Which form a document family is in: the document form, [`PlainForm`], or
/// the template form, [`TemplateForm`](crate::TemplateForm).
///
/// Each document type is written once, as `XDocOf<F: DocForm>`, and the form
/// supplies what differs: what stands at a position of a nameable kind (a
/// `Slot`), and what a block of definitions is. `XDoc` is `XDocOf<PlainForm>`
/// and `XTemplateDoc` is `XDocOf<TemplateForm>`: one struct, one reader, one
/// writer.
///
/// The family's `Debug`, `Clone` and `PartialEq` come from `derive-where`,
/// bounded by `F: DocForm` alone: `#[derive]` would bound each impl by every
/// field type that names `F::Slot<…>`, and on the recursive family (a row
/// holds columns, a column a type, a type a row) proving those bounds
/// overflows. The `Slot` declaration already promises a `DocPart`.
pub trait DocForm: Debug + Clone + PartialEq + 'static {
    /// What stands at a position that takes a `T`: `T` itself in the document
    /// form, or a value or a reference in the template form.
    type Slot<T: DocPart>: DocPart;

    /// What a node's `$definitions` holds: nothing in the document form.
    type Definitions: Debug + Clone + PartialEq + Default + 'static;

    /// The key a node's definitions are written under, if the form has
    /// definitions. Without one, `$definitions` is an unknown key.
    const DEFINITIONS_KEY: Option<&'static str>;

    /// Reads a slot that takes a `T`.
    fn read_slot<T: DocPart>(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self::Slot<T>>;

    /// Writes a slot.
    fn write_slot<T: DocPart>(slot: &Self::Slot<T>) -> DocNode;

    /// Reads a node's definitions, written at `path` (`….$definitions`).
    fn read_definitions(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self::Definitions>;

    /// Writes a node's definitions; `None` when there are none to write.
    fn write_definitions(definitions: &Self::Definitions) -> Option<DocNode>;
}

/// The document form: no definitions, and no references. A `$ref` or a
/// `$definitions` key is an unknown key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PlainForm;

/// The definitions of a node in the document form: there are none.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct NoDefinitions;

impl DocForm for PlainForm {
    type Definitions = NoDefinitions;
    type Slot<T: DocPart> = T;

    const DEFINITIONS_KEY: Option<&'static str> = None;

    fn read_slot<T: DocPart>(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<T> {
        T::read_doc(node, path, reader)
    }

    fn write_slot<T: DocPart>(slot: &T) -> DocNode {
        slot.write_doc()
    }

    fn read_definitions(
        _: &DocNode,
        _: &DocPath,
        _: &mut DocReader,
    ) -> Option<NoDefinitions> {
        Some(NoDefinitions)
    }

    fn write_definitions(_: &NoDefinitions) -> Option<DocNode> {
        None
    }
}

impl ReadDoc for ConfigValue {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        reader.config(node, path)
    }
}

impl WriteDoc for ConfigValue {
    fn write_doc(&self) -> DocNode {
        self.to_doc_node()
    }
}

impl DocPart for ConfigValue {}

/// The keys a node of form `F` takes: `keys`, then `$definitions` if `F` has
/// definitions.
pub(crate) fn keys_with_definitions<F: DocForm>(keys: &[&'static str]) -> Vec<&'static str> {
    let mut out = keys.to_vec();
    out.extend(F::DEFINITIONS_KEY);
    out
}

/// Reads `$definitions` from `fields`, for a form that has them.
pub(crate) fn read_definitions_field<F: DocForm>(
    fields: &MapFields<'_>,
    path: &DocPath,
    reader: &mut DocReader,
) -> F::Definitions {
    match F::DEFINITIONS_KEY.and_then(|k| fields.get(k).map(|n| (k, n))) {
        Some((k, n)) => F::read_definitions(n, &path.key(k), reader).unwrap_or_default(),
        None => F::Definitions::default(),
    }
}

/// Pushes `$definitions` onto `out`, for a form that has them and a node that
/// holds some.
pub(crate) fn write_definitions_field<F: DocForm>(
    out: &mut Vec<(String, DocNode)>,
    definitions: &F::Definitions,
) {
    if let (Some(k), Some(node)) = (F::DEFINITIONS_KEY, F::write_definitions(definitions)) {
        out.push((k.to_string(), node));
    }
}

/// Pushes `(key, node)` onto `out` when `value` is present.
pub(crate) fn put<T>(
    out: &mut Vec<(String, DocNode)>,
    key: &str,
    value: &Option<T>,
    write: impl FnOnce(&T) -> DocNode,
) {
    if let Some(v) = value {
        out.push((key.to_string(), write(v)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        DocProblemCode,
        read_yaml_tree,
    };

    #[test]
    fn the_plain_form_reads_a_slot_as_its_value() {
        let node = read_yaml_tree("{a: 1}").unwrap();
        let mut r = DocReader::new();
        let c: ConfigValue = PlainForm::read_slot(&node, &DocPath::root(), &mut r).unwrap();
        assert_eq!(
            PlainForm::write_slot(&c).to_value_node(),
            node.to_value_node()
        );
        assert_eq!(
            PlainForm::read_definitions(&node, &DocPath::root(), &mut r),
            Some(NoDefinitions)
        );
        assert_eq!(PlainForm::write_definitions(&NoDefinitions), None);
        assert_eq!(keys_with_definitions::<PlainForm>(&["a"]), ["a"]);
        let mut out = vec![];
        write_definitions_field::<PlainForm>(&mut out, &NoDefinitions);
        put(&mut out, "x", &Some(1), |i| DocNode::integer(*i));
        put(&mut out, "y", &None::<i64>, |i| DocNode::integer(*i));
        assert_eq!(out, [("x".to_string(), DocNode::integer(1))]);
    }

    #[test]
    fn a_config_slot_is_a_map() {
        let node = read_yaml_tree("[1]").unwrap();
        let mut r = DocReader::new();
        assert_eq!(ConfigValue::read_doc(&node, &DocPath::root(), &mut r), None);
        assert_eq!(r.problems()[0].code, DocProblemCode::WrongKind);
    }
}
