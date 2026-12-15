//! Every `BunsenError` this crate builds: the one module that touches them.

// The crate docs' "Errors" section says why this is one module: bunsen's
// errors are being rebuilt upstream, and the port at the next bunsen release
// should change this file and the `BunsenResult` in signatures, and nothing
// else.

use bunsen::{
    errors::{
        BunsenError,
        BunsenErrorKind,
        BunsenResult,
    },
    public::burn::tensor::DType,
};
use bunsen_fdl_base::{
    IntoRowPath,
    RowNameError,
    RowPath,
    RowValueRefusal,
};

use crate::{
    row_access_error::{
        RowAccessError,
        RowAccessProblem,
    },
    row_value::RowValueKind,
};

/// A structural refusal at `path`: `Lookup` for
/// [`Absent`](RowAccessProblem::Absent), `Illegal` otherwise, with a
/// [`RowAccessError`] cause.
#[track_caller]
pub(crate) fn access(
    path: &RowPath,
    problem: RowAccessProblem,
) -> BunsenError {
    let kind = match problem {
        RowAccessProblem::Absent => BunsenErrorKind::Lookup,
        _ => BunsenErrorKind::Illegal,
    };
    BunsenError::from_cause(kind, RowAccessError::new(path.clone(), problem))
}

/// Text that is no row path: `Illegal`, with the [`RowNameError`] cause.
#[track_caller]
pub(crate) fn row_name(error: RowNameError) -> BunsenError {
    BunsenError::from_cause(BunsenErrorKind::Illegal, error)
}

/// `path` as a [`RowPath`], or the [`row_name`] error.
#[track_caller]
pub(crate) fn path(path: impl IntoRowPath) -> BunsenResult<RowPath> {
    path.try_into_row_path().map_err(row_name)
}

/// A refusal by what is at a path: `Lookup` when nothing is there, `Illegal`
/// otherwise, with the [`RowValueRefusal`] cause.
#[track_caller]
pub(crate) fn refused(refusal: RowValueRefusal) -> BunsenError {
    let kind = match refusal.found {
        None => BunsenErrorKind::Lookup,
        Some(_) => BunsenErrorKind::Illegal,
    };
    BunsenError::from_cause(kind, refusal)
}

/// A refusal by a shape: as [`refused`], with the shape contract's own report
/// as the details.
#[track_caller]
pub(crate) fn refused_shape(
    refusal: RowValueRefusal,
    report: String,
) -> BunsenError {
    refused(refusal).with_details(report)
}

/// An upload of a value that is not host tensor data: `Illegal`, since the
/// caller chose the value.
#[track_caller]
pub(crate) fn not_tensor_data(found: RowValueKind) -> BunsenError {
    BunsenError::illegal(format!("only tensor_data uploads to a device, not {found}"))
}

/// A tensor kind the upload has no path for: `Unsupported`.
#[track_caller]
pub(crate) fn no_upload(kind: impl std::fmt::Debug) -> BunsenError {
    BunsenError::unsupported(format!("no upload for tensor kind {kind:?}"))
}

/// A dtype with no fdl name (a quantized one): `Unsupported`.
#[track_caller]
pub(crate) fn no_dtype_name(dtype: DType) -> BunsenError {
    BunsenError::unsupported(format!("dtype {dtype:?} has no fdl name"))
}

/// Rank-0 tensor data in a row: `Unsupported`, for now.
#[track_caller]
pub(crate) fn rank_zero_tensor_data() -> BunsenError {
    BunsenError::unsupported("a row holds no rank-0 tensor_data")
}

#[cfg(test)]
mod tests {
    use bunsen::errors::testing::{
        ErrorMatcher,
        predicate,
    };
    use bunsen_fdl_base::{
        RowNameProblem,
        ValueDescription,
    };

    use super::*;

    #[test]
    fn test_access_kinds_and_messages() {
        let p = RowPath::parse("meta.host");
        ErrorMatcher::lookup()
            .message_eq("no node at meta.host")
            .cause(predicate("absent", |e: &RowAccessError| {
                e.problem == RowAccessProblem::Absent
            }))
            .assert(&access(&p, RowAccessProblem::Absent));
        ErrorMatcher::illegal()
            .message_eq("meta.host overlaps meta")
            .assert(&access(
                &p,
                RowAccessProblem::Overlap {
                    other: RowPath::parse("meta"),
                },
            ));
    }

    #[test]
    fn test_bad_path_text_keeps_the_row_name_error() {
        ErrorMatcher::illegal()
            .message_contains(r#""a..b""#)
            .cause(predicate("empty link", |e: &RowNameError| {
                e.problem == RowNameProblem::EmptyLink
            }))
            .assert_err(&path("a..b"));
        assert_eq!(path("a.b").unwrap(), RowPath::parse("a.b"));
    }

    #[test]
    fn test_refusals_are_lookup_for_nothing_and_illegal_otherwise() {
        let p = RowPath::parse("x");
        ErrorMatcher::lookup()
            .message_eq("x: expected u64, found nothing")
            .cause(predicate("nothing", |e: &RowValueRefusal| {
                e.found.is_none()
            }))
            .assert(&refused(RowValueRefusal::new(p.clone(), "u64", None)));
        ErrorMatcher::illegal()
            .message_eq("x: expected u64, found f64")
            .assert(&refused(RowValueRefusal::new(
                p.clone(),
                "u64",
                Some(ValueDescription::F64),
            )));
        let shaped = refused_shape(
            RowValueRefusal::new(p, "u64", Some(ValueDescription::F64)),
            "the report".to_string(),
        );
        assert_eq!(shaped.details(), Some("the report"));
    }

    #[test]
    fn test_value_errors_name_what_they_refuse() {
        ErrorMatcher::illegal()
            .message_contains("bool")
            .assert(&not_tensor_data(RowValueKind::Bool));
        ErrorMatcher::unsupported()
            .message_contains("Float")
            .assert(&no_upload("Float"));
        ErrorMatcher::unsupported()
            .message_contains("F32")
            .assert(&no_dtype_name(DType::F32));
        ErrorMatcher::unsupported()
            .message_contains("rank-0")
            .assert(&rank_zero_tensor_data());
    }
}
