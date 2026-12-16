//! `SigDoc`, `TensorSigDoc` and `AxisSizeDoc`.

use bunsen_fdl_base::{
    TensorDKind,
    TensorDType,
};

use crate::{
    DocNode,
    DocNodeValue,
    DocPart,
    DocPath,
    DocProblem,
    DocProblemCode,
    DocReader,
    MapFields,
    ReadDoc,
    WriteDoc,
    doc_form::put,
};

/// A written Sig, tagged by key. A kind with no fields, or none given, may be
/// written as its bare tag: `{f64: {}}`, `{f64: null}` and `f64` are one sig.
///
/// A sig holds no slot: it is a leaf of the template form. Its reader
/// applies the form's rules, and these field rules too, since they are read
/// off one node: a dtype is one of fdl's ([`TensorDType`]), a dkind one of
/// fdl's kinds and its dtype's kind, and a tensor has at least one axis.
/// "Exactly one of `rank` and `shape`" beyond "at least one", limits in
/// order, and no NaN limit are `doc_to_ir`'s.
#[derive(Debug, Clone, PartialEq)]
pub enum SigDoc {
    /// `{tensor: {dkind, dtype, rank | shape}}`.
    Tensor(TensorSigDoc),
    /// `{tensor_data: {dkind, dtype, rank | shape}}`.
    TensorData(TensorSigDoc),
    /// `bool`.
    Bool,
    /// `{i64: {min?, max?}}`, or `i64`.
    I64 {
        /// Lower limit.
        min: Option<i64>,
        /// Upper limit.
        max: Option<i64>,
    },
    /// `{u64: {min?, max?}}`, or `u64`.
    U64 {
        /// Lower limit.
        min: Option<u64>,
        /// Upper limit.
        max: Option<u64>,
    },
    /// `{f64: {min?, max?, finite?}}`, or `f64`.
    F64 {
        /// Lower limit.
        min: Option<f64>,
        /// Upper limit.
        max: Option<f64>,
        /// Whether the value must be finite. Omitted: `false`.
        finite: Option<bool>,
    },
    /// `{string: {min_len?, max_len?}}`, or `string`.
    String {
        /// Shortest length.
        min_len: Option<u64>,
        /// Longest length.
        max_len: Option<u64>,
    },
    /// `value_node`.
    ValueNode,
    /// `{ext: {type_name}}`.
    Ext {
        /// An external type's registered name.
        type_name: String,
    },
    /// `unit`.
    Unit,
}

/// The fields of a tensor or tensor-data sig.
#[derive(Debug, Clone, PartialEq)]
pub struct TensorSigDoc {
    /// The element kind: its dtype's kind.
    pub dkind: TensorDKind,
    /// One of fdl's dtypes.
    pub dtype: TensorDType,
    /// The number of axes, each of any size; at least one.
    pub rank: Option<u64>,
    /// One size per axis; at least one axis.
    pub shape: Option<Vec<AxisSizeDoc>>,
}

/// A written axis size: a non-negative integer, or `_`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AxisSizeDoc {
    /// A fixed size.
    Fixed(u64),
    /// `_`: any size.
    Any,
}

/// Every sig tag, in the order a refusal lists them.
const SIG_TAGS: &[&str] = &[
    "tensor",
    "tensor_data",
    "ext",
    "unit",
    "bool",
    "i64",
    "u64",
    "f64",
    "string",
    "value_node",
];

/// Why a `tensor` or `tensor_data` of rank 0 is refused, for now.
const NO_RANK_ZERO: &str =
    "no rank 0, for now: burn, the value library, has no rank-0 tensor; give it at least one axis";

impl SigDoc {
    /// The sig's tag: `tensor`, `f64`, ….
    pub fn tag(&self) -> &'static str {
        match self {
            Self::Tensor(_) => "tensor",
            Self::TensorData(_) => "tensor_data",
            Self::Bool => "bool",
            Self::I64 { .. } => "i64",
            Self::U64 { .. } => "u64",
            Self::F64 { .. } => "f64",
            Self::String { .. } => "string",
            Self::ValueNode => "value_node",
            Self::Ext { .. } => "ext",
            Self::Unit => "unit",
        }
    }

    /// The sig a bare tag stands for: a kind with no fields given.
    fn bare(tag: &str) -> Option<Self> {
        Some(match tag {
            "bool" => Self::Bool,
            "i64" => Self::I64 {
                min: None,
                max: None,
            },
            "u64" => Self::U64 {
                min: None,
                max: None,
            },
            "f64" => Self::F64 {
                min: None,
                max: None,
                finite: None,
            },
            "string" => Self::String {
                min_len: None,
                max_len: None,
            },
            "value_node" => Self::ValueNode,
            "unit" => Self::Unit,
            _ => return None,
        })
    }
}

impl TensorSigDoc {
    /// The axes the sig states: `shape`, or `rank` axes of any size.
    pub fn axes(&self) -> Vec<AxisSizeDoc> {
        match (&self.shape, self.rank) {
            (Some(shape), _) => shape.clone(),
            (None, Some(rank)) => vec![AxisSizeDoc::Any; rank as usize],
            (None, None) => vec![],
        }
    }
}

fn read_element(
    body: &DocNode,
    fields: &MapFields<'_>,
    p: &DocPath,
    reader: &mut DocReader,
) -> Option<(TensorDKind, TensorDType)> {
    let dkind_path = p.key("dkind");
    let dtype_path = p.key("dtype");
    let dkind = match fields.get("dkind") {
        None => {
            reader.refuse(
                Some(body),
                &dkind_path,
                DocProblemCode::MissingField,
                "dkind is required: one of fdl's element kinds (float, int, bool)",
            );
            None
        }
        Some(n) => match n.as_text() {
            Some(t) => match TensorDKind::from_name(t) {
                Some(k) => Some(k),
                None => {
                    reader.refuse(
                        Some(n),
                        &dkind_path,
                        DocProblemCode::UnknownVariant,
                        format!("dkind '{t}' is not one of fdl's element kinds: float, int, bool"),
                    );
                    None
                }
            },
            None => {
                reader.wrong_kind(n, &dkind_path, "an element kind: float, int or bool");
                None
            }
        },
    };
    let names: Vec<&str> = TensorDType::ALL.iter().map(|d| d.name()).collect();
    let dtype = match fields.get("dtype") {
        None => {
            reader.refuse(
                Some(body),
                &dtype_path,
                DocProblemCode::MissingField,
                "dtype is required: one of fdl's dtypes",
            );
            None
        }
        Some(n) => match n.as_text() {
            Some(t) => match TensorDType::from_name(t) {
                Some(d) => Some(d),
                None => {
                    reader.refuse(
                        Some(n),
                        &dtype_path,
                        DocProblemCode::UnknownDtype,
                        format!(
                            "dtype '{t}' is not one of fdl's dtypes: {}",
                            names.join(", ")
                        ),
                    );
                    None
                }
            },
            None => {
                reader.wrong_kind(n, &dtype_path, "one of fdl's dtypes");
                None
            }
        },
    };
    let (dkind, dtype) = (dkind?, dtype?);
    if dtype.dkind() != dkind {
        reader.push(
            DocProblem::new(
                dkind_path,
                DocProblemCode::DkindMismatch,
                format!(
                    "dtype {} is of kind {}, not {}",
                    dtype.name(),
                    dtype.dkind().name(),
                    dkind.name()
                ),
            )
            .with_related(vec![dtype_path])
            .with_source(fields.get("dkind").and_then(|n| n.source)),
        );
        return None;
    }
    Some((dkind, dtype))
}

fn read_rank(
    node: &DocNode,
    path: &DocPath,
    reader: &mut DocReader,
) -> Option<u64> {
    let rank = reader.integer_in(node, path, 0, i64::MAX, "a rank, a positive integer")?;
    if rank == 0 {
        reader.refuse(Some(node), path, DocProblemCode::RankZero, NO_RANK_ZERO);
        return None;
    }
    Some(rank as u64)
}

fn read_shape(
    node: &DocNode,
    path: &DocPath,
    reader: &mut DocReader,
) -> Option<Vec<AxisSizeDoc>> {
    let items = reader.list(
        node,
        path,
        "a shape, a list of one size or _ per axis, such as [3, _, _]",
    )?;
    if items.is_empty() {
        reader.refuse(Some(node), path, DocProblemCode::RankZero, NO_RANK_ZERO);
        return None;
    }
    let mut out = Vec::with_capacity(items.len());
    let mut ok = true;
    for (i, a) in items.iter().enumerate() {
        let p = path.index(i);
        match &a.value {
            DocNodeValue::Text(t) if t == "_" => out.push(AxisSizeDoc::Any),
            DocNodeValue::Text(t) => {
                reader.refuse(
                    Some(a),
                    &p,
                    DocProblemCode::NamedAxis,
                    format!(
                        "axis '{t}': an axis is a size or _; named axes are not part of fdl yet"
                    ),
                );
                ok = false;
            }
            _ => {
                match reader.integer_in(a, &p, 0, i64::MAX, "an axis, a non-negative integer or _")
                {
                    Some(n) => out.push(AxisSizeDoc::Fixed(n as u64)),
                    None => ok = false,
                }
            }
        }
    }
    ok.then_some(out)
}

fn read_tensor(
    body: &DocNode,
    p: &DocPath,
    reader: &mut DocReader,
) -> Option<TensorSigDoc> {
    let fields = reader.map(
        body,
        p,
        &["dkind", "dtype", "rank", "shape"],
        "a map {dkind, dtype, rank | shape}",
    )?;
    let element = read_element(body, &fields, p, reader);
    let (rank, shape) = (fields.get("rank"), fields.get("shape"));
    if rank.is_none() && shape.is_none() {
        reader.refuse(
            Some(body),
            p,
            DocProblemCode::MissingField,
            "a tensor sig takes one of rank and shape",
        );
        return None;
    }
    let rank = match rank {
        Some(n) => Some(read_rank(n, &p.key("rank"), reader)?),
        None => None,
    };
    let shape = match shape {
        Some(n) => Some(read_shape(n, &p.key("shape"), reader)?),
        None => None,
    };
    let (dkind, dtype) = element?;
    Some(TensorSigDoc {
        dkind,
        dtype,
        rank,
        shape,
    })
}

fn read_limits(
    tag: &str,
    body: &DocNode,
    p: &DocPath,
    reader: &mut DocReader,
) -> Option<SigDoc> {
    let keys: &[&str] = match tag {
        "i64" | "u64" => &["min", "max"],
        "f64" => &["min", "max", "finite"],
        "string" => &["min_len", "max_len"],
        _ => &[],
    };
    if body.is_null() {
        return SigDoc::bare(tag);
    }
    let wanted = if keys.is_empty() {
        format!("{tag} takes no fields")
    } else {
        format!("{tag} takes {{{}?}}", keys.join("?, "))
    };
    let fields = reader.map(body, p, keys, &wanted)?;
    let mut ok = true;
    let mut get = |k: &str, read: &mut dyn FnMut(&DocNode, &DocPath, &mut DocReader) -> bool| {
        if let Some(n) = fields.given(k) {
            ok &= read(n, &p.key(k), reader);
        }
    };
    let sig = match tag {
        "i64" => {
            let (mut min, mut max) = (None, None);
            get("min", &mut |n, at, r| {
                min = r.integer(n, at);
                min.is_some()
            });
            get("max", &mut |n, at, r| {
                max = r.integer(n, at);
                max.is_some()
            });
            SigDoc::I64 { min, max }
        }
        "u64" => {
            let (mut min, mut max) = (None, None);
            get("min", &mut |n, at, r| {
                min = r.natural(n, at);
                min.is_some()
            });
            get("max", &mut |n, at, r| {
                max = r.natural(n, at);
                max.is_some()
            });
            SigDoc::U64 { min, max }
        }
        "f64" => {
            let (mut min, mut max, mut finite) = (None, None, None);
            get("min", &mut |n, at, r| {
                min = r.float(n, at);
                min.is_some()
            });
            get("max", &mut |n, at, r| {
                max = r.float(n, at);
                max.is_some()
            });
            get("finite", &mut |n, at, r| {
                finite = r.bool(n, at);
                finite.is_some()
            });
            SigDoc::F64 { min, max, finite }
        }
        "string" => {
            let (mut min_len, mut max_len) = (None, None);
            get("min_len", &mut |n, at, r| {
                min_len = r.natural(n, at);
                min_len.is_some()
            });
            get("max_len", &mut |n, at, r| {
                max_len = r.natural(n, at);
                max_len.is_some()
            });
            SigDoc::String { min_len, max_len }
        }
        other => SigDoc::bare(other)?,
    };
    ok.then_some(sig)
}

impl ReadDoc for SigDoc {
    fn read_doc(
        node: &DocNode,
        path: &DocPath,
        reader: &mut DocReader,
    ) -> Option<Self> {
        let one_of = format!("exactly one of: {}", SIG_TAGS.join(", "));
        let (tag, body) = match &node.value {
            DocNodeValue::Text(tag) if Self::bare(tag).is_some() => return Self::bare(tag),
            DocNodeValue::Map(entries) if entries.len() == 1 => (&entries[0].0.name, &entries[0].1),
            DocNodeValue::Map(_) => {
                reader.refuse(
                    Some(node),
                    path,
                    DocProblemCode::NotOneVariant,
                    format!("a sig is {one_of}"),
                );
                return None;
            }
            _ => {
                reader.wrong_kind(
                    node,
                    path,
                    &format!("a sig: a bare scalar kind, or a map of {one_of}"),
                );
                return None;
            }
        };
        let p = path.key(tag);
        match tag.as_str() {
            "tensor" | "tensor_data" | "ext" if !matches!(body.value, DocNodeValue::Map(_)) => {
                reader.wrong_kind(body, &p, "a map");
                None
            }
            "tensor" => read_tensor(body, &p, reader).map(Self::Tensor),
            "tensor_data" => read_tensor(body, &p, reader).map(Self::TensorData),
            "ext" => {
                let fields = reader.map(body, &p, &["type_name"], "a map {type_name}")?;
                let at = p.key("type_name");
                match fields.get("type_name") {
                    None => {
                        reader.refuse(
                            Some(body),
                            &at,
                            DocProblemCode::MissingField,
                            "type_name is required (a string)",
                        );
                        None
                    }
                    Some(n) => match n.as_text() {
                        Some(t) if !t.is_empty() => Some(Self::Ext {
                            type_name: t.to_string(),
                        }),
                        _ => {
                            reader.wrong_kind(n, &at, "a type name, non-empty text");
                            None
                        }
                    },
                }
            }
            "unit" => {
                let empty = body.is_null() || body.entries().is_some_and(|e| e.is_empty());
                if !empty {
                    reader.wrong_kind(body, &p, "nothing: unit takes no fields");
                    return None;
                }
                Some(Self::Unit)
            }
            "bool" | "value_node" | "i64" | "u64" | "f64" | "string" => {
                read_limits(tag, body, &p, reader)
            }
            _ => {
                reader.refuse(
                    Some(node),
                    &p,
                    DocProblemCode::UnknownVariant,
                    format!(
                        "unknown sig '{tag}'; expected one of: {}",
                        SIG_TAGS.join(", ")
                    ),
                );
                None
            }
        }
    }
}

fn write_tensor(t: &TensorSigDoc) -> DocNode {
    let mut out = vec![
        ("dkind".to_string(), DocNode::text(t.dkind.name())),
        ("dtype".to_string(), DocNode::text(t.dtype.name())),
    ];
    put(&mut out, "rank", &t.rank, |r| DocNode::integer(*r as i64));
    put(&mut out, "shape", &t.shape, |s| {
        DocNode::list(s.iter().map(|a| match a {
            AxisSizeDoc::Fixed(n) => DocNode::integer(*n as i64),
            AxisSizeDoc::Any => DocNode::text("_"),
        }))
    });
    DocNode::map(out)
}

impl WriteDoc for SigDoc {
    fn write_doc(&self) -> DocNode {
        let tag = self.tag().to_string();
        let mut fields = vec![];
        match self {
            Self::Tensor(t) | Self::TensorData(t) => {
                return DocNode::map([(tag, write_tensor(t))]);
            }
            Self::Ext { type_name } => {
                return DocNode::map([(
                    tag,
                    DocNode::map([("type_name".to_string(), DocNode::text(type_name))]),
                )]);
            }
            Self::I64 { min, max } => {
                put(&mut fields, "min", min, |x| DocNode::integer(*x));
                put(&mut fields, "max", max, |x| DocNode::integer(*x));
            }
            Self::U64 { min, max } => {
                put(&mut fields, "min", min, |x| DocNode::integer(*x as i64));
                put(&mut fields, "max", max, |x| DocNode::integer(*x as i64));
            }
            Self::F64 { min, max, finite } => {
                put(&mut fields, "min", min, |x| DocNode::float(*x));
                put(&mut fields, "max", max, |x| DocNode::float(*x));
                put(&mut fields, "finite", finite, |b| DocNode::bool(*b));
            }
            Self::String { min_len, max_len } => {
                put(&mut fields, "min_len", min_len, |x| {
                    DocNode::integer(*x as i64)
                });
                put(&mut fields, "max_len", max_len, |x| {
                    DocNode::integer(*x as i64)
                });
            }
            Self::Bool | Self::ValueNode | Self::Unit => {}
        }
        if fields.is_empty() {
            DocNode::text(tag)
        } else {
            DocNode::map([(tag, DocNode::map(fields))])
        }
    }
}

impl DocPart for SigDoc {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_yaml_tree;

    fn read(text: &str) -> (Option<SigDoc>, Vec<(String, DocProblemCode)>) {
        let node = read_yaml_tree(text).unwrap();
        let mut r = DocReader::new();
        let sig = SigDoc::read_doc(&node, &DocPath::root().key("sig"), &mut r);
        let problems = r
            .problems()
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect();
        (sig, problems)
    }

    fn codes(text: &str) -> Vec<(String, DocProblemCode)> {
        read(text).1
    }

    fn at(
        path: &str,
        code: DocProblemCode,
    ) -> (String, DocProblemCode) {
        (path.to_string(), code)
    }

    #[test]
    fn a_bare_tag_and_an_empty_map_are_one_sig() {
        assert_eq!(read("f64").0, read("{f64: {}}").0);
        assert_eq!(read("f64").0, read("{f64: null}").0);
        assert_eq!(read("unit").0, Some(SigDoc::Unit));
        assert_eq!(read("{unit: {}}").0, Some(SigDoc::Unit));
        assert_eq!(read("{f64: {min: ~}}").0, read("f64").0);
    }

    #[test]
    fn a_sig_writes_back_to_what_it_read() {
        for text in [
            "{tensor: {dkind: float, dtype: f32, rank: 3}}",
            "{tensor_data: {dkind: int, dtype: u8, shape: [3, _, 64]}}",
            "{f64: {min: 0, max: .inf, finite: true}}",
            "{i64: {min: -3}}",
            "{u64: {max: 7}}",
            "{string: {max_len: 8}}",
            "{ext: {type_name: model}}",
            "value_node",
            "bool",
        ] {
            let (sig, problems) = read(text);
            assert!(problems.is_empty(), "{text}: {problems:?}");
            let sig = sig.unwrap();
            let mut r = DocReader::new();
            let back = SigDoc::read_doc(&sig.write_doc(), &DocPath::root(), &mut r);
            assert_eq!(back.as_ref(), Some(&sig), "{text}");
        }
    }

    #[test]
    fn a_bad_sig_is_refused_at_its_path() {
        use DocProblemCode::*;
        assert_eq!(codes("f32"), [at("sig", WrongKind)]);
        assert_eq!(codes("tensor"), [at("sig", WrongKind)]);
        assert_eq!(codes("{f32: {}}"), [at("sig.f32", UnknownVariant)]);
        assert_eq!(codes("{f64: {}, i64: {}}"), [at("sig", NotOneVariant)]);
        assert_eq!(codes("{f64: {min: '0'}}"), [at("sig.f64.min", WrongKind)]);
        assert_eq!(codes("{f64: {max: inf}}"), [at("sig.f64.max", WrongKind)]);
        assert_eq!(codes("{u64: {min: -1}}"), [at("sig.u64.min", WrongKind)]);
        assert_eq!(codes("{u64: {max: 1_000}}"), [at("sig.u64.max", WrongKind)]);
        assert_eq!(
            codes("{i64: {max: 1.0e19}}"),
            [at("sig.i64.max", IntegerOutOfRange)]
        );
        assert_eq!(codes("{f64: [1]}"), [at("sig.f64", WrongKind)]);
        assert_eq!(codes("{f64: {lo: 1}}"), [at("sig.f64.lo", UnknownKey)]);
        assert_eq!(codes("{unit: 3}"), [at("sig.unit", WrongKind)]);
        assert_eq!(codes("{tensor: 3}"), [at("sig.tensor", WrongKind)]);
        assert_eq!(codes("{ext: {}}"), [at("sig.ext.type_name", MissingField)]);
        assert_eq!(
            codes("{ext: {type_name: ''}}"),
            [at("sig.ext.type_name", WrongKind)]
        );
    }

    #[test]
    fn a_tensor_sig_takes_fdls_dtypes_and_kinds() {
        use DocProblemCode::*;
        assert_eq!(
            codes("{tensor: {dkind: float, shape: [h, 2], extra: 1}}"),
            [
                at("sig.tensor.extra", UnknownKey),
                at("sig.tensor.dtype", MissingField),
                at("sig.tensor.shape[0]", NamedAxis),
            ]
        );
        assert_eq!(
            codes("{tensor: {dkind: uint, dtype: q8, rank: 1}}"),
            [
                at("sig.tensor.dkind", UnknownVariant),
                at("sig.tensor.dtype", UnknownDtype)
            ]
        );
        let (sig, problems) = read("{tensor: {dkind: int, dtype: f32, rank: 1}}");
        assert_eq!(sig, None);
        assert_eq!(problems, [at("sig.tensor.dkind", DkindMismatch)]);
        let node = read_yaml_tree("{tensor: {dkind: int, dtype: f32, rank: 1}}").unwrap();
        let mut r = DocReader::new();
        SigDoc::read_doc(&node, &DocPath::root(), &mut r);
        assert_eq!(r.problems()[0].related, [DocPath::parse("tensor.dtype")]);
        assert_eq!(
            codes("{tensor: {dkind: 1, dtype: [f32], rank: 1}}"),
            [
                at("sig.tensor.dkind", WrongKind),
                at("sig.tensor.dtype", WrongKind)
            ]
        );
        for dtype in TensorDType::ALL {
            let text = format!(
                "{{tensor: {{dkind: {}, dtype: {}, rank: 1}}}}",
                dtype.dkind().name(),
                dtype.name()
            );
            assert_eq!(codes(&text), [], "{text}");
        }
    }

    #[test]
    fn a_tensor_has_at_least_one_axis() {
        use DocProblemCode::*;
        assert_eq!(
            codes("{tensor: {dkind: float, dtype: f32, rank: 0}}"),
            [at("sig.tensor.rank", RankZero)]
        );
        assert_eq!(
            codes("{tensor_data: {dkind: float, dtype: f32, shape: []}}"),
            [at("sig.tensor_data.shape", RankZero)]
        );
        assert_eq!(
            codes("{tensor: {dkind: float, dtype: f32}}"),
            [at("sig.tensor", MissingField)]
        );
        assert_eq!(
            codes("{tensor: {dkind: float, dtype: f32, rank: -1}}"),
            [at("sig.tensor.rank", WrongKind)]
        );
        let (sig, _) = read("{tensor: {dkind: float, dtype: f32, rank: 2}}");
        let Some(SigDoc::Tensor(t)) = sig else {
            panic!()
        };
        assert_eq!(t.axes(), [AxisSizeDoc::Any, AxisSizeDoc::Any]);
    }
}
