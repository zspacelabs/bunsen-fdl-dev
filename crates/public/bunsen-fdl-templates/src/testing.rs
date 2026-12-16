//! Test support: [`StandInDefinitionJudge`], a stand-in for the contract
//! layer's [`DefinitionJudge`].

use crate::{
    AxisSizeDoc,
    ColumnContractDoc,
    DefinitionJudge,
    DocPath,
    DocProblem,
    DocProblemCode,
    OccursDoc,
    ResolvedDefinitionValue,
    RowContractDoc,
    SigDoc,
    TensorSigDoc,
    UndeclaredDoc,
    ValueTypeDoc,
};

/// A stand-in for the contract layer's [`DefinitionJudge`], for tests and
/// conformance runners, until a contracts crate gives the real one.
///
/// - `check_kind` applies the book's field rules for the definition kinds'
///   documents: a type has no more than one of `sig`, `row` and `list`
///   (`field_conflict`), and `checks` only beside `sig` (`misplaced_key`); a
///   tensor sig's dkind is its dtype's kind (`dkind_mismatch`, related: the
///   dtype), and it has no more than one of `rank` and `shape`
///   (`field_conflict`); limits are in order (`min_above_max`) and no `f64`
///   limit is NaN (`nan_limit`). At any depth.
/// - `fits` is the book's fit (Building a Flow, Fit): a sig's kind, ext type
///   name, and a tensor's dkind, dtype and rank are exact; axis sizes and
///   limits fit by inclusion; a column that may be absent doesn't fit one that
///   must be present; a closed row fits only a row that declares its columns.
///   Checks play no part.
#[derive(Debug, Clone, Copy, Default)]
pub struct StandInDefinitionJudge;

fn problem(
    path: DocPath,
    code: DocProblemCode,
    message: &str,
) -> DocProblem {
    DocProblem::new(path, code, message)
}

fn check_sig(
    sig: &SigDoc,
    path: &DocPath,
    out: &mut Vec<DocProblem>,
) {
    let p = path.key(sig.tag());
    match sig {
        SigDoc::Tensor(t) | SigDoc::TensorData(t) => {
            if t.dtype.dkind() != t.dkind {
                out.push(
                    problem(
                        p.key("dkind"),
                        DocProblemCode::DkindMismatch,
                        &format!(
                            "dtype {} is of kind {}, not {}",
                            t.dtype.name(),
                            t.dtype.dkind().name(),
                            t.dkind.name()
                        ),
                    )
                    .with_related(vec![p.key("dtype")]),
                );
            }
            if t.rank.is_some() && t.shape.is_some() {
                out.push(problem(
                    p,
                    DocProblemCode::FieldConflict,
                    "a tensor sig takes exactly one of rank and shape",
                ));
            }
        }
        SigDoc::I64 {
            min: Some(lo),
            max: Some(hi),
        } if lo > hi => out.push(problem(p, DocProblemCode::MinAboveMax, "min is above max")),
        SigDoc::U64 {
            min: Some(lo),
            max: Some(hi),
        } if lo > hi => out.push(problem(p, DocProblemCode::MinAboveMax, "min is above max")),
        SigDoc::F64 { min, max, .. } => {
            let mut ok = true;
            for (k, x) in [("min", min), ("max", max)] {
                if x.is_some_and(f64::is_nan) {
                    out.push(problem(
                        p.key(k),
                        DocProblemCode::NanLimit,
                        "an f64 limit is a number or an infinity, never NaN",
                    ));
                    ok = false;
                }
            }
            if let (true, Some(lo), Some(hi)) = (ok, min, max)
                && lo > hi
            {
                out.push(problem(p, DocProblemCode::MinAboveMax, "min is above max"));
            }
        }
        SigDoc::String {
            min_len: Some(lo),
            max_len: Some(hi),
        } if lo > hi => out.push(problem(
            p,
            DocProblemCode::MinAboveMax,
            "min_len is above max_len",
        )),
        _ => {}
    }
}

fn check_type(
    t: &ValueTypeDoc,
    path: &DocPath,
    out: &mut Vec<DocProblem>,
) {
    let forms = [t.sig.is_some(), t.row.is_some(), t.list.is_some()]
        .into_iter()
        .filter(|x| *x)
        .count();
    if forms > 1 {
        out.push(problem(
            path.clone(),
            DocProblemCode::FieldConflict,
            "a type is one of a leaf (sig), a row or a list",
        ));
        return;
    }
    if t.checks.is_some() && t.sig.is_none() {
        out.push(problem(
            path.key("checks"),
            DocProblemCode::MisplacedKey,
            "checks attach to a leaf (sig), or go inside a list",
        ));
    }
    if let Some(s) = &t.sig {
        check_sig(s, &path.key("sig"), out);
    }
    if let Some(r) = &t.row {
        check_row(r, &path.key("row"), out);
    }
    if let Some(l) = &t.list {
        let lp = path.key("list");
        if let (Some(lo), Some(hi)) = (l.min_len, l.max_len)
            && lo > hi
        {
            out.push(problem(
                lp.clone(),
                DocProblemCode::MinAboveMax,
                "min_len is above max_len",
            ));
        }
        check_type(&l.of, &lp.key("of"), out);
    }
}

fn check_column(
    c: &ColumnContractDoc,
    path: &DocPath,
    out: &mut Vec<DocProblem>,
) {
    check_type(&c.value_type, &path.key("type"), out);
}

fn check_row(
    r: &RowContractDoc,
    path: &DocPath,
    out: &mut Vec<DocProblem>,
) {
    for (name, c) in r.columns.iter().flatten() {
        check_column(c, &path.key("columns").key(name), out);
    }
}

/// A limit pair within another: each of the outer's ends holds the inner's.
fn within<T: PartialOrd>(
    (lo, hi): (Option<T>, Option<T>),
    (outer_lo, outer_hi): (Option<T>, Option<T>),
) -> bool {
    let lo_ok = match (&lo, &outer_lo) {
        (_, None) => true,
        (Some(a), Some(b)) => a >= b,
        (None, Some(_)) => false,
    };
    let hi_ok = match (&hi, &outer_hi) {
        (_, None) => true,
        (Some(a), Some(b)) => a <= b,
        (None, Some(_)) => false,
    };
    lo_ok && hi_ok
}

fn tensor_fits(
    a: &TensorSigDoc,
    b: &TensorSigDoc,
) -> bool {
    let (x, y) = (a.axes(), b.axes());
    a.dkind == b.dkind
        && a.dtype == b.dtype
        && x.len() == y.len()
        && x.iter()
            .zip(&y)
            .all(|(p, q)| *q == AxisSizeDoc::Any || p == q)
}

fn sig_fits(
    a: &SigDoc,
    b: &SigDoc,
) -> bool {
    match (a, b) {
        (SigDoc::Tensor(x), SigDoc::Tensor(y)) | (SigDoc::TensorData(x), SigDoc::TensorData(y)) => {
            tensor_fits(x, y)
        }
        (SigDoc::Ext { type_name: x }, SigDoc::Ext { type_name: y }) => x == y,
        (SigDoc::I64 { min, max }, SigDoc::I64 { min: lo, max: hi }) => {
            within((*min, *max), (*lo, *hi))
        }
        (SigDoc::U64 { min, max }, SigDoc::U64 { min: lo, max: hi }) => {
            within((*min, *max), (*lo, *hi))
        }
        (
            SigDoc::F64 { min, max, finite },
            SigDoc::F64 {
                min: lo,
                max: hi,
                finite: f,
            },
        ) => within((*min, *max), (*lo, *hi)) && (*f != Some(true) || *finite == Some(true)),
        (
            SigDoc::String { min_len, max_len },
            SigDoc::String {
                min_len: lo,
                max_len: hi,
            },
        ) => within((*min_len, *max_len), (*lo, *hi)),
        _ => a.tag() == b.tag(),
    }
}

fn type_fits(
    a: &ValueTypeDoc,
    b: &ValueTypeDoc,
) -> bool {
    match (a, b) {
        (ValueTypeDoc { list: Some(x), .. }, ValueTypeDoc { list: Some(y), .. }) => {
            within((x.min_len, x.max_len), (y.min_len, y.max_len)) && type_fits(&x.of, &y.of)
        }
        (
            ValueTypeDoc {
                list: None,
                row: Some(x),
                ..
            },
            ValueTypeDoc {
                list: None,
                row: Some(y),
                ..
            },
        ) => row_fits(x, y),
        (
            ValueTypeDoc {
                list: None,
                row: None,
                sig: Some(x),
                ..
            },
            ValueTypeDoc {
                list: None,
                row: None,
                sig: Some(y),
                ..
            },
        ) => sig_fits(x, y),
        _ => false,
    }
}

fn always(c: &ColumnContractDoc) -> bool {
    c.occurs != Some(OccursDoc::Maybe)
}

fn column_fits(
    a: &ColumnContractDoc,
    b: &ColumnContractDoc,
) -> bool {
    (!always(b) || always(a)) && type_fits(&a.value_type, &b.value_type)
}

fn row_fits(
    a: &RowContractDoc,
    b: &RowContractDoc,
) -> bool {
    let open = |r: &RowContractDoc| r.undeclared == Some(UndeclaredDoc::Allow);
    let none = Default::default();
    let (xs, ys) = (
        a.columns.as_ref().unwrap_or(&none),
        b.columns.as_ref().unwrap_or(&none),
    );
    let declared = ys.iter().all(|(name, c2)| match xs.get(name) {
        Some(c1) => column_fits(c1, c2),
        None => !always(c2) && !open(a),
    });
    let kept = open(b) || xs.keys().all(|name| ys.contains_key(name));
    declared && kept && (!open(a) || open(b))
}

impl DefinitionJudge for StandInDefinitionJudge {
    fn check_kind(
        &self,
        value: &ResolvedDefinitionValue,
        path: &DocPath,
    ) -> Vec<DocProblem> {
        let mut out = vec![];
        match value {
            ResolvedDefinitionValue::Sig(s) => check_sig(s, path, &mut out),
            ResolvedDefinitionValue::Type(t) => check_type(t, path, &mut out),
            ResolvedDefinitionValue::Column(c) => check_column(c, path, &mut out),
            ResolvedDefinitionValue::Row(r) => check_row(r, path, &mut out),
            ResolvedDefinitionValue::Config(_) => {}
        }
        out
    }

    fn fits(
        &self,
        value: &ResolvedDefinitionValue,
        bound: &ResolvedDefinitionValue,
    ) -> bool {
        use ResolvedDefinitionValue as V;
        match (value, bound) {
            (V::Sig(a), V::Sig(b)) => sig_fits(a, b),
            (V::Type(a), V::Type(b)) => type_fits(a, b),
            (V::Column(a), V::Column(b)) => column_fits(a, b),
            (V::Row(a), V::Row(b)) => row_fits(a, b),
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        DocReader,
        ReadDoc,
        read_yaml_tree,
    };

    fn read<T: ReadDoc>(text: &str) -> T {
        let mut r = DocReader::new();
        let node = read_yaml_tree(text).unwrap();
        let v = T::read_doc(&node, &DocPath::root(), &mut r);
        r.finish(v).unwrap()
    }

    fn sig(text: &str) -> ResolvedDefinitionValue {
        ResolvedDefinitionValue::Sig(read(text))
    }

    fn ty(text: &str) -> ResolvedDefinitionValue {
        ResolvedDefinitionValue::Type(read(text))
    }

    fn checked(v: &ResolvedDefinitionValue) -> Vec<(String, DocProblemCode)> {
        StandInDefinitionJudge
            .check_kind(v, &DocPath::parse("v"))
            .iter()
            .map(|p| (p.path.to_string(), p.code))
            .collect()
    }

    #[test]
    fn the_field_rules_of_the_definition_kinds() {
        use DocProblemCode::*;
        let at = |p: &str, c| (p.to_string(), c);
        assert_eq!(
            checked(&sig("{f64: {min: 2, max: 1}}")),
            [at("v.f64", MinAboveMax)]
        );
        assert_eq!(
            checked(&sig("{f64: {min: .nan}}")),
            [at("v.f64.min", NanLimit)]
        );
        assert_eq!(
            checked(&sig("{i64: {min: 2, max: 1}}")),
            [at("v.i64", MinAboveMax)]
        );
        assert_eq!(
            checked(&sig("{u64: {min: 2, max: 1}}")),
            [at("v.u64", MinAboveMax)]
        );
        assert_eq!(
            checked(&sig("{string: {min_len: 2, max_len: 1}}")),
            [at("v.string", MinAboveMax)]
        );
        assert_eq!(
            checked(&sig(
                "{tensor: {dkind: float, dtype: f32, rank: 1, shape: [1]}}"
            )),
            [at("v.tensor", FieldConflict)]
        );
        assert_eq!(
            checked(&sig("{tensor_data: {dkind: int, dtype: f32, rank: 1}}")),
            [at("v.tensor_data.dkind", DkindMismatch)]
        );
        let problems = StandInDefinitionJudge.check_kind(
            &sig("{tensor: {dkind: bool, dtype: u8, rank: 1}}"),
            &DocPath::parse("v"),
        );
        assert_eq!(problems[0].related, [DocPath::parse("v.tensor.dtype")]);
        assert_eq!(
            checked(&ty("{sig: f64, row: {}}")),
            [at("v", FieldConflict)]
        );
        assert_eq!(
            checked(&ty("{row: {}, checks: []}")),
            [at("v.checks", MisplacedKey)]
        );
        assert_eq!(
            checked(&ty(
                "{list: {of: {sig: {f64: {min: 1, max: 0}}}, min_len: 3, max_len: 1}}"
            )),
            [
                at("v.list", MinAboveMax),
                at("v.list.of.sig.f64", MinAboveMax)
            ]
        );
        let row = ResolvedDefinitionValue::Row(read(
            "{columns: {x: {type: {sig: f64, list: {of: {sig: f64}}}}}}",
        ));
        assert_eq!(checked(&row), [at("v.columns.x.type", FieldConflict)]);
        assert_eq!(checked(&sig("{f64: {min: 0, max: 1}}")), []);
        assert_eq!(
            checked(&ResolvedDefinitionValue::Config(
                crate::ConfigValue::default()
            )),
            []
        );
    }

    #[test]
    fn fit_is_the_books() {
        let fits = |a: &ResolvedDefinitionValue, b: &ResolvedDefinitionValue| {
            StandInDefinitionJudge.fits(a, b)
        };
        assert!(fits(
            &sig("{f64: {min: 0, max: 1}}"),
            &sig("{f64: {min: 0, max: 4}}")
        ));
        assert!(!fits(
            &sig("{f64: {min: 0, max: 4}}"),
            &sig("{f64: {min: 0, max: 1}}")
        ));
        assert!(!fits(&sig("f64"), &sig("{f64: {max: 1}}")));
        assert!(!fits(&sig("f64"), &sig("{f64: {finite: true}}")));
        assert!(fits(&sig("{f64: {finite: true}}"), &sig("f64")));
        assert!(!fits(&sig("f64"), &sig("bool")));
        assert!(fits(&sig("unit"), &sig("unit")));
        let t = |s: &str| sig(&format!("{{tensor: {{dkind: float, dtype: f32, {s}}}}}"));
        assert!(fits(&t("shape: [3, 4]"), &t("rank: 2")));
        assert!(fits(&t("shape: [3, 4]"), &t("shape: [3, _]")));
        assert!(!fits(&t("rank: 2"), &t("shape: [3, _]")));
        assert!(!fits(&t("rank: 3"), &t("rank: 2")));
        assert!(!fits(
            &t("rank: 3"),
            &sig("{tensor: {dkind: float, dtype: f64, rank: 3}}")
        ));
        assert!(fits(
            &ty("{list: {of: {sig: f64}, max_len: 2}}"),
            &ty("{list: {of: {sig: f64}}}")
        ));
        assert!(!fits(&ty("{sig: f64}"), &ty("{row: {}}")));
        let row = |s: &str| ResolvedDefinitionValue::Row(read(s));
        assert!(fits(
            &row("{columns: {a: {type: {sig: f64}}}}"),
            &row("{columns: {a: {type: {sig: f64}}, b: {occurs: maybe, type: {sig: f64}}}}")
        ));
        assert!(!fits(
            &row("{columns: {a: {type: {sig: f64}}}}"),
            &row("{}")
        ));
        assert!(fits(
            &row("{columns: {a: {type: {sig: f64}}}}"),
            &row("{undeclared: allow}")
        ));
        assert!(!fits(&row("{undeclared: allow}"), &row("{}")));
        let col = |s: &str| ResolvedDefinitionValue::Column(read(s));
        assert!(!fits(
            &col("{occurs: maybe, type: {sig: f64}}"),
            &col("{type: {sig: f64}}")
        ));
        assert!(fits(
            &col("{type: {sig: f64}}"),
            &col("{occurs: maybe, type: {sig: f64}}")
        ));
        assert!(!fits(&sig("f64"), &ty("{sig: f64}")));
    }
}
