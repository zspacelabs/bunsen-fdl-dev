//! Value descriptions: a value's kind and metadata, without the value.

use std::{
    collections::BTreeMap,
    fmt,
};

use crate::{
    row_name::RowName,
    tensor_dtype::{
        TensorDKind,
        TensorDType,
    },
};

/// A row's metadata, without its values: each value's description, by name,
/// in name order.
pub type RowDescription = BTreeMap<RowName, ValueDescription>;

/// A value's kind and metadata, without the value.
///
/// This is the book's `ValueDescription` (`RowContract`, Descriptions), and
/// [`RowDescription`] its `RowDescription`: what satisfaction reads at depths
/// `Variant` and `Sig`, and what a refusal says it found
/// ([`RowValueRefusal`](crate::RowValueRefusal)). A crate that holds values
/// describes them; this crate holds no value.
///
/// `Display` is the description's document form (`ValueDescriptionDoc`) in
/// YAML flow style, for messages: `{tensor: {dkind: float, dtype: f32,
/// shape: [3, 64, 64]}}`, `f64`, `{row: {run_id: string}}`. Names are
/// written as they are, unquoted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ValueDescription {
    /// A tensor on a device.
    Tensor(TensorDescription),
    /// Host tensor data.
    TensorData(TensorDescription),
    /// A `bool` scalar.
    Bool,
    /// An `i64` scalar.
    I64,
    /// A `u64` scalar.
    U64,
    /// An `f64` scalar.
    F64,
    /// A string.
    String,
    /// Free-form data.
    ValueNode,
    /// An external type's value, by the type's name.
    Ext {
        /// The type's registered name.
        type_name: String,
    },
    /// A sequence point.
    Unit,
    /// A namespace, described.
    Row(RowDescription),
    /// A list, each element described.
    List(Vec<ValueDescription>),
}

impl ValueDescription {
    /// The description's kind, as its document form tags it: `tensor`,
    /// `tensor_data`, `bool`, `i64`, `u64`, `f64`, `string`, `value_node`,
    /// `ext`, `unit`, `row` or `list`.
    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::Tensor(_) => "tensor",
            Self::TensorData(_) => "tensor_data",
            Self::Bool => "bool",
            Self::I64 => "i64",
            Self::U64 => "u64",
            Self::F64 => "f64",
            Self::String => "string",
            Self::ValueNode => "value_node",
            Self::Ext { .. } => "ext",
            Self::Unit => "unit",
            Self::Row(_) => "row",
            Self::List(_) => "list",
        }
    }
}

impl fmt::Display for ValueDescription {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        match self {
            Self::Tensor(tensor) | Self::TensorData(tensor) => {
                write!(f, "{{{}: {tensor}}}", self.kind_name())
            }
            Self::Ext { type_name } => write!(f, "{{ext: {{type_name: {type_name}}}}}"),
            Self::Row(row) => {
                f.write_str("{row: {")?;
                for (i, (name, value)) in row.iter().enumerate() {
                    if i > 0 {
                        f.write_str(", ")?;
                    }
                    write!(f, "{name}: {value}")?;
                }
                f.write_str("}}")
            }
            Self::List(elements) => {
                f.write_str("{list: [")?;
                for (i, element) in elements.iter().enumerate() {
                    if i > 0 {
                        f.write_str(", ")?;
                    }
                    write!(f, "{element}")?;
                }
                f.write_str("]}")
            }
            _ => f.write_str(self.kind_name()),
        }
    }
}

/// A tensor's or tensor data's metadata: its dtype, and with it its element
/// kind, and its shape.
///
/// `Display` is the inside of the document form: `{dkind: float, dtype: f32,
/// shape: [3, 64, 64]}`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct TensorDescription {
    /// The element dtype.
    pub dtype: TensorDType,
    /// The size of each axis; its length is the rank.
    pub shape: Vec<usize>,
}

impl TensorDescription {
    /// A tensor of `dtype` and `shape`.
    pub fn new(
        dtype: TensorDType,
        shape: Vec<usize>,
    ) -> Self {
        Self { dtype, shape }
    }

    /// The element kind: the dtype's.
    pub fn dkind(&self) -> TensorDKind {
        self.dtype.dkind()
    }

    /// The number of axes.
    pub fn rank(&self) -> usize {
        self.shape.len()
    }
}

impl fmt::Display for TensorDescription {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(
            f,
            "{{dkind: {}, dtype: {}, shape: [",
            self.dkind(),
            self.dtype
        )?;
        for (i, size) in self.shape.iter().enumerate() {
            if i > 0 {
                f.write_str(", ")?;
            }
            write!(f, "{size}")?;
        }
        f.write_str("]}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image() -> TensorDescription {
        TensorDescription::new(TensorDType::F32, vec![3, 64, 64])
    }

    #[test]
    fn test_tensor_metadata() {
        let t = image();
        assert_eq!(t.dkind(), TensorDKind::Float);
        assert_eq!(t.rank(), 3);
        assert_eq!(
            TensorDescription::new(TensorDType::U8, vec![]).dkind(),
            TensorDKind::Int
        );
    }

    #[test]
    fn test_display_is_the_document_form() {
        let cases = [
            (
                ValueDescription::Tensor(image()),
                "{tensor: {dkind: float, dtype: f32, shape: [3, 64, 64]}}",
            ),
            (
                ValueDescription::TensorData(TensorDescription::new(TensorDType::U8, vec![2])),
                "{tensor_data: {dkind: int, dtype: u8, shape: [2]}}",
            ),
            (ValueDescription::F64, "f64"),
            (ValueDescription::ValueNode, "value_node"),
            (ValueDescription::Unit, "unit"),
            (
                ValueDescription::Ext {
                    type_name: "my_type".into(),
                },
                "{ext: {type_name: my_type}}",
            ),
            (ValueDescription::Row(RowDescription::new()), "{row: {}}"),
            (
                ValueDescription::Row(RowDescription::from([
                    (RowName::new("run_id"), ValueDescription::String),
                    (
                        RowName::new("host"),
                        ValueDescription::Row(RowDescription::from([(
                            RowName::new("name"),
                            ValueDescription::String,
                        )])),
                    ),
                ])),
                "{row: {host: {row: {name: string}}, run_id: string}}",
            ),
            (
                ValueDescription::List(vec![ValueDescription::U64, ValueDescription::U64]),
                "{list: [u64, u64]}",
            ),
            (ValueDescription::List(vec![]), "{list: []}"),
        ];
        for (description, text) in cases {
            assert_eq!(description.to_string(), text);
        }
    }

    #[test]
    fn test_kind_names_are_the_document_tags() {
        let cases = [
            (ValueDescription::Tensor(image()), "tensor"),
            (ValueDescription::TensorData(image()), "tensor_data"),
            (ValueDescription::Bool, "bool"),
            (ValueDescription::I64, "i64"),
            (ValueDescription::U64, "u64"),
            (ValueDescription::F64, "f64"),
            (ValueDescription::String, "string"),
            (ValueDescription::ValueNode, "value_node"),
            (
                ValueDescription::Ext {
                    type_name: "t".into(),
                },
                "ext",
            ),
            (ValueDescription::Unit, "unit"),
            (ValueDescription::Row(RowDescription::new()), "row"),
            (ValueDescription::List(vec![]), "list"),
        ];
        for (description, name) in cases {
            assert_eq!(description.kind_name(), name);
        }
    }

    #[test]
    fn test_descriptions_compare_as_data() {
        assert_eq!(
            ValueDescription::Tensor(image()),
            ValueDescription::Tensor(image())
        );
        // The same metadata on a device and on the host are different kinds.
        assert_ne!(
            ValueDescription::Tensor(image()),
            ValueDescription::TensorData(image())
        );
        assert_ne!(
            ValueDescription::Tensor(image()),
            ValueDescription::Tensor(TensorDescription::new(TensorDType::F16, vec![3, 64, 64]))
        );
    }
}
