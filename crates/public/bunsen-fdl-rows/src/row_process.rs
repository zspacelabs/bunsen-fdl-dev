//! What an op body implements: a row in, a row out.

use bunsen::errors::BunsenResult;

use crate::row::Row;

/// An op body: consumes its input row and produces its output row.
///
/// The body owns its input, so it may read a value (a handle clone), move it
/// out, pass it on without naming its kind, or handle a namespace whole. It
/// reads values through unpackers that state what it expects in its own
/// types: [`Row::try_read`] and [`Row::try_remove`] for a value of one kind,
/// and a [`TensorUnpacker`](crate::TensorUnpacker)
/// ([`Row::read_tensor`], [`Row::remove_tensor`]) for a tensor's rank, kind,
/// dtype and shape. What it leaves in the input is dropped with it. A
/// device, and any other setting, is held from construction: the row never
/// carries one.
///
/// Selecting the input from an outer row and binding the output back are
/// the caller's ([`Row::try_pick`], [`Row::try_put_binds`]); a body knows
/// only its own names.
pub trait RowProcess: Send + Sync {
    /// Runs the body on `input`, from a
    /// [fallible `try_x`](bunsen::errors#convention-try_x-and-x).
    ///
    /// # Errors
    /// The body's own; a value the input lacks, or holds of another kind,
    /// dtype or shape than the body expects, is refused with a
    /// [`RowValueRefusal`](bunsen_fdl_base::RowValueRefusal)
    /// cause.
    fn try_run(
        &self,
        input: Row,
    ) -> BunsenResult<Row>;
}

impl<F> RowProcess for F
where
    F: Fn(Row) -> BunsenResult<Row> + Send + Sync,
{
    fn try_run(
        &self,
        input: Row,
    ) -> BunsenResult<Row> {
        self(input)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use bunsen::{
        public::burn::{
            Tensor,
            tensor::{
                Bool,
                Float,
            },
        },
        support::testing::cpu_device,
    };
    use bunsen_fdl_base::RowPath;

    use super::*;
    use crate::{
        row::tests::refused_value,
        row_edits::{
            RowBind,
            RowPick,
        },
        row_value::RowValue,
    };

    fn p(text: &str) -> RowPath {
        RowPath::parse(text)
    }

    /// Accepts `{x: tensor float rank 3, t: f64}`, yields
    /// `{m: tensor bool rank 3}`.
    struct Threshold;

    impl RowProcess for Threshold {
        fn try_run(
            &self,
            mut input: Row,
        ) -> BunsenResult<Row> {
            let image = input.remove_tensor::<3, Float>("x").try_unpack()?;
            let level: f64 = input.try_read("t")?;
            let mut out = Row::new();
            out.try_put("m", image.greater_elem(level))?;
            Ok(out)
        }
    }

    /// Accepts `{meta: {run_id: string, host: maybe string}, seed: u64}`,
    /// yields `{meta: {run_id, host?, tag: string}, run_seed: u64}`: a leaf
    /// added inside a namespace given whole, and a scalar renamed unread.
    struct Annotate;

    impl RowProcess for Annotate {
        fn try_run(
            &self,
            mut input: Row,
        ) -> BunsenResult<Row> {
            let run_id: Arc<str> = input.try_read("meta.run_id")?;
            let host: Option<Arc<str>> = input.try_read_maybe("meta.host")?;
            let tag = format!("{run_id}@{}", host.as_deref().unwrap_or("local"));
            let mut meta = input.try_remove_namespace("meta")?;
            meta.try_put("tag", tag)?;
            let seed = input.try_remove_value("seed")?;
            let mut out = Row::new();
            out.try_put("meta", meta)?;
            out.try_put("run_seed", seed)?;
            Ok(out)
        }
    }

    /// The book's `denoise_threshold` input, less the blur: `{image, level,
    /// note}`.
    fn threshold_row() -> Row {
        let device = cpu_device();
        let mut r = Row::new();
        let image = Tensor::<3, Float>::from_floats([[[0.2, 0.7], [0.9, 0.1]]], &device);
        r.try_put("image", image).unwrap();
        r.try_put("level", 0.5f64).unwrap();
        r.try_put("note", "calibrated").unwrap();
        r
    }

    #[test]
    fn test_threshold_through_a_transaction() {
        // `select: {x: image, t: level}, write: {mask: m}`; `level` is then
        // released, as the book's plan does after its last read.
        let mut r = threshold_row();
        let image = r.try_value("image").unwrap().clone();
        let x = r
            .try_pick(&[
                RowPick::share(p("x"), p("image")),
                RowPick::share(p("t"), p("level")),
            ])
            .unwrap();
        let y = Threshold.try_run(x).unwrap();
        let out = r
            .try_put_binds(&[], &[RowBind::new(p("mask"), p("m"))], y)
            .unwrap();
        assert!(out.released.is_empty() && out.discarded.is_empty());
        let released = r.try_release_paths(&[p("level")]).unwrap();
        assert!(released.contains(&p("level")));

        let names: Vec<String> = r.names().map(ToString::to_string).collect();
        assert_eq!(names, ["image", "mask", "note"]);
        assert!(r.try_value("image").unwrap().is_ident(&image));
        let mask: Tensor<3, Bool> = r.try_read("mask").unwrap();
        assert_eq!(
            mask.into_data().try_to_vec::<bool>().unwrap(),
            [false, true, true, false]
        );
    }

    #[test]
    fn test_threshold_refuses_a_wrong_rank() {
        let device = cpu_device();
        let mut x = Row::new();
        x.try_put("x", Tensor::<2, Float>::zeros([2, 2], &device))
            .unwrap();
        x.try_put("t", 0.5f64).unwrap();
        refused_value(
            "x",
            "{tensor: {dkind: float, rank: 3}}",
            Some("{tensor: {dkind: float, dtype: f32, shape: [2, 2]}}"),
        )
        .assert_err(&Threshold.try_run(x));

        let mut x = Row::new();
        x.try_put("x", Tensor::<3, Float>::zeros([1, 2, 2], &device))
            .unwrap();
        refused_value("t", "f64", None).assert_err(&Threshold.try_run(x));
    }

    /// b12's shape: `{meta: {run_id, host}, seed, bundle: {image}}`.
    fn annotate_row(host: bool) -> Row {
        let mut r = Row::new();
        r.try_put("meta", Row::new()).unwrap();
        r.try_put("meta.run_id", "r1").unwrap();
        if host {
            r.try_put("meta.host", "gpu0").unwrap();
        }
        r.try_put("seed", 42u64).unwrap();
        r.try_put("bundle", Row::new()).unwrap();
        r.try_put("bundle.image", 1.5f64).unwrap();
        r
    }

    #[test]
    fn test_annotate_through_a_transaction() {
        // `select: {meta: meta, seed: seed}, update: {meta: meta},
        //  drop: [seed], write: {run_seed: run_seed}`.
        for host in [true, false] {
            let mut r = annotate_row(host);
            let run_id = r.try_value("meta.run_id").unwrap().clone();
            let seed = r.try_value("seed").unwrap().clone();
            let bundle_image = r.try_value("bundle.image").unwrap().clone();
            let x = r
                .try_pick(&[
                    RowPick::share(p("meta"), p("meta")),
                    RowPick::share(p("seed"), p("seed")),
                ])
                .unwrap();
            let y = Annotate.try_run(x).unwrap();
            let out = r
                .try_put_binds(
                    &[p("meta"), p("seed")],
                    &[
                        RowBind::new(p("meta"), p("meta")),
                        RowBind::new(p("run_seed"), p("run_seed")),
                    ],
                    y,
                )
                .unwrap();
            assert!(out.discarded.is_empty());
            assert!(out.released.try_value("seed").unwrap().is_ident(&seed));

            let leaves: Vec<String> = r.leaves().iter().map(|(p, _)| p.to_string()).collect();
            let expected: &[&str] = if host {
                &[
                    "bundle.image",
                    "meta.host",
                    "meta.run_id",
                    "meta.tag",
                    "run_seed",
                ]
            } else {
                &["bundle.image", "meta.run_id", "meta.tag", "run_seed"]
            };
            assert_eq!(leaves, expected);
            assert!(r.try_value("run_seed").unwrap().is_ident(&seed));
            assert!(r.try_value("meta.run_id").unwrap().is_ident(&run_id));
            assert!(r.try_value("bundle.image").unwrap().is_ident(&bundle_image));
            let tag: String = r.try_read("meta.tag").unwrap();
            assert_eq!(tag, if host { "r1@gpu0" } else { "r1@local" });
        }
    }

    #[test]
    fn test_annotate_refuses_a_run_id_of_another_kind() {
        let mut x = Row::new();
        x.try_put("meta", Row::new()).unwrap();
        x.try_put("meta.run_id", 7u64).unwrap();
        x.try_put("seed", 42u64).unwrap();
        refused_value("meta.run_id", "string", Some("u64"))
            .message_eq("meta.run_id: expected string, found u64")
            .assert_err(&Annotate.try_run(x));
        let mut x = Row::new();
        x.try_put("seed", 42u64).unwrap();
        refused_value("meta.run_id", "string", None).assert_err(&Annotate.try_run(x));
    }

    #[test]
    fn test_identity_rename_keeps_the_value() {
        // b10's `rename_seed`: no op, `select: {v: seed}, drop: [seed],
        // write: {run_seed: v}`.
        let mut r = annotate_row(true);
        let seed = r.try_value("seed").unwrap().clone();
        let x = r.try_pick(&[RowPick::take(p("v"), p("seed"))]).unwrap();
        let identity = |row: Row| -> BunsenResult<Row> { Ok(row) };
        let y = identity.try_run(x).unwrap();
        r.try_put_binds(&[p("seed")], &[RowBind::new(p("run_seed"), p("v"))], y)
            .unwrap();
        assert!(!r.contains(&p("seed")));
        assert!(r.try_value("run_seed").unwrap().is_ident(&seed));
    }

    #[test]
    fn test_a_moved_tensor_reaches_the_body_with_one_owner() {
        // `select: {x: image}, update: {image: y}` with the select a move:
        // the body holds the only handle.
        let mut r = threshold_row();
        let x = r.try_pick(&[RowPick::take(p("x"), p("image"))]).unwrap();
        let RowValue::Tensor(handle) = x.try_value("x").unwrap() else {
            unreachable!()
        };
        assert_eq!(Arc::strong_count(handle), 1);
        let body = |mut row: Row| -> BunsenResult<Row> {
            let image = row.remove_tensor::<3, Float>("x").try_unpack()?;
            let mut out = Row::new();
            out.try_put("y", image.mul_scalar(2.0))?;
            Ok(out)
        };
        let y = body.try_run(x).unwrap();
        r.try_put_binds(&[p("image")], &[RowBind::new(p("image"), p("y"))], y)
            .unwrap();
        let image: Tensor<3, Float> = r.try_read("image").unwrap();
        assert_eq!(
            image.into_data().try_to_vec::<f32>().unwrap(),
            [0.4, 1.4, 1.8, 0.2]
        );
    }
}
