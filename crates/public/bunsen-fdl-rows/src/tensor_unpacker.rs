//! The fluent readers an op body takes a tensor or tensor data through.

use std::{
    fmt::Write,
    marker::PhantomData,
};

use bunsen::{
    contracts::{
        ShapeContract,
        StackEnvironment,
    },
    errors::BunsenResult,
    public::burn::{
        Tensor,
        tensor::{
            DType,
            kind::Basic,
        },
    },
};
use bunsen_fdl_base::{
    IntoRowPath,
    RowNameError,
    RowPath,
    RowValueRefusal,
    TensorDType,
    ValueDescription,
};

use crate::{
    errors,
    row::{
        Row,
        RowNode,
        refuse_value,
    },
    row_access_error::RowAccessProblem,
    row_value::{
        FromRowValue,
        RowTensorData,
        RowValue,
        dkind_of,
    },
    value_descriptions::{
        try_describe_tensor,
        try_describe_tensor_data,
        try_tensor_dtype,
    },
};

/// How an unpacker reaches its row: through `&Row` it reads, and the row
/// keeps its value (the result is another handle); through `&mut Row` it
/// removes, and the value leaves the row once every expectation holds.
///
/// Sealed: `&Row` and `&mut Row` are the only accesses. It is the `A` of
/// [`TensorUnpacker`] and [`TensorDataUnpacker`], whose terminals are the
/// same for both.
pub trait RowUnpackAccess: sealed::Sealed {}

impl RowUnpackAccess for &Row {}

impl RowUnpackAccess for &mut Row {}

mod sealed {
    use super::*;

    /// What an access does; unnameable outside the crate.
    pub trait Sealed {
        /// The row the access reads.
        fn row(&self) -> &Row;

        /// The value at `path`, which the unpacker checked: its handle
        /// cloned, or moved out of the row.
        fn take_value(
            self,
            path: &RowPath,
        ) -> RowValue;
    }

    impl Sealed for &Row {
        fn row(&self) -> &Row {
            self
        }

        fn take_value(
            self,
            path: &RowPath,
        ) -> RowValue {
            self.get(path)
                .and_then(|node| match node {
                    RowNode::Value(value) => Some(value.clone()),
                    RowNode::Namespace(_) => None,
                })
                .expect("checked as a value")
        }
    }

    impl Sealed for &mut Row {
        fn row(&self) -> &Row {
            self
        }

        fn take_value(
            self,
            path: &RowPath,
        ) -> RowValue {
            match self.remove(path) {
                Some(RowNode::Value(value)) => value,
                _ => unreachable!("checked as a value"),
            }
        }
    }
}

/// What both unpackers expect beyond the kind of value: a set of dtypes, and
/// a shape contract with the sizes the body already knows.
#[derive(Default)]
struct TensorExpectation<'c> {
    dtypes: Option<Vec<TensorDType>>,
    shape: Option<(&'c ShapeContract<'c>, StackEnvironment<'c>)>,
}

impl<'c> TensorExpectation<'c> {
    /// Writes `, dtype: f32`, or `, dtype: [f32, f16]` for a set.
    fn write_dtypes(
        &self,
        text: &mut String,
    ) {
        match self.dtypes.as_deref() {
            None => {}
            Some([dtype]) => write!(text, ", dtype: {dtype}").expect("a String takes any write"),
            Some(dtypes) => {
                let names: Vec<&str> = dtypes.iter().map(TensorDType::name).collect();
                write!(text, ", dtype: [{}]", names.join(", ")).expect("a String takes any write");
            }
        }
    }

    /// Writes `, shape: <contract>`.
    fn write_shape(
        &self,
        text: &mut String,
    ) {
        if let Some((contract, _)) = self.shape {
            write!(text, ", shape: {contract}").expect("a String takes any write");
        }
    }

    /// Writes ` where {k: v}`, for the sizes the body already knows.
    fn write_bindings(
        &self,
        text: &mut String,
    ) {
        if let Some((_, bindings)) = self.shape
            && !bindings.is_empty()
        {
            let bound: Vec<String> = bindings.iter().map(|(k, v)| format!("{k}: {v}")).collect();
            write!(text, " where {{{}}}", bound.join(", ")).expect("a String takes any write");
        }
    }

    /// The sizes of `keys`, when a value of `dtype` and `dims` is what this
    /// expects; `refusal` says what was found otherwise.
    fn try_check<const N: usize>(
        &self,
        dtype: DType,
        dims: &[usize],
        keys: &[&'c str; N],
        refusal: impl Fn() -> BunsenResult<RowValueRefusal>,
    ) -> BunsenResult<[usize; N]> {
        if let Some(dtypes) = &self.dtypes
            && !dtypes.contains(&try_tensor_dtype(dtype)?)
        {
            return Err(errors::refused(refusal()?));
        }
        match self.shape {
            Some((contract, bindings)) => match contract.try_unpack_shape(dims, keys, bindings) {
                Ok(sizes) => Ok(sizes),
                Err(report) => Err(errors::refused_shape(refusal()?, report)),
            },
            None => {
                assert!(N == 0, "sizes unpacked with no shape contract: {keys:?}");
                Ok([0; N])
            }
        }
    }
}

/// Reads a tensor from a row as a `Tensor<R, K>`: what an op body expects,
/// in its own type generics (rank `R`, kind `K`), with what else it needs
/// stated fluently: a set of [`dtypes`](Self::dtypes) (or one
/// [`dtype`](Self::dtype)), and a [`shape`](Self::shape) pattern of bunsen's
/// shape contracts, whose sizes it solves.
///
/// Made by [`Row::read_tensor`] (the row keeps its value, and the tensor is
/// another handle) or [`Row::remove_tensor`] (the value leaves the row; with
/// the row's only handle, the tensor has one owner, and burn may update it in
/// place). Ended by a terminal, required or optional, chosen at the call
/// site: [`try_unpack`](Self::try_unpack) and
/// [`try_unpack_sizes`](Self::try_unpack_sizes) refuse when nothing is at the
/// path; [`try_unpack_maybe`](Self::try_unpack_maybe) and
/// [`try_unpack_sizes_maybe`](Self::try_unpack_sizes_maybe) give `None`
/// there, and refuse only what is there and wrong.
///
/// An unpacker states only what the body needs, not the flow's contract: a
/// body that works at any dtype names none. A refusal has the shape contract
/// satisfaction refuses in, a [`RowValueRefusal`]: the path, what the
/// unpacker expected (written like a sig: `{tensor: {dkind: float, dtype:
/// f32, rank: 3, shape: [c, h, w]}}`), and a description of what was there.
/// [`TensorDataUnpacker`] reads host tensor data the same way.
///
/// `R` is at least 1: burn has no rank-0 tensor, so an unpacker of rank 0
/// fails to build.
///
/// ```
/// use bunsen::{
///     contracts::{
///         ShapeContract,
///         shape_contract,
///     },
///     public::burn::{
///         Tensor,
///         tensor::Float,
///     },
///     support::testing::cpu_device,
/// };
/// use bunsen_fdl_rows::Row;
///
/// static WINDOWED: ShapeContract =
///     shape_contract!["c", "h" = "rows" * "size", "w"];
///
/// let mut row = Row::new();
/// row.try_put("image", Tensor::<3, Float>::zeros([3, 8, 5], &cpu_device()))?;
///
/// let (image, [rows, w]) = row
///     .remove_tensor::<3, Float>("image")
///     .shape(&WINDOWED, &[("size", 4)])
///     .try_unpack_sizes(&["rows", "w"])?;
/// assert_eq!([rows, w], [2, 5]);
/// assert_eq!(image.dims(), [3, 8, 5]);
/// assert!(row.is_empty());
/// # Ok::<(), bunsen::errors::BunsenError>(())
/// ```
///
/// ```compile_fail
/// use bunsen::public::burn::tensor::Float;
/// use bunsen_fdl_rows::Row;
///
/// // No rank 0: burn has no rank-0 tensor.
/// let _ = Row::new().read_tensor::<0, Float>("x");
/// ```
pub struct TensorUnpacker<'c, A, const R: usize, K> {
    access: A,
    path: Result<RowPath, RowNameError>,
    expectation: TensorExpectation<'c>,
    kind: PhantomData<fn() -> K>,
}

/// Reads host tensor data from a row as a [`RowTensorData`], with what an op
/// body needs stated fluently: a set of [`dtypes`](Self::dtypes) (or one
/// [`dtype`](Self::dtype)), and a [`shape`](Self::shape) pattern of bunsen's
/// shape contracts, whose sizes it solves.
///
/// Made by [`Row::read_tensor_data`] or [`Row::remove_tensor_data`], and
/// ended by the same terminals, with the same checks and refusals, as a
/// [`TensorUnpacker`]; `expected` is written like a sig too: `{tensor_data:
/// {dtype: u8, shape: [h, w, c]}}`.
///
/// ```
/// use bunsen::{
///     contracts::{
///         ShapeContract,
///         shape_contract,
///     },
///     public::burn::tensor::TensorData,
/// };
/// use bunsen_fdl_base::TensorDType;
/// use bunsen_fdl_rows::{
///     Row,
///     RowTensorData,
/// };
///
/// static HWC: ShapeContract = shape_contract!["h", "w", "c"];
///
/// let mut row = Row::new();
/// row.try_put(
///     "pixels",
///     RowTensorData::try_new(TensorData::new(vec![0u8; 12], [2, 2, 3]))?,
/// )?;
///
/// let (pixels, [c]) = row
///     .read_tensor_data("pixels")
///     .dtypes(&[TensorDType::U8, TensorDType::U16])
///     .shape(&HWC, &[])
///     .try_unpack_sizes(&["c"])?;
/// assert_eq!(c, 3);
/// assert_eq!(pixels.data().shape().as_slice(), [2, 2, 3]);
/// assert!(row.read_tensor_data("mask").try_unpack_maybe()?.is_none());
/// # Ok::<(), bunsen::errors::BunsenError>(())
/// ```
pub struct TensorDataUnpacker<'c, A> {
    access: A,
    path: Result<RowPath, RowNameError>,
    expectation: TensorExpectation<'c>,
}

impl Row {
    /// A [`TensorUnpacker`] reading the tensor at `path`: the row keeps its
    /// value.
    pub fn read_tensor<'c, const R: usize, K>(
        &self,
        path: impl IntoRowPath,
    ) -> TensorUnpacker<'c, &Row, R, K>
    where
        K: Basic + 'static,
    {
        TensorUnpacker::new(self, path)
    }

    /// A [`TensorUnpacker`] removing the tensor at `path`: the value leaves
    /// the row once every expectation holds.
    pub fn remove_tensor<'c, const R: usize, K>(
        &mut self,
        path: impl IntoRowPath,
    ) -> TensorUnpacker<'c, &mut Row, R, K>
    where
        K: Basic + 'static,
    {
        TensorUnpacker::new(self, path)
    }

    /// A [`TensorDataUnpacker`] reading the tensor data at `path`: the row
    /// keeps its value.
    pub fn read_tensor_data<'c>(
        &self,
        path: impl IntoRowPath,
    ) -> TensorDataUnpacker<'c, &Row> {
        TensorDataUnpacker::new(self, path)
    }

    /// A [`TensorDataUnpacker`] removing the tensor data at `path`: the value
    /// leaves the row once every expectation holds.
    pub fn remove_tensor_data<'c>(
        &mut self,
        path: impl IntoRowPath,
    ) -> TensorDataUnpacker<'c, &mut Row> {
        TensorDataUnpacker::new(self, path)
    }
}

impl<'c, A, const R: usize, K> TensorUnpacker<'c, A, R, K>
where
    K: Basic + 'static,
{
    fn new(
        access: A,
        path: impl IntoRowPath,
    ) -> Self {
        const { assert!(R > 0, "no rank 0: burn has no rank-0 tensor") };
        Self {
            access,
            path: path.try_into_row_path(),
            expectation: TensorExpectation::default(),
            kind: PhantomData,
        }
    }

    /// Expects the tensor's dtype to be one of `dtypes`.
    pub fn dtypes(
        mut self,
        dtypes: &[TensorDType],
    ) -> Self {
        self.expectation.dtypes = Some(dtypes.to_vec());
        self
    }

    /// Expects the tensor's dtype to be `dtype`: the set of one.
    pub fn dtype(
        self,
        dtype: TensorDType,
    ) -> Self {
        self.dtypes(&[dtype])
    }

    /// Expects the tensor's shape to match `contract`, given the sizes the
    /// body already knows, `bindings`; the sizes it solves are returned by
    /// [`try_unpack_sizes`](Self::try_unpack_sizes).
    pub fn shape(
        mut self,
        contract: &'c ShapeContract<'c>,
        bindings: StackEnvironment<'c>,
    ) -> Self {
        self.expectation.shape = Some((contract, bindings));
        self
    }

    /// What the unpacker expects, written like a sig.
    pub fn expected(&self) -> String {
        let mut text = format!("{{tensor: {{dkind: {}", dkind_of::<K>());
        self.expectation.write_dtypes(&mut text);
        write!(text, ", rank: {R}").expect("a String takes any write");
        self.expectation.write_shape(&mut text);
        text.push_str("}}");
        self.expectation.write_bindings(&mut text);
        text
    }

    /// The path, and the sizes of `keys`, when the value at the path in `row`
    /// is what the unpacker expects.
    fn try_check<const N: usize>(
        &self,
        row: &Row,
        keys: &[&'c str; N],
    ) -> BunsenResult<(RowPath, [usize; N])> {
        let path = self.path.clone().map_err(errors::row_name)?;
        let value = row.try_expected_value(&path, || self.expected())?;
        let tensor = match value {
            RowValue::Tensor(tensor) if tensor.downcast_ref::<R, K>().is_some() => tensor,
            other => return Err(refuse_value(&path, self.expected(), other)),
        };
        let refusal = || -> BunsenResult<RowValueRefusal> {
            let found = ValueDescription::Tensor(try_describe_tensor(tensor)?);
            Ok(RowValueRefusal::new(
                path.clone(),
                self.expected(),
                Some(found),
            ))
        };
        let sizes =
            self.expectation
                .try_check(tensor.dtype(), tensor.shape().as_slice(), keys, refusal)?;
        Ok((path, sizes))
    }
}

impl<'c, A, const R: usize, K> TensorUnpacker<'c, A, R, K>
where
    A: RowUnpackAccess,
    K: Basic + 'static,
{
    /// The tensor, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x): the
    /// required terminal.
    ///
    /// # Errors
    /// - With a [`RowValueRefusal`] cause: `Lookup` when nothing is at the path
    ///   (found: none); `Illegal` when what is there is no tensor of rank `R`
    ///   and kind `K`, or of none of the dtypes, or of a shape the contract
    ///   refuses (the contract's report is the error's details).
    /// - `Unsupported` when the value found has no description (a quantized
    ///   dtype).
    /// - `Illegal` for a path that is no path, or one below a value.
    ///
    /// On an error, the row is unchanged.
    pub fn try_unpack(self) -> BunsenResult<Tensor<R, K>> {
        self.try_unpack_sizes(&[]).map(|(tensor, [])| tensor)
    }

    /// The tensor, or `None` when nothing is at the path, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x): the
    /// optional terminal, for a column that may be absent (Maybe).
    ///
    /// # Errors
    /// As [`try_unpack`](Self::try_unpack), except for absence: only what is
    /// there and wrong.
    pub fn try_unpack_maybe(self) -> BunsenResult<Option<Tensor<R, K>>> {
        Ok(self.try_unpack_sizes_maybe(&[])?.map(|(tensor, [])| tensor))
    }

    /// The tensor, and the sizes of `keys` the shape contract solved, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x): the
    /// required terminal.
    ///
    /// # Errors
    /// As [`try_unpack`](Self::try_unpack).
    ///
    /// # Panics
    /// When `keys` is not empty and no [`shape`](Self::shape) was given, or a
    /// key is not a name of the contract.
    pub fn try_unpack_sizes<const N: usize>(
        self,
        keys: &[&'c str; N],
    ) -> BunsenResult<(Tensor<R, K>, [usize; N])> {
        let (path, sizes) = self.try_check(self.access.row(), keys)?;
        let value = self.access.take_value(&path);
        let Ok(tensor) = Tensor::<R, K>::try_from_row_value(value) else {
            unreachable!("checked as a tensor of this rank and kind")
        };
        Ok((tensor, sizes))
    }

    /// As [`try_unpack_sizes`](Self::try_unpack_sizes), or `None` when
    /// nothing is at the path: the optional terminal.
    ///
    /// # Errors
    /// As [`try_unpack`](Self::try_unpack), except for absence.
    ///
    /// # Panics
    /// As [`try_unpack_sizes`](Self::try_unpack_sizes).
    pub fn try_unpack_sizes_maybe<const N: usize>(
        self,
        keys: &[&'c str; N],
    ) -> BunsenResult<Option<(Tensor<R, K>, [usize; N])>> {
        if is_absent(&self.path, self.access.row()) {
            return Ok(None);
        }
        self.try_unpack_sizes(keys).map(Some)
    }
}

impl<'c, A> TensorDataUnpacker<'c, A> {
    fn new(
        access: A,
        path: impl IntoRowPath,
    ) -> Self {
        Self {
            access,
            path: path.try_into_row_path(),
            expectation: TensorExpectation::default(),
        }
    }

    /// Expects the data's dtype to be one of `dtypes`.
    pub fn dtypes(
        mut self,
        dtypes: &[TensorDType],
    ) -> Self {
        self.expectation.dtypes = Some(dtypes.to_vec());
        self
    }

    /// Expects the data's dtype to be `dtype`: the set of one.
    pub fn dtype(
        self,
        dtype: TensorDType,
    ) -> Self {
        self.dtypes(&[dtype])
    }

    /// Expects the data's shape to match `contract`, given the sizes the
    /// body already knows, `bindings`; the sizes it solves are returned by
    /// [`try_unpack_sizes`](Self::try_unpack_sizes).
    pub fn shape(
        mut self,
        contract: &'c ShapeContract<'c>,
        bindings: StackEnvironment<'c>,
    ) -> Self {
        self.expectation.shape = Some((contract, bindings));
        self
    }

    /// What the unpacker expects, written like a sig: `tensor_data` when it
    /// states nothing more.
    pub fn expected(&self) -> String {
        let mut meta = String::new();
        self.expectation.write_dtypes(&mut meta);
        self.expectation.write_shape(&mut meta);
        let mut text = match meta.strip_prefix(", ") {
            Some(meta) => format!("{{tensor_data: {{{meta}}}}}"),
            None => "tensor_data".to_string(),
        };
        self.expectation.write_bindings(&mut text);
        text
    }

    /// The path, and the sizes of `keys`, when the value at the path in `row`
    /// is what the unpacker expects.
    fn try_check<const N: usize>(
        &self,
        row: &Row,
        keys: &[&'c str; N],
    ) -> BunsenResult<(RowPath, [usize; N])> {
        let path = self.path.clone().map_err(errors::row_name)?;
        let value = row.try_expected_value(&path, || self.expected())?;
        let RowValue::TensorData(data) = value else {
            return Err(refuse_value(&path, self.expected(), value));
        };
        let refusal = || -> BunsenResult<RowValueRefusal> {
            let found = ValueDescription::TensorData(try_describe_tensor_data(data)?);
            Ok(RowValueRefusal::new(
                path.clone(),
                self.expected(),
                Some(found),
            ))
        };
        let data = data.data();
        let sizes =
            self.expectation
                .try_check(data.dtype(), data.shape().as_slice(), keys, refusal)?;
        Ok((path, sizes))
    }
}

impl<'c, A> TensorDataUnpacker<'c, A>
where
    A: RowUnpackAccess,
{
    /// The data, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x): the
    /// required terminal.
    ///
    /// # Errors
    /// - With a [`RowValueRefusal`] cause: `Lookup` when nothing is at the path
    ///   (found: none); `Illegal` when what is there is no tensor data, or of
    ///   none of the dtypes, or of a shape the contract refuses (the contract's
    ///   report is the error's details).
    /// - `Unsupported` when the value found has no description (a quantized
    ///   dtype).
    /// - `Illegal` for a path that is no path, or one below a value.
    ///
    /// On an error, the row is unchanged.
    pub fn try_unpack(self) -> BunsenResult<RowTensorData> {
        self.try_unpack_sizes(&[]).map(|(data, [])| data)
    }

    /// The data, or `None` when nothing is at the path, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x): the
    /// optional terminal, for a column that may be absent (Maybe).
    ///
    /// # Errors
    /// As [`try_unpack`](Self::try_unpack), except for absence: only what is
    /// there and wrong.
    pub fn try_unpack_maybe(self) -> BunsenResult<Option<RowTensorData>> {
        Ok(self.try_unpack_sizes_maybe(&[])?.map(|(data, [])| data))
    }

    /// The data, and the sizes of `keys` the shape contract solved, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x): the
    /// required terminal.
    ///
    /// # Errors
    /// As [`try_unpack`](Self::try_unpack).
    ///
    /// # Panics
    /// When `keys` is not empty and no [`shape`](Self::shape) was given, or a
    /// key is not a name of the contract.
    pub fn try_unpack_sizes<const N: usize>(
        self,
        keys: &[&'c str; N],
    ) -> BunsenResult<(RowTensorData, [usize; N])> {
        let (path, sizes) = self.try_check(self.access.row(), keys)?;
        let value = self.access.take_value(&path);
        let Ok(data) = RowTensorData::try_from_row_value(value) else {
            unreachable!("checked as tensor data")
        };
        Ok((data, sizes))
    }

    /// As [`try_unpack_sizes`](Self::try_unpack_sizes), or `None` when
    /// nothing is at the path: the optional terminal.
    ///
    /// # Errors
    /// As [`try_unpack`](Self::try_unpack), except for absence.
    ///
    /// # Panics
    /// As [`try_unpack_sizes`](Self::try_unpack_sizes).
    pub fn try_unpack_sizes_maybe<const N: usize>(
        self,
        keys: &[&'c str; N],
    ) -> BunsenResult<Option<(RowTensorData, [usize; N])>> {
        if is_absent(&self.path, self.access.row()) {
            return Ok(None);
        }
        self.try_unpack_sizes(keys).map(Some)
    }
}

/// Whether nothing is at `path` in `row`.
fn is_absent(
    path: &Result<RowPath, RowNameError>,
    row: &Row,
) -> bool {
    matches!(path, Ok(path) if matches!(row.resolve(path), Err(RowAccessProblem::Absent)))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use bunsen::{
        contracts::shape_contract,
        errors::testing::ErrorMatcher,
        public::burn::tensor::{
            Bool,
            Float,
            Int,
            TensorData,
        },
        support::testing::cpu_device,
    };

    use super::*;
    use crate::row::tests::{
        refused,
        refused_value,
    };

    static CHW: ShapeContract = shape_contract!["c", "h" = "rows" * "size", "w"];

    /// `{image: f32 [3, 8, 5], mask: bool [2], n: u64, ns: {}}`.
    fn row() -> Row {
        let device = cpu_device();
        let mut r = Row::new();
        r.try_put("image", Tensor::<3, Float>::zeros([3, 8, 5], &device))
            .unwrap();
        r.try_put("mask", Tensor::<1, Bool>::empty([2], &device))
            .unwrap();
        r.try_put("n", 1u64).unwrap();
        r.try_put("ns", Row::new()).unwrap();
        r
    }

    #[test]
    fn test_read_keeps_the_value_and_remove_takes_it() {
        let mut r = row();
        let image = r.try_value("image").unwrap().clone();
        let read = r.read_tensor::<3, Float>("image").try_unpack().unwrap();
        assert_eq!(read.dims(), [3, 8, 5]);
        assert!(r.try_value("image").unwrap().is_ident(&image));
        drop(image);
        drop(read);

        let RowValue::Tensor(handle) = r.try_value("image").unwrap() else {
            unreachable!()
        };
        assert_eq!(Arc::strong_count(handle), 1);
        let taken = r.remove_tensor::<3, Float>("image").try_unpack().unwrap();
        assert_eq!(taken.dims(), [3, 8, 5]);
        assert!(!r.contains(&RowPath::parse("image")));
    }

    #[test]
    fn test_sizes_are_solved_by_the_shape_contract() {
        let r = row();
        let (_, [c, rows, w]) = r
            .read_tensor::<3, Float>("image")
            .shape(&CHW, &[("size", 4)])
            .try_unpack_sizes(&["c", "rows", "w"])
            .unwrap();
        assert_eq!([c, rows, w], [3, 2, 5]);
        let mut r = r;
        let (_, [h]) = r
            .remove_tensor::<3, Float>("image")
            .dtype(TensorDType::F32)
            .shape(&CHW, &[("size", 2)])
            .try_unpack_sizes(&["h"])
            .unwrap();
        assert_eq!(h, 8);
    }

    #[test]
    fn test_a_refused_shape_reports_the_contract_and_leaves_the_row() {
        let mut r = row();
        let before = r.clone();
        let result = r
            .remove_tensor::<3, Float>("image")
            .shape(&CHW, &[("size", 3)])
            .try_unpack_sizes(&["rows"]);
        refused_value(
            "image",
            "{tensor: {dkind: float, rank: 3, shape: [c, h=(rows*size), w]}} where {size: 3}",
            Some("{tensor: {dkind: float, dtype: f32, shape: [3, 8, 5]}}"),
        )
        .assert_err(&result);
        let details = result.err().unwrap().details().unwrap().to_string();
        assert!(details.contains("No integer solution."), "{details}");
        assert!(r.is_ident(&before));
    }

    #[test]
    fn test_refusals_state_what_was_expected_and_found() {
        let mut r = row();
        let before = r.clone();
        refused_value(
            "image",
            "{tensor: {dkind: float, rank: 2}}",
            Some("{tensor: {dkind: float, dtype: f32, shape: [3, 8, 5]}}"),
        )
        .message_eq(
            "image: expected {tensor: {dkind: float, rank: 2}}, \
             found {tensor: {dkind: float, dtype: f32, shape: [3, 8, 5]}}",
        )
        .assert_err(&r.remove_tensor::<2, Float>("image").try_unpack());
        refused_value(
            "image",
            "{tensor: {dkind: int, rank: 3}}",
            Some("{tensor: {dkind: float, dtype: f32, shape: [3, 8, 5]}}"),
        )
        .assert_err(&r.read_tensor::<3, Int>("image").try_unpack());
        refused_value(
            "image",
            "{tensor: {dkind: float, dtype: f64, rank: 3}}",
            Some("{tensor: {dkind: float, dtype: f32, shape: [3, 8, 5]}}"),
        )
        .assert_err(
            &r.remove_tensor::<3, Float>("image")
                .dtype(TensorDType::F64)
                .try_unpack(),
        );
        refused_value("n", "{tensor: {dkind: bool, rank: 1}}", Some("u64"))
            .assert_err(&r.remove_tensor::<1, Bool>("n").try_unpack());
        refused_value("ns", "{tensor: {dkind: bool, rank: 1}}", Some("{row: {}}"))
            .assert_err(&r.remove_tensor::<1, Bool>("ns").try_unpack());
        refused_value("gone", "{tensor: {dkind: bool, rank: 1}}", None)
            .assert_err(&r.remove_tensor::<1, Bool>("gone").try_unpack());
        refused(
            "n.x",
            RowAccessProblem::BelowValue {
                at: RowPath::parse("n"),
            },
        )
        .assert_err(&r.read_tensor::<1, Bool>("n.x").try_unpack());
        ErrorMatcher::illegal().assert_err(&r.read_tensor::<1, Bool>("a..b").try_unpack());
        assert!(r.is_ident(&before));
    }

    #[test]
    fn test_maybe_is_none_only_for_absence() {
        let mut r = row();
        assert!(
            r.read_tensor::<1, Bool>("gone")
                .try_unpack_maybe()
                .unwrap()
                .is_none()
        );
        assert!(
            r.remove_tensor::<1, Bool>("ns.gone")
                .try_unpack_maybe()
                .unwrap()
                .is_none()
        );
        assert!(
            r.read_tensor::<1, Bool>("mask")
                .try_unpack_maybe()
                .unwrap()
                .is_some()
        );
        ErrorMatcher::illegal().assert_err(&r.read_tensor::<1, Bool>("n").try_unpack_maybe());
        assert!(
            r.remove_tensor::<1, Bool>("mask")
                .try_unpack_maybe()
                .unwrap()
                .is_some()
        );
        ErrorMatcher::illegal().assert_err(&r.remove_tensor::<2, Bool>("image").try_unpack_maybe());
        assert!(!r.contains(&RowPath::parse("mask")));
    }

    #[test]
    fn test_a_dtype_set_admits_any_of_its_dtypes_and_a_refusal_lists_it() {
        let r = row();
        let image = r
            .read_tensor::<3, Float>("image")
            .dtypes(&[TensorDType::F16, TensorDType::F32])
            .try_unpack()
            .unwrap();
        assert_eq!(image.dims(), [3, 8, 5]);
        refused_value(
            "image",
            "{tensor: {dkind: float, dtype: [f16, bf16], rank: 3}}",
            Some("{tensor: {dkind: float, dtype: f32, shape: [3, 8, 5]}}"),
        )
        .assert_err(
            &r.read_tensor::<3, Float>("image")
                .dtypes(&[TensorDType::F16, TensorDType::BF16])
                .try_unpack(),
        );
        // `dtype(x)` is the set of one.
        assert_eq!(
            r.read_tensor::<3, Float>("image")
                .dtype(TensorDType::F64)
                .expected(),
            r.read_tensor::<3, Float>("image")
                .dtypes(&[TensorDType::F64])
                .expected(),
        );
    }

    #[test]
    fn test_sizes_maybe_is_none_only_for_absence() {
        let mut r = row();
        let before = r.clone();
        assert!(
            r.read_tensor::<3, Float>("gone")
                .shape(&CHW, &[("size", 4)])
                .try_unpack_sizes_maybe(&["rows"])
                .unwrap()
                .is_none()
        );
        refused_value(
            "image",
            "{tensor: {dkind: float, rank: 3, shape: [c, h=(rows*size), w]}} where {size: 3}",
            Some("{tensor: {dkind: float, dtype: f32, shape: [3, 8, 5]}}"),
        )
        .assert_err(
            &r.remove_tensor::<3, Float>("image")
                .shape(&CHW, &[("size", 3)])
                .try_unpack_sizes_maybe(&["rows"]),
        );
        assert!(r.is_ident(&before));
        let (_, [rows]) = r
            .remove_tensor::<3, Float>("image")
            .shape(&CHW, &[("size", 4)])
            .try_unpack_sizes_maybe(&["rows"])
            .unwrap()
            .unwrap();
        assert_eq!(rows, 2);
        assert!(!r.contains(&RowPath::parse("image")));
    }

    /// `{pixels: u8 [2, 2, 3], n: u64}`.
    fn data_row() -> Row {
        let mut r = Row::new();
        r.try_put(
            "pixels",
            RowTensorData::try_new(TensorData::new(vec![0u8; 12], [2, 2, 3])).unwrap(),
        )
        .unwrap();
        r.try_put("n", 1u64).unwrap();
        r
    }

    static HWC: ShapeContract = shape_contract!["h", "w", "c"];

    #[test]
    fn test_tensor_data_read_keeps_the_value_and_remove_takes_it() {
        let mut r = data_row();
        let read = r.read_tensor_data("pixels").try_unpack().unwrap();
        let RowValue::TensorData(held) = r.try_value("pixels").unwrap() else {
            unreachable!()
        };
        assert!(read.is_ident(held));
        let (taken, [h, c]) = r
            .remove_tensor_data("pixels")
            .dtype(TensorDType::U8)
            .shape(&HWC, &[])
            .try_unpack_sizes(&["h", "c"])
            .unwrap();
        assert!(taken.is_ident(&read));
        assert_eq!([h, c], [2, 3]);
        assert!(!r.contains(&RowPath::parse("pixels")));
    }

    #[test]
    fn test_tensor_data_refusals_share_the_tensor_unpackers_shape() {
        let mut r = data_row();
        let before = r.clone();
        refused_value(
            "pixels",
            "{tensor_data: {dtype: [f32, f16]}}",
            Some("{tensor_data: {dkind: int, dtype: u8, shape: [2, 2, 3]}}"),
        )
        .message_eq(
            "pixels: expected {tensor_data: {dtype: [f32, f16]}}, \
             found {tensor_data: {dkind: int, dtype: u8, shape: [2, 2, 3]}}",
        )
        .assert_err(
            &r.remove_tensor_data("pixels")
                .dtypes(&[TensorDType::F32, TensorDType::F16])
                .try_unpack(),
        );
        static HW: ShapeContract = shape_contract!["h", "w"];
        let result = r
            .remove_tensor_data("pixels")
            .shape(&HW, &[("h", 2)])
            .try_unpack();
        refused_value(
            "pixels",
            "{tensor_data: {shape: [h, w]}} where {h: 2}",
            Some("{tensor_data: {dkind: int, dtype: u8, shape: [2, 2, 3]}}"),
        )
        .assert_err(&result);
        assert!(result.err().unwrap().details().is_some());
        refused_value("n", "tensor_data", Some("u64"))
            .assert_err(&r.read_tensor_data("n").try_unpack());
        refused_value("gone", "tensor_data", None)
            .assert_err(&r.remove_tensor_data("gone").try_unpack());
        refused(
            "n.x",
            RowAccessProblem::BelowValue {
                at: RowPath::parse("n"),
            },
        )
        .assert_err(&r.read_tensor_data("n.x").try_unpack());
        ErrorMatcher::illegal().assert_err(&r.read_tensor_data("a..b").try_unpack());
        assert!(r.is_ident(&before));
    }

    #[test]
    fn test_tensor_data_maybe_is_none_only_for_absence() {
        let mut r = data_row();
        assert!(
            r.read_tensor_data("gone")
                .try_unpack_maybe()
                .unwrap()
                .is_none()
        );
        assert!(
            r.remove_tensor_data("ns.gone")
                .shape(&HWC, &[])
                .try_unpack_sizes_maybe(&["c"])
                .unwrap()
                .is_none()
        );
        ErrorMatcher::illegal().assert_err(&r.read_tensor_data("n").try_unpack_maybe());
        ErrorMatcher::illegal().assert_err(
            &r.read_tensor_data("pixels")
                .dtype(TensorDType::Bool)
                .try_unpack_maybe(),
        );
        assert!(
            r.remove_tensor_data("pixels")
                .try_unpack_maybe()
                .unwrap()
                .is_some()
        );
        assert!(!r.contains(&RowPath::parse("pixels")));
    }

    #[test]
    #[should_panic(expected = "sizes unpacked with no shape contract")]
    fn test_sizes_without_a_shape_contract_panic() {
        let r = row();
        let _ = r.read_tensor::<3, Float>("image").try_unpack_sizes(&["h"]);
    }
}
