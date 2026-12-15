//! Probe: does burn update a tensor in place once it leaves a row with one
//! handle?
//!
//! Counts the bytes allocated while an op runs on a 4 MiB tensor, by a
//! counting global allocator: an op that writes in place allocates no new
//! buffer. Run with `cargo run -p bunsen-fdl-rows --example in_place_probe`.

use std::{
    alloc::{
        GlobalAlloc,
        Layout,
        System,
    },
    sync::atomic::{
        AtomicUsize,
        Ordering,
    },
};

use bunsen::{
    public::burn::{
        Tensor,
        tensor::Float,
    },
    support::testing::cpu_device,
};
use bunsen_fdl_base::RowPath;
use bunsen_fdl_rows::{
    Row,
    RowPick,
};

struct Counting;

static ALLOCATED: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(
        &self,
        layout: Layout,
    ) -> *mut u8 {
        ALLOCATED.fetch_add(layout.size(), Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(
        &self,
        ptr: *mut u8,
        layout: Layout,
    ) {
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static GLOBAL: Counting = Counting;

const N: usize = 1 << 20;

/// The bytes allocated while `f` runs.
fn allocated_by<T>(f: impl FnOnce() -> T) -> (T, usize) {
    let before = ALLOCATED.load(Ordering::Relaxed);
    let out = f();
    (out, ALLOCATED.load(Ordering::Relaxed) - before)
}

fn report(
    case: &str,
    bytes: usize,
) {
    let buffer = N * 4;
    let verdict = if bytes >= buffer {
        "new buffer"
    } else {
        "in place"
    };
    println!("{case:<52} {bytes:>9} bytes allocated: {verdict}");
}

fn main() {
    let device = cpu_device();
    let fresh = || Tensor::<1, Float>::zeros([N], &device);
    let path = |text: &str| RowPath::parse(text);

    // Baseline: a tensor with one owner, never in a row.
    let t = fresh();
    let (_, bytes) = allocated_by(|| t.add_scalar(1.0));
    report("plain tensor, one owner", bytes);
    let t = fresh();
    let kept = t.clone();
    let (_, bytes) = allocated_by(|| t.add_scalar(1.0));
    report("plain tensor, cloned", bytes);
    drop(kept);

    // Removed from a row that held the only handle.
    let mut row = Row::new();
    row.try_put("image", fresh()).unwrap();
    let image = row.remove_tensor::<1, Float>("image").try_unpack().unwrap();
    let (_, bytes) = allocated_by(|| image.add_scalar(1.0));
    report("row, remove_tensor, one handle", bytes);

    // Moved through a pick into an op row, then removed by the body.
    let mut row = Row::new();
    row.try_put("image", fresh()).unwrap();
    let mut op_row = row
        .try_pick(&[RowPick::take(path("x"), path("image"))])
        .unwrap();
    let image = op_row.remove_tensor::<1, Float>("x").try_unpack().unwrap();
    let (_, bytes) = allocated_by(|| image.add_scalar(1.0));
    report("row, pick Move, then remove_tensor in the body", bytes);

    // Shared: the outer row keeps a handle.
    let mut row = Row::new();
    row.try_put("image", fresh()).unwrap();
    let mut op_row = row
        .try_pick(&[RowPick::share(path("x"), path("image"))])
        .unwrap();
    let image = op_row.remove_tensor::<1, Float>("x").try_unpack().unwrap();
    let (out, bytes) = allocated_by(|| image.add_scalar(1.0));
    report("row, pick Share, then remove_tensor in the body", bytes);
    let left: Tensor<1, Float> = row.try_read("image").unwrap();
    let left = left.into_data().try_to_vec::<f32>().unwrap();
    let out = out.into_data().try_to_vec::<f32>().unwrap();
    println!(
        "shared: the row's tensor still reads {}, the edited one {}",
        left[0], out[0]
    );
}
