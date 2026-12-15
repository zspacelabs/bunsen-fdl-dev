//! `ToTemplate` and `doc_to_template`.

use crate::{
    CheckRefDoc,
    CheckRefDocOf,
    ColumnContractDoc,
    ColumnContractTemplateDoc,
    ConfigValue,
    ListDoc,
    ListDocOf,
    RowContractDoc,
    RowContractTemplateDoc,
    RowProcessFlowContractDoc,
    RowProcessFlowContractTemplateDoc,
    RowProcessSignatureDoc,
    RowProcessSignatureTemplateDoc,
    RowTransactionContractDoc,
    RowTransactionContractTemplateDoc,
    RowTransactionOpDoc,
    RowTransactionOpTemplateDoc,
    SigDoc,
    Slot,
    TemplateForm,
    ValueTypeDoc,
    ValueTypeTemplateDoc,
};

/// A document as a template: one with no definitions and no references.
pub trait ToTemplate {
    /// The template form.
    type Template;

    /// `doc_to_template(d)`. Never refuses. A config's top-level `$ref` key
    /// is escaped as `$$ref`, so the template doesn't read it as a reference.
    fn to_template(&self) -> Self::Template;
}

/// `doc_to_template(d)`: the document as a template, which
/// [`template_to_doc`](crate::template_to_doc) gives back.
pub fn doc_to_template<D: ToTemplate>(doc: &D) -> D::Template {
    doc.to_template()
}

fn inline<T: ToTemplate>(x: &T) -> Slot<T::Template> {
    Slot::Inline(x.to_template())
}

impl ToTemplate for SigDoc {
    type Template = SigDoc;

    fn to_template(&self) -> SigDoc {
        self.clone()
    }
}

impl ToTemplate for ConfigValue {
    type Template = ConfigValue;

    fn to_template(&self) -> ConfigValue {
        ConfigValue(
            self.0
                .iter()
                .map(|(k, v)| {
                    let k = if k == "$ref" {
                        "$$ref".to_string()
                    } else {
                        k.clone()
                    };
                    (k, v.clone())
                })
                .collect(),
        )
    }
}

fn checks_to_template(
    checks: &Option<Vec<CheckRefDoc>>
) -> Option<Vec<CheckRefDocOf<TemplateForm>>> {
    checks.as_ref().map(|cs| {
        cs.iter()
            .map(|c| CheckRefDocOf {
                check: c.check.clone(),
                config: c.config.as_ref().map(inline),
            })
            .collect()
    })
}

fn list_to_template(l: &ListDoc) -> ListDocOf<TemplateForm> {
    ListDocOf {
        of: inline(&l.of),
        min_len: l.min_len,
        max_len: l.max_len,
        checks: checks_to_template(&l.checks),
    }
}

impl ToTemplate for ValueTypeDoc {
    type Template = ValueTypeTemplateDoc;

    fn to_template(&self) -> Self::Template {
        ValueTypeTemplateDoc {
            sig: self.sig.as_ref().map(inline),
            checks: checks_to_template(&self.checks),
            row: self.row.as_ref().map(inline),
            list: self.list.as_ref().map(|l| Box::new(list_to_template(l))),
        }
    }
}

impl ToTemplate for ColumnContractDoc {
    type Template = ColumnContractTemplateDoc;

    fn to_template(&self) -> Self::Template {
        ColumnContractTemplateDoc {
            occurs: self.occurs,
            value_type: inline(&self.value_type),
        }
    }
}

impl ToTemplate for RowContractDoc {
    type Template = RowContractTemplateDoc;

    fn to_template(&self) -> Self::Template {
        RowContractTemplateDoc {
            definitions: None,
            undeclared: self.undeclared,
            columns: self
                .columns
                .as_ref()
                .map(|cs| cs.iter().map(|(k, c)| (k.clone(), inline(c))).collect()),
        }
    }
}

impl ToTemplate for RowTransactionOpDoc {
    type Template = RowTransactionOpTemplateDoc;

    fn to_template(&self) -> Self::Template {
        RowTransactionOpTemplateDoc {
            process: self.process.clone(),
            config: self.config.as_ref().map(inline),
            accepts: self.accepts.as_ref().map(inline),
            yields: self.yields.as_ref().map(inline),
        }
    }
}

impl ToTemplate for RowTransactionContractDoc {
    type Template = RowTransactionContractTemplateDoc;

    fn to_template(&self) -> Self::Template {
        RowTransactionContractTemplateDoc {
            label: self.label.clone(),
            description: self.description.clone(),
            definitions: None,
            select: self.select.clone(),
            take: self.take.clone(),
            drop: self.drop.clone(),
            write: self.write.clone(),
            update: self.update.clone(),
            op: self.op.as_ref().map(ToTemplate::to_template),
            project: self.project.clone(),
            carry: self.carry,
        }
    }
}

impl ToTemplate for RowProcessFlowContractDoc {
    type Template = RowProcessFlowContractTemplateDoc;

    fn to_template(&self) -> Self::Template {
        RowProcessFlowContractTemplateDoc {
            label: self.label.clone(),
            description: self.description.clone(),
            definitions: None,
            accepts: self.accepts.as_ref().map(inline),
            yields: self.yields.as_ref().map(inline),
            stages: self
                .stages
                .as_ref()
                .map(|s| s.iter().map(ToTemplate::to_template).collect()),
        }
    }
}

impl ToTemplate for RowProcessSignatureDoc {
    type Template = RowProcessSignatureTemplateDoc;

    fn to_template(&self) -> Self::Template {
        RowProcessSignatureTemplateDoc {
            label: self.label.clone(),
            description: self.description.clone(),
            definitions: None,
            accepts: self.accepts.as_ref().map(inline),
            yields: self.yields.as_ref().map(inline),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::{
        fs,
        path::PathBuf,
    };

    use super::*;
    use crate::{
        DocPath,
        DocReader,
        ReadDoc,
        TemplateValues,
        WriteDoc,
        read_yaml_tree,
        template_to_doc,
        testing::StandInDefinitionJudge,
    };

    fn snippet(path: &str) -> String {
        let file = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../dev/fdl-book-snippets/snippets")
            .join(path);
        fs::read_to_string(&file).unwrap_or_else(|e| panic!("{}: {e}", file.display()))
    }

    fn read<T: ReadDoc>(text: &str) -> T {
        let mut r = DocReader::new();
        let node = read_yaml_tree(text).unwrap();
        let doc = T::read_doc(&node, &DocPath::root(), &mut r);
        r.finish(doc).unwrap_or_else(|e| panic!("{e}"))
    }

    #[test]
    fn doc_to_template_then_template_to_doc_is_the_document() {
        for id in ["b5-flow", "b6-flow", "b10-renames", "b12-flow"] {
            let doc: RowProcessFlowContractDoc = read(&snippet(&format!("examples/{id}.yaml")));
            let back = template_to_doc::<RowProcessFlowContractTemplateDoc>(
                &doc_to_template(&doc).write_doc(),
                &TemplateValues::new(),
                None,
                &StandInDefinitionJudge,
            )
            .unwrap();
            assert_eq!(back, doc, "{id}");
        }
        let sig: RowProcessSignatureDoc = read(
            "{label: L, accepts: {columns: {x: {type: {list: {of: {sig: f64}, checks: [{check: c}]}}}}}}",
        );
        let back = template_to_doc::<RowProcessSignatureTemplateDoc>(
            &doc_to_template(&sig).write_doc(),
            &TemplateValues::new(),
            None,
            &StandInDefinitionJudge,
        )
        .unwrap();
        assert_eq!(back, sig);
    }

    #[test]
    fn a_configs_ref_key_survives_the_round_trip() {
        let doc: RowTransactionContractDoc = read("{op: {process: p, config: {$ref: data}}}");
        let t = doc_to_template(&doc);
        let config = t.op.as_ref().unwrap().config.as_ref().unwrap().write_doc();
        assert!(config.get("$$ref").is_some());
        let back = template_to_doc::<RowTransactionContractTemplateDoc>(
            &t.write_doc(),
            &TemplateValues::new(),
            None,
            &StandInDefinitionJudge,
        )
        .unwrap();
        assert_eq!(back, doc);
    }
}
