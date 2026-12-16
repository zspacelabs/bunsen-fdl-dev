//! `parse_template`, `interface`, `unbound` and `template_signature`.

use std::collections::BTreeSet;

use crate::{
    DefinitionEnvironment,
    DefinitionJudge,
    DefinitionKind,
    DocKey,
    DocNode,
    DocNodeValue,
    DocPath,
    DocProblems,
    DocReader,
    RowProcessFlowContractTemplateDoc,
    RowProcessSignatureTemplateDoc,
    SourceMap,
    TemplateRoot,
    read_yaml_tree,
    template_form::is_ref,
    template_validity,
};

/// A template read from text, with where each of its nodes was written.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedTemplate<T> {
    /// The template.
    pub template: T,
    /// Its located tree, as pass 1 read it: what the template operations
    /// read.
    pub tree: DocNode,
    /// Its nodes' positions, by path, for locating problems found later.
    pub sources: SourceMap,
}

/// `parse_template`: text to a template of the concept `T`, in two passes:
/// the YAML text to a located tree ([`read_yaml_tree`]), then the tree to
/// the typed template ([`read_template`]).
///
/// # Errors
///
/// Pass 1's problems, if the text isn't YAML fdl reads; else every problem
/// of the template's form, each with its path, code and position.
pub fn parse_template<T: TemplateRoot>(text: &str) -> Result<ParsedTemplate<T>, DocProblems> {
    let tree = read_yaml_tree(text)?;
    Ok(ParsedTemplate {
        template: read_template(&tree)?,
        sources: SourceMap::of(&tree),
        tree,
    })
}

/// A located tree read as a template of the concept `T`: pass 2 of
/// `parse_template`.
///
/// It checks the form: every key known (`$ref` and `$definitions` where
/// templates allow them), every variant a case, every value of the kind its
/// field takes, every definition a record, every spelling (names, paths,
/// dtypes and dkinds on fdl's lists, no rank 0). It applies no field rule
/// (a dkind against its dtype, `rank` beside `shape`, limits in order): those
/// are `doc_to_ir`'s. It resolves no name: that is [`template_validity`].
///
/// # Errors
///
/// Every problem of the template's form, each with its path and code.
pub fn read_template<T: TemplateRoot>(tree: &DocNode) -> Result<T, DocProblems> {
    let mut reader = DocReader::new();
    let template = T::read_doc(tree, &DocPath::root(), &mut reader);
    reader.finish(template)
}

/// A public root definition: one entry of a template's interface.
#[derive(Debug, Clone, PartialEq)]
pub struct InterfaceEntry {
    /// Its name, by which a caller sets it.
    pub name: String,
    /// Its kind.
    pub kind: DefinitionKind,
    /// Its description.
    pub description: Option<String>,
    /// Its bound, as written.
    pub bound: Option<DocNode>,
    /// Its default, as written (it may hold references); `None` if unbound.
    pub value: Option<DocNode>,
    /// `$definitions.<kind>.<name>`.
    pub path: DocPath,
}

/// `interface(t)`: the template's public root definitions, in the canonical
/// group order (sig, type, column, row, config), written order within a
/// group.
///
/// # Errors
///
/// It is defined for a valid template only: for an invalid one, its
/// validity problems ([`template_validity`]).
pub fn interface<T: TemplateRoot>(
    template: &DocNode,
    env: Option<&DefinitionEnvironment>,
    judge: &dyn DefinitionJudge,
) -> Result<Vec<InterfaceEntry>, DocProblems> {
    template_validity::<T>(template, env, judge)?;
    let mut out = vec![];
    let Some(block) = template.get("$definitions") else {
        return Ok(out);
    };
    for kind in DefinitionKind::ALL {
        for (name, d) in block
            .get(kind.name())
            .and_then(DocNode::entries)
            .unwrap_or(&[])
        {
            if d.get("public").map(|p| &p.value) != Some(&DocNodeValue::Bool(true)) {
                continue;
            }
            out.push(InterfaceEntry {
                name: name.name.clone(),
                kind,
                description: d
                    .get("description")
                    .and_then(DocNode::as_text)
                    .map(str::to_string),
                bound: d.get("bound").cloned(),
                value: d.get("value").cloned(),
                path: DocPath::root()
                    .key("$definitions")
                    .key(kind.name())
                    .key(&name.name),
            });
        }
    }
    Ok(out)
}

/// `unbound(t)`: the entries of `interface(t)` with no value, each of which
/// a caller must give one.
///
/// # Errors
///
/// As [`interface`]: an invalid template's validity problems.
pub fn unbound<T: TemplateRoot>(
    template: &DocNode,
    env: Option<&DefinitionEnvironment>,
    judge: &dyn DefinitionJudge,
) -> Result<Vec<InterfaceEntry>, DocProblems> {
    Ok(interface::<T>(template, env, judge)?
        .into_iter()
        .filter(|e| e.value.is_none())
        .collect())
}

/// The names a node refers to: every `{$ref: name}` in it, nested blocks
/// included.
fn references(
    node: &DocNode,
    out: &mut Vec<String>,
) {
    if is_ref(node) {
        if let Some(name) = node.get("$ref").and_then(DocNode::as_text) {
            out.push(name.to_string());
        }
        return;
    }
    match &node.value {
        DocNodeValue::List(items) => items.iter().for_each(|x| references(x, out)),
        DocNodeValue::Map(entries) => entries.iter().for_each(|(_, v)| references(v, out)),
        _ => {}
    }
}

fn map_without(
    node: &DocNode,
    mut keep: impl FnMut(&DocKey, &DocNode) -> Option<DocNode>,
) -> DocNode {
    let entries = node
        .entries()
        .unwrap_or(&[])
        .iter()
        .filter_map(|(k, v)| keep(k, v).map(|v| (k.clone(), v)))
        .collect();
    DocNode {
        value: DocNodeValue::Map(entries),
        source: node.source,
    }
}

/// `template_signature(t)`: the flow template without its stages, and with
/// only the root definitions something still reaches: every public
/// definition, every name `accepts` or `yields` refers to, and, transitively,
/// every name a kept definition's value or bound refers to.
///
/// # Errors
///
/// It is defined for a valid template only: for an invalid one, its
/// validity problems ([`template_validity`]); and the signature's form
/// problems, if what it keeps isn't one.
pub fn template_signature(
    template: &DocNode,
    env: Option<&DefinitionEnvironment>,
    judge: &dyn DefinitionJudge,
) -> Result<RowProcessSignatureTemplateDoc, DocProblems> {
    template_validity::<RowProcessFlowContractTemplateDoc>(template, env, judge)?;
    let kept_keys = ["label", "description", "$definitions", "accepts", "yields"];
    let mut out = map_without(template, |k, v| {
        kept_keys.contains(&k.name.as_str()).then(|| v.clone())
    });
    if let Some(block) = out.get("$definitions").filter(|b| b.entries().is_some()) {
        let definition = |name: &str| {
            DefinitionKind::ALL
                .iter()
                .find_map(|k| block.get(k.name()).and_then(|g| g.get(name)))
        };
        let mut todo = vec![];
        for k in ["accepts", "yields"] {
            if let Some(n) = out.get(k) {
                references(n, &mut todo);
            }
        }
        for kind in DefinitionKind::ALL {
            for (name, d) in block
                .get(kind.name())
                .and_then(DocNode::entries)
                .unwrap_or(&[])
            {
                if d.get("public").map(|p| &p.value) == Some(&DocNodeValue::Bool(true)) {
                    todo.push(name.name.clone());
                }
            }
        }
        let mut keep = BTreeSet::new();
        while let Some(n) = todo.pop() {
            let Some(d) = definition(&n) else { continue };
            if !keep.insert(n) {
                continue;
            }
            for k in ["value", "bound"] {
                if let Some(x) = d.get(k) {
                    references(x, &mut todo);
                }
            }
        }
        let block = map_without(block, |_, group| {
            let group = map_without(group, |name, d| {
                keep.contains(&name.name).then(|| d.clone())
            });
            (!group.entries().unwrap_or(&[]).is_empty()).then_some(group)
        });
        let empty = block.entries().unwrap_or(&[]).is_empty();
        out = map_without(&out, |k, v| match k.name.as_str() {
            "$definitions" if empty => None,
            "$definitions" => Some(block.clone()),
            _ => Some(v.clone()),
        });
    }
    let mut reader = DocReader::new();
    let signature = <RowProcessSignatureTemplateDoc as crate::ReadDoc>::read_doc(
        &out,
        &DocPath::root(),
        &mut reader,
    );
    reader.finish(signature)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        DocProblemCode,
        Slot,
        WriteDoc,
        testing::StandInDefinitionJudge,
    };

    type Flow = RowProcessFlowContractTemplateDoc;

    const TEMPLATE: &str = "
$definitions:
  sig:
    gain: {public: true, description: The gain., bound: {f64: {min: 0}}}
    img: {public: true, value: {tensor: {dkind: float, dtype: f32, rank: 3}}}
    used: {value: f64}
    unused: {value: bool}
  config:
    k: {public: true, value: {a: 1}}
accepts: {columns: {x: {type: {sig: {$ref: used}}}}}
stages: [{op: {process: p, config: {$ref: k}}}]
";

    #[test]
    fn a_template_parses_in_two_passes() {
        let parsed = parse_template::<Flow>(TEMPLATE).unwrap();
        assert!(parsed.template.definitions.is_some());
        let Some(Slot::Inline(accepts)) = &parsed.template.accepts else {
            panic!()
        };
        assert!(accepts.columns.is_some());
        assert!(parsed.sources.get(&DocPath::parse("accepts")).is_some());
        let back: Flow = read_template(&parsed.template.write_doc()).unwrap();
        assert_eq!(back, parsed.template);
        let e = parse_template::<Flow>("{acepts: {}}").unwrap_err();
        assert_eq!(e.problems()[0].code, DocProblemCode::UnknownKey);
        let e = parse_template::<Flow>("a: [").unwrap_err();
        assert_eq!(e.problems()[0].code, DocProblemCode::YamlSyntax);
    }

    #[test]
    fn the_interface_is_the_public_root_definitions_in_canonical_order() {
        let tree = read_yaml_tree(TEMPLATE).unwrap();
        let entries = interface::<Flow>(&tree, None, &StandInDefinitionJudge).unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["gain", "img", "k"]);
        assert_eq!(entries[0].description.as_deref(), Some("The gain."));
        assert!(entries[0].bound.is_some());
        assert_eq!(entries[2].path, DocPath::parse("$definitions.config.k"));
        let unbound = unbound::<Flow>(&tree, None, &StandInDefinitionJudge).unwrap();
        assert_eq!(unbound.len(), 1);
        assert_eq!(unbound[0].name, "gain");
        let invalid = read_yaml_tree("{$definitions: {sig: {y: {value: {$ref: nope}}}}}").unwrap();
        let e = interface::<Flow>(&invalid, None, &StandInDefinitionJudge).unwrap_err();
        assert_eq!(e.problems()[0].code, DocProblemCode::UnresolvedReference);
    }

    #[test]
    fn the_signature_keeps_what_the_interface_and_rows_reach() {
        let tree = read_yaml_tree(TEMPLATE).unwrap();
        let s = template_signature(&tree, None, &StandInDefinitionJudge).unwrap();
        let defs = s.definitions.unwrap();
        assert_eq!(defs.sig.keys().collect::<Vec<_>>(), ["gain", "img", "used"]);
        assert_eq!(defs.config.keys().collect::<Vec<_>>(), ["k"]);
        let plain = read_yaml_tree("{accepts: {columns: {}}, stages: []}").unwrap();
        let s = template_signature(&plain, None, &StandInDefinitionJudge).unwrap();
        assert!(s.definitions.is_none());
        let private =
            read_yaml_tree("{$definitions: {sig: {a: {value: f64}}}, stages: []}").unwrap();
        let s = template_signature(&private, None, &StandInDefinitionJudge).unwrap();
        assert!(s.definitions.is_none());
    }
}
