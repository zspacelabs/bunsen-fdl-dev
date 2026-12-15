//! A node at a path of a row that is not what a reader expected.

use std::{
    error::Error,
    fmt,
};

use crate::{
    row_name::RowPath,
    value_description::ValueDescription,
};

/// A node at `path` that is not what a reader expected: the path, the
/// expectation, and a description of what was there.
///
/// Two kinds of reader refuse a row's node by what it is: an op body's
/// unpacker, which states what it reads in terms of its own types (a rank, an
/// element kind), and contract satisfaction, which reads a contract. They
/// state their expectations differently, and refuse in this one shape, with
/// what was found as a [`ValueDescription`].
///
/// `expected` is the reader's own statement of what it wanted, as text, so
/// each reader states it in its own terms: an unpacker as `tensor of rank
/// 3`, satisfaction as a sig's document form. `found` is `None` where
/// nothing is at the path.
///
/// A description holds no value, so this shape states refusals by kind and
/// metadata (satisfaction's depths `Variant` and `Sig`); a refused limit or
/// check reads the value, and says more.
///
/// `Display` is one line: `image: expected {tensor: {dkind: float, dtype:
/// f32, rank: 3}}, found {tensor: {dkind: float, dtype: f16, shape: [3, 64,
/// 64]}}`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowValueRefusal {
    /// Where the reader looked.
    pub path: RowPath,
    /// What the reader expected there, in its own terms.
    pub expected: String,
    /// What was there: `None` for nothing.
    pub found: Option<ValueDescription>,
}

impl RowValueRefusal {
    /// A refusal at `path`.
    pub fn new(
        path: RowPath,
        expected: impl Into<String>,
        found: Option<ValueDescription>,
    ) -> Self {
        Self {
            path,
            expected: expected.into(),
            found,
        }
    }
}

impl fmt::Display for RowValueRefusal {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(f, "{}: expected {}, found ", self.path, self.expected)?;
        match &self.found {
            Some(found) => write!(f, "{found}"),
            None => f.write_str("nothing"),
        }
    }
}

impl Error for RowValueRefusal {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        tensor_dtype::TensorDType,
        value_description::TensorDescription,
    };

    #[test]
    fn test_display_names_path_expected_and_found() {
        let refusal = RowValueRefusal::new(
            RowPath::parse("image"),
            "{tensor: {dkind: float, dtype: f32, rank: 3}}",
            Some(ValueDescription::Tensor(TensorDescription::new(
                TensorDType::F16,
                vec![3, 64, 64],
            ))),
        );
        assert_eq!(
            refusal.to_string(),
            "image: expected {tensor: {dkind: float, dtype: f32, rank: 3}}, \
             found {tensor: {dkind: float, dtype: f16, shape: [3, 64, 64]}}"
        );
    }

    #[test]
    fn test_nothing_found() {
        let refusal = RowValueRefusal::new(RowPath::parse("meta.host"), "string", None);
        assert_eq!(
            refusal.to_string(),
            "meta.host: expected string, found nothing"
        );
        assert_eq!(refusal.found, None);
    }

    #[test]
    fn test_is_an_error() {
        let refusal: Box<dyn Error> = Box::new(RowValueRefusal::new(
            RowPath::parse("gain"),
            "f64",
            Some(ValueDescription::I64),
        ));
        assert_eq!(refusal.to_string(), "gain: expected f64, found i64");
    }
}
