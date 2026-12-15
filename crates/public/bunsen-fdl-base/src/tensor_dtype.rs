//! Tensor element kinds and dtypes, by their fdl names.

use std::fmt;

/// An element kind of a tensor: `float`, `int` or `bool`.
///
/// A tensor sig names an element kind (`dkind`) and a dtype (`dtype`). fdl
/// owns both lists: the three kinds here, and the fourteen dtypes of
/// [`TensorDType`], each with its kind. An unsigned integer's kind is `int`:
/// there is no `uint` kind.
///
/// `Display` is the fdl name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum TensorDKind {
    /// Floating-point elements: `float`.
    Float,
    /// Integer elements, signed or unsigned: `int`.
    Int,
    /// Boolean elements: `bool`.
    Bool,
}

impl TensorDKind {
    /// Every element kind, in the order of the table in [`TensorDType`].
    pub const ALL: [Self; 3] = [Self::Float, Self::Int, Self::Bool];

    /// The kind named `name`, or `None` when no kind has that fdl name.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.name() == name)
    }

    /// The kind's fdl name.
    pub fn name(&self) -> &'static str {
        match self {
            Self::Float => "float",
            Self::Int => "int",
            Self::Bool => "bool",
        }
    }
}

impl fmt::Display for TensorDKind {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.write_str(self.name())
    }
}

/// A tensor dtype: one of fdl's closed list of fourteen, by its fdl name.
///
/// fdl owns the list; a document naming any other dtype is refused when it
/// is read, and an implementation maps its value library's dtypes onto this
/// list (a crate that holds tensors maps them here, without this crate
/// depending on its value library). A quantized dtype has no fdl name yet.
///
/// | `dkind` | `dtype` |
/// |----|----|
/// | `float` | `f64`, `f32`, `flex32`, `f16`, `bf16` |
/// | `int` | `i64`, `i32`, `i16`, `i8`, `u64`, `u32`, `u16`, `u8` |
/// | `bool` | `bool` |
///
/// A `bool` tensor is `bool` however a device stores it.
///
/// `Display` is the fdl name. Each dtype has one element kind
/// ([`dkind`](Self::dkind)).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum TensorDType {
    /// `f64`.
    F64,
    /// `f32`.
    F32,
    /// `flex32`: an `f32` a device may compute in lower precision.
    Flex32,
    /// `f16`.
    F16,
    /// `bf16`.
    BF16,
    /// `i64`.
    I64,
    /// `i32`.
    I32,
    /// `i16`.
    I16,
    /// `i8`.
    I8,
    /// `u64`.
    U64,
    /// `u32`.
    U32,
    /// `u16`.
    U16,
    /// `u8`.
    U8,
    /// `bool`.
    Bool,
}

impl TensorDType {
    /// Every dtype, in the order of the table above.
    pub const ALL: [Self; 14] = [
        Self::F64,
        Self::F32,
        Self::Flex32,
        Self::F16,
        Self::BF16,
        Self::I64,
        Self::I32,
        Self::I16,
        Self::I8,
        Self::U64,
        Self::U32,
        Self::U16,
        Self::U8,
        Self::Bool,
    ];

    /// The dtype named `name`, or `None` when no dtype has that fdl name.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|d| d.name() == name)
    }

    /// The dtype's fdl name.
    pub fn name(&self) -> &'static str {
        match self {
            Self::F64 => "f64",
            Self::F32 => "f32",
            Self::Flex32 => "flex32",
            Self::F16 => "f16",
            Self::BF16 => "bf16",
            Self::I64 => "i64",
            Self::I32 => "i32",
            Self::I16 => "i16",
            Self::I8 => "i8",
            Self::U64 => "u64",
            Self::U32 => "u32",
            Self::U16 => "u16",
            Self::U8 => "u8",
            Self::Bool => "bool",
        }
    }

    /// The dtype's element kind.
    pub fn dkind(&self) -> TensorDKind {
        match self {
            Self::F64 | Self::F32 | Self::Flex32 | Self::F16 | Self::BF16 => TensorDKind::Float,
            Self::I64
            | Self::I32
            | Self::I16
            | Self::I8
            | Self::U64
            | Self::U32
            | Self::U16
            | Self::U8 => TensorDKind::Int,
            Self::Bool => TensorDKind::Bool,
        }
    }
}

impl fmt::Display for TensorDType {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.write_str(self.name())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_every_name_round_trips() {
        for kind in TensorDKind::ALL {
            assert_eq!(TensorDKind::from_name(kind.name()), Some(kind));
            assert_eq!(kind.to_string(), kind.name());
        }
        for dtype in TensorDType::ALL {
            assert_eq!(TensorDType::from_name(dtype.name()), Some(dtype));
            assert_eq!(dtype.to_string(), dtype.name());
        }
    }

    #[test]
    fn test_names_are_snake_case_only() {
        for bad in [
            "", "Float", "FLOAT", "F32", "Bool", "bool(u8)", "uint", "qfloat", "c64",
        ] {
            assert_eq!(TensorDKind::from_name(bad), None, "{bad}");
            assert_eq!(TensorDType::from_name(bad), None, "{bad}");
        }
        for dtype in TensorDType::ALL {
            let name = dtype.name();
            assert!(
                name.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()),
                "{name}"
            );
        }
    }

    #[test]
    fn test_each_dtype_has_the_kind_of_the_table() {
        let kinds: Vec<(&str, &str)> = TensorDType::ALL
            .iter()
            .map(|d| (d.name(), d.dkind().name()))
            .collect();
        assert_eq!(
            kinds,
            [
                ("f64", "float"),
                ("f32", "float"),
                ("flex32", "float"),
                ("f16", "float"),
                ("bf16", "float"),
                ("i64", "int"),
                ("i32", "int"),
                ("i16", "int"),
                ("i8", "int"),
                ("u64", "int"),
                ("u32", "int"),
                ("u16", "int"),
                ("u8", "int"),
                ("bool", "bool"),
            ]
        );
    }
}
