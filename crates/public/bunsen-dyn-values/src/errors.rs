//! Error builders for `dyn_values`: one per condition, each choosing the
//! [`BunsenErrorKind`](bunsen::errors::BunsenErrorKind) and typed cause for it,
//! and pinning the message wording.

use std::error::Error;

use bunsen::errors::{
    BunsenError,
    BunsenErrorKind,
    LookupError,
    ParseError,
};

/// A name is declared or registered twice.
///
/// `Lookup`, with a [`LookupError`] cause (`Duplicate`):
/// `"duplicate {what} {name:?}"`.
#[track_caller]
pub(super) fn duplicate(
    what: &str,
    name: &str,
) -> BunsenError {
    LookupError::duplicate(what.to_string(), name).into()
}

/// A name resolves to nothing.
///
/// `Lookup`, with a [`LookupError`] cause (`Missing`):
/// `"no {what} named {name:?}"`.
#[track_caller]
pub(super) fn not_found(
    what: &str,
    name: &str,
) -> BunsenError {
    BunsenError::new(BunsenErrorKind::Lookup, format!("no {what} named {name:?}"))
        .with_cause(LookupError::missing(what.to_string(), name))
}

/// A serialized body could not be decoded as `type_name`.
///
/// `InvalidResource`, with a [`ParseError`] cause whose source is `cause`:
/// `"cannot parse {type_name:?}: {cause}"`.
#[track_caller]
pub(super) fn decode_failure<E>(
    type_name: &str,
    cause: E,
) -> BunsenError
where
    E: Error + Send + Sync + 'static,
{
    BunsenError::from_cause(
        BunsenErrorKind::InvalidResource,
        ParseError::new(format!("{type_name:?}")).with_source(cause),
    )
}

use crate::DynType;

/// A payload is not of the type its dyn type binds.
///
/// `Illegal`: the caller paired a payload with the wrong dyn type.
#[track_caller]
pub(super) fn payload_type_mismatch(dyn_type: &dyn DynType) -> BunsenError {
    BunsenError::illegal(format!(
        "payload is not of the type bound by dyn type {:?}",
        dyn_type.type_name()
    ))
}

/// A dyn type has no codec, so its values cannot be serialized.
///
/// `Unsupported`: a valid value this dyn type cannot carry across a process
/// boundary.
#[track_caller]
pub(super) fn opaque_dyn_type(dyn_type: &dyn DynType) -> BunsenError {
    BunsenError::unsupported(format!(
        "dyn type {:?} is opaque and cannot cross a process boundary",
        dyn_type.type_name()
    ))
}

#[cfg(test)]
mod tests {
    use bunsen::errors::{
        LookupProblem,
        testing::{
            ErrorMatcher,
            Matcher,
            predicate,
        },
    };

    use super::*;
    use crate::testing::*;

    fn problem(expected: LookupProblem) -> impl Matcher<LookupError> {
        predicate(format!("{expected:?}"), move |e: &LookupError| {
            e.problem == expected
        })
    }

    #[test]
    fn test_duplicate() {
        ErrorMatcher::kind(BunsenErrorKind::Lookup)
            .message_eq(r#"duplicate channel entry "x""#)
            .cause(problem(LookupProblem::Duplicate))
            .assert(&duplicate("channel entry", "x"));
    }

    #[test]
    fn test_not_found() {
        ErrorMatcher::kind(BunsenErrorKind::Lookup)
            .message_eq(r#"no dyn type named "t""#)
            .cause(problem(LookupProblem::Missing))
            .assert(&not_found("dyn type", "t"));
    }

    #[test]
    fn test_decode_failure() {
        ErrorMatcher::kind(BunsenErrorKind::InvalidResource)
            .message_contains(r#"cannot parse "t""#)
            .has_cause::<ParseError>()
            .assert(&decode_failure("t", std::fmt::Error));
    }

    #[test]
    fn test_payload_type_mismatch_names_the_dyn_type() {
        ErrorMatcher::kind(BunsenErrorKind::Illegal)
            .message_contains(PROBE_NAME)
            .assert(&payload_type_mismatch(&*probe_dyn_type()));
    }

    #[test]
    fn test_opaque_dyn_type_names_the_dyn_type() {
        ErrorMatcher::kind(BunsenErrorKind::Unsupported)
            .message_contains(HANDLE_NAME)
            .assert(&opaque_dyn_type(&*handle_dyn_type()));
    }
}
