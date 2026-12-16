//! Row values, and the typed conversions reads go through.

use std::{
    fmt,
    sync::Arc,
};

use bunsen::{
    burner::{
        descriptors::TensorKindDesc,
        tensor::dynamic::{
            DynTensor,
            RankHandler,
        },
    },
    errors::BunsenResult,
    public::burn::{
        Tensor,
        tensor::{
            Bool,
            Device,
            Float,
            Int,
            TensorData,
            kind::Basic,
        },
    },
};
use bunsen_dyn_values::DynValue;
use bunsen_fdl_base::{
    TensorDKind,
    ValueNode,
};

use crate::{
    errors,
    row::RowNode,
};

/// One value in a [`Row`](crate::Row): immutable, and cheap to clone (a
/// refcount bump at most).
///
/// The kinds are the book's, a closed set that a contract matches on
/// ([`kind`](Self::kind)). A namespace is not a value: it is
/// [`RowNode::Namespace`]. A list is one value, whatever it holds.
///
/// There is no `PartialEq`: no rule compares two values. The same value under
/// two names is one handle, which [`is_ident`](Self::is_ident) finds.
#[derive(Clone)]
pub enum RowValue {
    /// A tensor on its device.
    Tensor(Arc<DynTensor>),
    /// Host tensor data, of rank 1 or more.
    TensorData(RowTensorData),
    /// A `bool` scalar.
    Bool(bool),
    /// An `i64` scalar.
    I64(i64),
    /// A `u64` scalar.
    U64(u64),
    /// An `f64` scalar.
    F64(f64),
    /// A string.
    String(Arc<str>),
    /// Free-form data, held and never compared.
    ValueNode(Arc<ValueNode>),
    /// An extension value: a [`DynValue`], which carries its `type_name`.
    Ext(DynValue),
    /// A sequence point, with no payload.
    Unit,
    /// A list: one value, holding elements.
    List(RowList),
}

/// The kind of a [`RowValue`]: its case, without its payload.
///
/// `Display` is the book's `snake_case` name (`tensor_data`, `value_node`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RowValueKind {
    /// [`RowValue::Tensor`].
    Tensor,
    /// [`RowValue::TensorData`].
    TensorData,
    /// [`RowValue::Bool`].
    Bool,
    /// [`RowValue::I64`].
    I64,
    /// [`RowValue::U64`].
    U64,
    /// [`RowValue::F64`].
    F64,
    /// [`RowValue::String`].
    String,
    /// [`RowValue::ValueNode`].
    ValueNode,
    /// [`RowValue::Ext`].
    Ext,
    /// [`RowValue::Unit`].
    Unit,
    /// [`RowValue::List`].
    List,
}

impl fmt::Display for RowValueKind {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.write_str(match self {
            Self::Tensor => "tensor",
            Self::TensorData => "tensor_data",
            Self::Bool => "bool",
            Self::I64 => "i64",
            Self::U64 => "u64",
            Self::F64 => "f64",
            Self::String => "string",
            Self::ValueNode => "value_node",
            Self::Ext => "ext",
            Self::Unit => "unit",
            Self::List => "list",
        })
    }
}

impl RowValue {
    /// The value's kind.
    pub fn kind(&self) -> RowValueKind {
        match self {
            Self::Tensor(_) => RowValueKind::Tensor,
            Self::TensorData(_) => RowValueKind::TensorData,
            Self::Bool(_) => RowValueKind::Bool,
            Self::I64(_) => RowValueKind::I64,
            Self::U64(_) => RowValueKind::U64,
            Self::F64(_) => RowValueKind::F64,
            Self::String(_) => RowValueKind::String,
            Self::ValueNode(_) => RowValueKind::ValueNode,
            Self::Ext(_) => RowValueKind::Ext,
            Self::Unit => RowValueKind::Unit,
            Self::List(_) => RowValueKind::List,
        }
    }

    /// Whether `other` is the same value: the same handle; for an inline
    /// scalar, the same kind and the same bits; for `Unit`, always.
    ///
    /// This is identity, not equality: two tensors that hold the same
    /// numbers in two buffers are not the same value. It is what the lens
    /// laws' `=` compares, and what a run can use to see one value under two
    /// names.
    pub fn is_ident(
        &self,
        other: &RowValue,
    ) -> bool {
        match (self, other) {
            (Self::Tensor(a), Self::Tensor(b)) => Arc::ptr_eq(a, b),
            (Self::TensorData(a), Self::TensorData(b)) => a.is_ident(b),
            (Self::Bool(a), Self::Bool(b)) => a == b,
            (Self::I64(a), Self::I64(b)) => a == b,
            (Self::U64(a), Self::U64(b)) => a == b,
            (Self::F64(a), Self::F64(b)) => a.to_bits() == b.to_bits(),
            (Self::String(a), Self::String(b)) => Arc::ptr_eq(a, b),
            (Self::ValueNode(a), Self::ValueNode(b)) => Arc::ptr_eq(a, b),
            (Self::Ext(a), Self::Ext(b)) => a.is_ident(b),
            (Self::Unit, Self::Unit) => true,
            (Self::List(a), Self::List(b)) => a.is_ident(b),
            _ => false,
        }
    }

    /// Host tensor data to a tensor on `device`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// The tensor keeps the data's dtype for float and int data. Bool data is
    /// stored as `device`'s bool storage, as burn always does.
    ///
    /// # Errors
    /// - `Illegal` when the value is not [`RowValue::TensorData`].
    /// - `Unsupported` for a rank above 12.
    pub fn try_upload(
        self,
        device: &Device,
    ) -> BunsenResult<RowValue> {
        match self {
            Self::TensorData(data) => {
                let tensor = upload_keeping_dtype(data.into_data(), device)?;
                Ok(Self::Tensor(Arc::new(tensor)))
            }
            other => Err(errors::not_tensor_data(other.kind())),
        }
    }
}

/// `DynTensor::from_data`, keeping the data's dtype.
///
/// bunsen 0.46's `DynTensor::from_data` builds in the device's default dtype
/// (`test_dyn_tensor_from_data_drops_the_dtype` measures it). The fix is on
/// bunsen's main branch, not yet released: at the next bunsen release this
/// function goes, and `try_upload` calls `DynTensor::from_data`.
fn upload_keeping_dtype(
    data: TensorData,
    device: &Device,
) -> BunsenResult<DynTensor> {
    struct Upload<'a> {
        data: TensorData,
        device: &'a Device,
    }
    impl RankHandler for Upload<'_> {
        type Output = DynTensor;

        fn call<const R: usize>(self) -> BunsenResult<DynTensor> {
            let dtype = self.data.dtype();
            Ok(match TensorKindDesc::from(dtype) {
                TensorKindDesc::Float => {
                    Tensor::<R, Float>::from_data(self.data, (self.device, dtype)).into()
                }
                TensorKindDesc::Int => {
                    Tensor::<R, Int>::from_data(self.data, (self.device, dtype)).into()
                }
                TensorKindDesc::Bool => Tensor::<R, Bool>::from_data(self.data, self.device).into(),
                other => return Err(errors::no_upload(other)),
            })
        }
    }
    let rank = data.rank();
    Upload { data, device }.dyn_call(rank)
}

impl fmt::Debug for RowValue {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        match self {
            Self::Tensor(t) => write!(f, "Tensor({:?}, {:?})", t.dtype(), t.shape().as_slice()),
            Self::TensorData(d) => write!(f, "{d:?}"),
            Self::Bool(v) => write!(f, "Bool({v})"),
            Self::I64(v) => write!(f, "I64({v})"),
            Self::U64(v) => write!(f, "U64({v})"),
            Self::F64(v) => write!(f, "F64({v})"),
            Self::String(v) => write!(f, "String({v:?})"),
            Self::ValueNode(v) => write!(f, "ValueNode({v:?})"),
            Self::Ext(v) => write!(f, "Ext({v:?})"),
            Self::Unit => f.write_str("Unit"),
            Self::List(v) => write!(f, "List({v:?})"),
        }
    }
}

/// Host tensor data a row can hold: of rank 1 or more, shared as one handle.
///
/// A row holds no rank-0 tensor data, for now: burn has no rank-0 tensor, so
/// rank-0 data could never upload, and fdl keeps `tensor` and `tensor_data`
/// alike. The only way to build one, [`try_new`](Self::try_new), refuses
/// rank 0, so no row, put or list ever holds such data. A scalar is one of
/// the row's own scalar kinds, or data of shape `[1]`.
#[derive(Clone)]
pub struct RowTensorData(Arc<TensorData>);

impl RowTensorData {
    /// `data`, as a row value's payload, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// `Unsupported` for rank-0 data.
    pub fn try_new(data: impl Into<Arc<TensorData>>) -> BunsenResult<Self> {
        let data = data.into();
        if data.rank() == 0 {
            return Err(errors::rank_zero_tensor_data());
        }
        Ok(Self(data))
    }

    /// The data.
    pub fn data(&self) -> &TensorData {
        &self.0
    }

    /// The shared handle.
    pub fn handle(&self) -> &Arc<TensorData> {
        &self.0
    }

    /// The data, owned: moved out when this is its only handle, copied
    /// otherwise.
    pub fn into_data(self) -> TensorData {
        Arc::unwrap_or_clone(self.0)
    }

    /// Whether `other` is the same data: the same handle.
    pub fn is_ident(
        &self,
        other: &RowTensorData,
    ) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl fmt::Debug for RowTensorData {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        write!(
            f,
            "TensorData({:?}, {:?})",
            self.0.dtype(),
            self.0.shape().as_slice()
        )
    }
}

/// A list value: elements in order, each a value or a record (a
/// [`RowNode`]), shared as one handle.
///
/// A list moves and is released whole; cloning it is a refcount bump.
#[derive(Clone)]
pub struct RowList(Arc<[RowNode]>);

impl RowList {
    /// A list of `elements`.
    pub fn new(elements: Vec<RowNode>) -> Self {
        Self(elements.into())
    }

    /// The elements.
    pub fn elements(&self) -> &[RowNode] {
        &self.0
    }

    /// The number of elements.
    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// Whether the list has no element.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Whether `other` is the same list: the same handle.
    pub fn is_ident(
        &self,
        other: &RowList,
    ) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl fmt::Debug for RowList {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        f.debug_list().entries(self.0.iter()).finish()
    }
}

/// A Rust type that a [`RowValue`] of one kind converts to: what the typed
/// reads and removes of a [`Row`](crate::Row) return.
///
/// These are the unpackers for every kind but a tensor's dtype and shape,
/// which [`TensorUnpacker`](crate::TensorUnpacker) adds.
pub trait FromRowValue: Sized {
    /// What a read expects, in the form of a sig's document (`u64`,
    /// `{tensor: {dkind: float, rank: 3}}`): the `expected` of the
    /// [`RowValueRefusal`](bunsen_fdl_base::RowValueRefusal)
    /// for a value of another kind.
    fn expected() -> String;

    /// The value as `Self`, or the value back when it is of another kind.
    fn try_from_row_value(value: RowValue) -> Result<Self, RowValue>;
}

macro_rules! inline_value {
    ($ty:ty, $case:ident, $expected:literal) => {
        impl From<$ty> for RowValue {
            fn from(value: $ty) -> Self {
                Self::$case(value)
            }
        }

        impl FromRowValue for $ty {
            fn expected() -> String {
                $expected.to_string()
            }

            fn try_from_row_value(value: RowValue) -> Result<Self, RowValue> {
                match value {
                    RowValue::$case(v) => Ok(v),
                    other => Err(other),
                }
            }
        }
    };
}

inline_value!(bool, Bool, "bool");
inline_value!(i64, I64, "i64");
inline_value!(u64, U64, "u64");
inline_value!(f64, F64, "f64");
inline_value!(Arc<str>, String, "string");
inline_value!(RowTensorData, TensorData, "tensor_data");
inline_value!(Arc<ValueNode>, ValueNode, "value_node");
inline_value!(Arc<DynTensor>, Tensor, "tensor");
inline_value!(DynValue, Ext, "ext");
inline_value!(RowList, List, "list");

impl From<&str> for RowValue {
    fn from(value: &str) -> Self {
        Self::String(Arc::from(value))
    }
}

impl From<String> for RowValue {
    fn from(value: String) -> Self {
        Self::String(Arc::from(value))
    }
}

impl FromRowValue for String {
    fn expected() -> String {
        "string".to_string()
    }

    fn try_from_row_value(value: RowValue) -> Result<Self, RowValue> {
        match value {
            RowValue::String(v) => Ok(v.to_string()),
            other => Err(other),
        }
    }
}

impl From<ValueNode> for RowValue {
    fn from(value: ValueNode) -> Self {
        Self::ValueNode(Arc::new(value))
    }
}

impl From<DynTensor> for RowValue {
    fn from(value: DynTensor) -> Self {
        Self::Tensor(Arc::new(value))
    }
}

impl<const R: usize, K> From<Tensor<R, K>> for RowValue
where
    K: Basic + 'static,
{
    fn from(value: Tensor<R, K>) -> Self {
        Self::Tensor(Arc::new(DynTensor::new(value)))
    }
}

/// The fdl element kind of burn's tensor kind `K`.
pub(crate) fn dkind_of<K: Basic>() -> TensorDKind {
    match TensorKindDesc::for_kind::<K>() {
        TensorKindDesc::Float => TensorDKind::Float,
        TensorKindDesc::Int => TensorDKind::Int,
        _ => TensorDKind::Bool,
    }
}

/// A tensor of a stated rank and kind. With the row's only handle, the
/// tensor leaves with one owner, so burn may reuse its buffer; with a shared
/// handle, it is a clone of the tensor handle, and burn copies on write.
impl<const R: usize, K> FromRowValue for Tensor<R, K>
where
    K: Basic + 'static,
{
    fn expected() -> String {
        format!("{{tensor: {{dkind: {}, rank: {R}}}}}", dkind_of::<K>())
    }

    fn try_from_row_value(value: RowValue) -> Result<Self, RowValue> {
        match value {
            RowValue::Tensor(t) if t.downcast_ref::<R, K>().is_some() => {
                Ok(match Arc::try_unwrap(t) {
                    Ok(t) => t.unwrap::<R, K>(),
                    Err(t) => t.unwrap_clone::<R, K>(),
                })
            }
            other => Err(other),
        }
    }
}

impl FromRowValue for RowValue {
    fn expected() -> String {
        "a value".to_string()
    }

    fn try_from_row_value(value: RowValue) -> Result<Self, RowValue> {
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use bunsen::{
        errors::testing::ErrorMatcher,
        public::burn::tensor::DType,
        support::testing::cpu_device,
    };
    use bunsen_dyn_values::testing::dyn_probe;

    use super::*;

    fn assert_send_sync<T: Send + Sync>() {}

    fn data(values: Vec<f32>) -> RowValue {
        let n = values.len();
        RowTensorData::try_new(TensorData::new(values, [n]))
            .unwrap()
            .into()
    }

    #[test]
    fn test_values_and_rows_are_send_and_sync() {
        // Measured: `DynTensor` boxes a `CloneBox`, which is `Send + Sync`,
        // so `Arc<DynTensor>`, and with it every row, can cross threads.
        assert_send_sync::<Arc<DynTensor>>();
        assert_send_sync::<RowValue>();
        assert_send_sync::<crate::row::Row>();
    }

    #[test]
    fn test_kind_display_is_snake_case() {
        assert_eq!(RowValueKind::TensorData.to_string(), "tensor_data");
        assert_eq!(RowValueKind::ValueNode.to_string(), "value_node");
        assert_eq!(RowValue::Unit.kind(), RowValueKind::Unit);
        assert_eq!(data(vec![1.0]).kind(), RowValueKind::TensorData);
    }

    #[test]
    fn test_clone_is_ident() {
        let device = cpu_device();
        let values = [
            RowValue::from(Tensor::<1, Float>::from_floats([1.0, 2.0], &device)),
            data(vec![1.0]),
            RowValue::from("text"),
            RowValue::from(ValueNode::Null),
            RowValue::from(dyn_probe()),
            RowValue::List(RowList::new(vec![RowNode::Value(RowValue::U64(1))])),
            RowValue::Unit,
        ];
        for v in &values {
            assert!(v.is_ident(&v.clone()), "{v:?}");
        }
        // Two handles on equal payloads are two values.
        assert!(!RowValue::from("text").is_ident(&RowValue::from("text")));
        assert!(!data(vec![1.0]).is_ident(&data(vec![1.0])));
        assert!(!values[0].is_ident(&values[1]));
    }

    #[test]
    fn test_inline_scalars_ident_by_kind_and_bits() {
        assert!(RowValue::U64(3).is_ident(&RowValue::U64(3)));
        assert!(!RowValue::U64(3).is_ident(&RowValue::I64(3)));
        assert!(RowValue::F64(f64::NAN).is_ident(&RowValue::F64(f64::NAN)));
        assert!(!RowValue::F64(0.0).is_ident(&RowValue::F64(-0.0)));
        assert!(RowValue::Bool(true).is_ident(&RowValue::Bool(true)));
    }

    #[test]
    fn test_rank_zero_tensor_data_is_refused() {
        ErrorMatcher::unsupported()
            .message_contains("rank-0 tensor_data")
            .assert_err(&RowTensorData::try_new(TensorData::new(
                vec![1.0f32],
                [0usize; 0],
            )));
        let one = RowTensorData::try_new(TensorData::new(vec![1.0f32], [1])).unwrap();
        assert_eq!(one.data().rank(), 1);
        assert!(one.is_ident(&one.clone()));
        let handle = one.handle().clone();
        assert!(Arc::ptr_eq(
            &handle,
            RowTensorData::try_new(handle.clone()).unwrap().handle()
        ));
        assert_eq!(format!("{one:?}"), "TensorData(F32, [1])");
        assert_eq!(one.into_data().try_into_vec::<f32>().unwrap(), [1.0]);
    }

    #[test]
    fn test_typed_conversion_refuses_another_kind_and_gives_it_back() {
        let back = u64::try_from_row_value(RowValue::F64(1.5)).unwrap_err();
        assert!(back.is_ident(&RowValue::F64(1.5)));
        let device = cpu_device();
        let t = RowValue::from(Tensor::<2, Float>::zeros([2, 2], &device));
        let back = Tensor::<3, Float>::try_from_row_value(t.clone()).unwrap_err();
        assert!(back.is_ident(&t));
        assert!(Tensor::<2, Int>::try_from_row_value(t.clone()).is_err());
        assert!(Tensor::<2, Float>::try_from_row_value(t).is_ok());
        assert_eq!(
            <Tensor<3, Float>>::expected(),
            "{tensor: {dkind: float, rank: 3}}"
        );
        assert_eq!(
            <Tensor<1, Bool>>::expected(),
            "{tensor: {dkind: bool, rank: 1}}"
        );
        assert_eq!(
            <Tensor<2, Int>>::expected(),
            "{tensor: {dkind: int, rank: 2}}"
        );
        assert_eq!(String::expected(), "string");
        assert_eq!(RowValue::expected(), "a value");
        assert!(RowValue::try_from_row_value(RowValue::Unit).is_ok());
        assert_eq!(
            String::try_from_row_value(RowValue::from("s")).unwrap(),
            "s"
        );
    }

    #[test]
    fn test_remove_tensor_with_one_handle_keeps_one_owner() {
        let device = cpu_device();
        let value = RowValue::from(Tensor::<1, Float>::from_floats([1.0, 2.0], &device));
        let RowValue::Tensor(handle) = &value else {
            unreachable!()
        };
        assert_eq!(Arc::strong_count(handle), 1);
        let tensor = Tensor::<1, Float>::try_from_row_value(value).unwrap();
        assert_eq!(tensor.into_data().try_to_vec::<f32>().unwrap(), [1.0, 2.0]);

        // An ext payload moves without a copy: the one payload, one handle.
        let ext = dyn_probe();
        let payload = ext.payload().clone();
        let moved = DynValue::try_from_row_value(RowValue::Ext(ext)).unwrap();
        assert!(Arc::ptr_eq(moved.payload(), &payload));
        assert_eq!(Arc::strong_count(&payload), 2);
        drop(moved);
        assert_eq!(Arc::strong_count(&payload), 1);
    }

    #[test]
    fn test_shared_tensor_is_unchanged_by_an_edit_through_another_handle() {
        // Aliasing: a value shared under two names, moved out through one
        // and edited, leaves the other name's tensor as it was.
        let device = cpu_device();
        let value = RowValue::from(Tensor::<1, Float>::from_floats([1.0, 2.0], &device));
        let kept = value.clone();
        let edited = Tensor::<1, Float>::try_from_row_value(value)
            .unwrap()
            .add_scalar(10.0);
        assert_eq!(
            edited.into_data().try_to_vec::<f32>().unwrap(),
            [11.0, 12.0]
        );
        let kept = Tensor::<1, Float>::try_from_row_value(kept).unwrap();
        assert_eq!(kept.into_data().try_to_vec::<f32>().unwrap(), [1.0, 2.0]);
    }

    #[test]
    fn test_upload_needs_and_uses_the_given_device() {
        let device = cpu_device();
        let value = RowValue::from(
            RowTensorData::try_new(TensorData::new(vec![1.0f64, 2.0], [2])).unwrap(),
        )
        .try_upload(&device)
        .unwrap();
        let RowValue::Tensor(t) = &value else {
            panic!("{value:?}")
        };
        assert_eq!(t.device(), device);
        // The data's dtype, not the device's default float dtype.
        assert_eq!(t.dtype(), DType::F64);

        for data in [
            TensorData::new(vec![1i32, 2], [2]),
            TensorData::new(vec![1i64, 2], [2]),
            TensorData::new(vec![1u8, 2], [2]),
            TensorData::new(vec![true, false], [2]),
        ] {
            let dtype = data.dtype();
            let uploaded = RowValue::from(RowTensorData::try_new(data).unwrap())
                .try_upload(&device)
                .unwrap();
            let RowValue::Tensor(t) = &uploaded else {
                panic!("{uploaded:?}")
            };
            if !matches!(dtype, DType::Bool(_)) {
                assert_eq!(t.dtype(), dtype);
            }
        }

        ErrorMatcher::illegal()
            .message_contains("u64")
            .assert_err(&RowValue::U64(1).try_upload(&device));
        // A rank burn's rank dispatch has no case for.
        let wide = TensorData::new(vec![1.0f32], [1usize; 13]);
        ErrorMatcher::unsupported()
            .assert_err(&RowValue::from(RowTensorData::try_new(wide).unwrap()).try_upload(&device));
    }

    #[test]
    fn test_dyn_tensor_from_data_drops_the_dtype() {
        // The canary for the bunsen 0.46 bug `try_upload` works around: when
        // this fails, `DynTensor::from_data` keeps the dtype (fixed on
        // bunsen's main, not yet released) and `upload_keeping_dtype` can go.
        let device = cpu_device();
        let data = TensorData::new(vec![1.0f64, 2.0], [2]);
        let t = DynTensor::from_data(data, &device).unwrap();
        assert_eq!(t.dtype(), DType::F32);
        let t = DynTensor::from_data(TensorData::new(vec![1u8, 2], [2]), &device).unwrap();
        assert_ne!(t.dtype(), DType::U8);
    }
}
