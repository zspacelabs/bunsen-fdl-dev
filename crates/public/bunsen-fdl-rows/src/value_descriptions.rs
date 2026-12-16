//! A row's values described in the base crate's terms.

use bunsen::{
    burner::tensor::dynamic::DynTensor,
    errors::BunsenResult,
    public::burn::tensor::DType,
};
use bunsen_fdl_base::{
    RowDescription,
    TensorDType,
    TensorDescription,
    ValueDescription,
};

use crate::{
    errors,
    row::{
        Row,
        RowNode,
    },
    row_value::{
        RowTensorData,
        RowValue,
    },
};

/// burn's `dtype` as its fdl name ([`TensorDType`]), from a
/// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
///
/// fdl owns a closed list of dtypes; every dtype burn has maps onto it, but
/// for a quantized one (`QFloat`), which the list has no name for. A value of
/// such a dtype has no description (`try_describe` on a value, node or row),
/// and a typed read that meets one reports this error in place of a refusal.
/// A bool dtype is `bool` however its device stores it.
///
/// # Errors
/// `Unsupported` for a quantized dtype, which has no fdl name.
pub fn try_tensor_dtype(dtype: DType) -> BunsenResult<TensorDType> {
    Ok(match dtype {
        DType::F64 => TensorDType::F64,
        DType::F32 => TensorDType::F32,
        DType::Flex32 => TensorDType::Flex32,
        DType::F16 => TensorDType::F16,
        DType::BF16 => TensorDType::BF16,
        DType::I64 => TensorDType::I64,
        DType::I32 => TensorDType::I32,
        DType::I16 => TensorDType::I16,
        DType::I8 => TensorDType::I8,
        DType::U64 => TensorDType::U64,
        DType::U32 => TensorDType::U32,
        DType::U16 => TensorDType::U16,
        DType::U8 => TensorDType::U8,
        DType::Bool(_) => TensorDType::Bool,
        DType::QFloat(_) => return Err(errors::no_dtype_name(dtype)),
    })
}

/// A tensor's dtype and shape.
pub(crate) fn try_describe_tensor(tensor: &DynTensor) -> BunsenResult<TensorDescription> {
    Ok(TensorDescription::new(
        try_tensor_dtype(tensor.dtype())?,
        tensor.shape().as_slice().to_vec(),
    ))
}

/// Tensor data's dtype and shape.
pub(crate) fn try_describe_tensor_data(data: &RowTensorData) -> BunsenResult<TensorDescription> {
    let data = data.data();
    Ok(TensorDescription::new(
        try_tensor_dtype(data.dtype())?,
        data.shape().as_slice().to_vec(),
    ))
}

impl RowValue {
    /// The value's description: its kind, and a tensor's or tensor data's
    /// dtype and shape, an ext's type name, a list's elements described;
    /// from a [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// `Unsupported` for a tensor or tensor data, here or in a list, of a
    /// dtype with no fdl name ([`try_tensor_dtype`]).
    pub fn try_describe(&self) -> BunsenResult<ValueDescription> {
        Ok(match self {
            Self::Tensor(tensor) => ValueDescription::Tensor(try_describe_tensor(tensor)?),
            Self::TensorData(data) => ValueDescription::TensorData(try_describe_tensor_data(data)?),
            Self::Bool(_) => ValueDescription::Bool,
            Self::I64(_) => ValueDescription::I64,
            Self::U64(_) => ValueDescription::U64,
            Self::F64(_) => ValueDescription::F64,
            Self::String(_) => ValueDescription::String,
            Self::ValueNode(_) => ValueDescription::ValueNode,
            Self::Ext(value) => ValueDescription::Ext {
                type_name: value.type_name().to_string(),
            },
            Self::Unit => ValueDescription::Unit,
            Self::List(list) => ValueDescription::List(
                list.elements()
                    .iter()
                    .map(RowNode::try_describe)
                    .collect::<BunsenResult<_>>()?,
            ),
        })
    }
}

impl RowNode {
    /// The node's description: a value's, or a namespace's as a
    /// [`ValueDescription::Row`]; from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// As [`RowValue::try_describe`].
    pub fn try_describe(&self) -> BunsenResult<ValueDescription> {
        match self {
            Self::Value(value) => value.try_describe(),
            Self::Namespace(row) => Ok(ValueDescription::Row(row.try_describe()?)),
        }
    }
}

impl Row {
    /// The row's description: each node's, by name; from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// As [`RowValue::try_describe`].
    pub fn try_describe(&self) -> BunsenResult<RowDescription> {
        self.iter()
            .map(|(name, node)| Ok((name.clone(), node.try_describe()?)))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use bunsen::{
        errors::testing::ErrorMatcher,
        public::burn::{
            Tensor,
            tensor::{
                BoolStore,
                Float,
                Int,
                TensorData,
                quantization::QuantScheme,
            },
        },
        support::testing::cpu_device,
    };
    use bunsen_dyn_values::testing::dyn_probe;
    use bunsen_fdl_base::ValueNode;

    use super::*;
    use crate::row_value::{
        RowList,
        RowTensorData,
    };

    #[test]
    fn test_every_named_dtype_maps_to_its_fdl_name() {
        let pairs = [
            (DType::F64, "f64"),
            (DType::F32, "f32"),
            (DType::Flex32, "flex32"),
            (DType::F16, "f16"),
            (DType::BF16, "bf16"),
            (DType::I64, "i64"),
            (DType::I32, "i32"),
            (DType::I16, "i16"),
            (DType::I8, "i8"),
            (DType::U64, "u64"),
            (DType::U32, "u32"),
            (DType::U16, "u16"),
            (DType::U8, "u8"),
            (DType::Bool(BoolStore::Native), "bool"),
            (DType::Bool(BoolStore::U8), "bool"),
            (DType::Bool(BoolStore::U32), "bool"),
        ];
        for (dtype, name) in pairs {
            assert_eq!(try_tensor_dtype(dtype).unwrap().name(), name, "{dtype:?}");
        }
    }

    #[test]
    fn test_a_quantized_dtype_has_no_fdl_name() {
        ErrorMatcher::unsupported()
            .message_contains("has no fdl name")
            .assert_err(&try_tensor_dtype(DType::QFloat(QuantScheme::default())));
    }

    #[test]
    fn test_values_describe_their_kind_and_metadata() {
        let device = cpu_device();
        let tensor = RowValue::from(Tensor::<2, Int>::zeros([2, 3], &device));
        assert_eq!(
            tensor.try_describe().unwrap().to_string(),
            format!(
                "{{tensor: {{dkind: int, dtype: {}, shape: [2, 3]}}}}",
                try_tensor_dtype(Tensor::<2, Int>::zeros([1, 1], &device).dtype()).unwrap()
            )
        );
        let data = RowValue::from(
            RowTensorData::try_new(TensorData::new(vec![1.0f64, 2.0], [2])).unwrap(),
        );
        assert_eq!(
            data.try_describe().unwrap().to_string(),
            "{tensor_data: {dkind: float, dtype: f64, shape: [2]}}"
        );
        let cases = [
            (RowValue::Bool(true), "bool"),
            (RowValue::I64(1), "i64"),
            (RowValue::U64(1), "u64"),
            (RowValue::F64(1.0), "f64"),
            (RowValue::from("s"), "string"),
            (RowValue::from(ValueNode::Null), "value_node"),
            (RowValue::Unit, "unit"),
        ];
        for (value, text) in cases {
            assert_eq!(value.try_describe().unwrap().to_string(), text);
        }
        let ext = RowValue::from(dyn_probe());
        let ValueDescription::Ext { type_name } = ext.try_describe().unwrap() else {
            panic!("{ext:?}")
        };
        assert_eq!(type_name, dyn_probe().type_name());
    }

    #[test]
    fn test_rows_and_lists_describe_their_parts() {
        let device = cpu_device();
        let mut record = Row::new();
        record.try_put("x", 1u64).unwrap();
        let mut row = Row::new();
        row.try_put("meta", Row::new()).unwrap();
        row.try_put("meta.run_id", "r1").unwrap();
        row.try_put(
            "items",
            RowValue::List(RowList::new(vec![
                RowNode::Value(RowValue::F64(1.0)),
                RowNode::Namespace(record),
            ])),
        )
        .unwrap();
        row.try_put("image", Tensor::<1, Float>::zeros([4], &device))
            .unwrap();
        let described = row.try_describe().unwrap();
        assert_eq!(
            ValueDescription::Row(described).to_string(),
            "{row: {image: {tensor: {dkind: float, dtype: f32, shape: [4]}}, \
             items: {list: [f64, {row: {x: u64}}]}, meta: {row: {run_id: string}}}}"
        );
    }
}
