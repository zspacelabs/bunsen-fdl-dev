use std::{
    collections::BTreeMap,
    fmt,
    sync::{
        Arc,
        Mutex,
        MutexGuard,
        PoisonError,
    },
};

use crate::DynTypeHandle;

/// The shared, mutex-protected dyn type map.
pub(super) type DynTypeMap = Arc<Mutex<BTreeMap<String, DynTypeHandle>>>;

/// Locks `dyn_types`.
///
/// Every critical section is a single map operation, so a poisoned lock
/// cannot hold a torn map; the poison is ignored.
pub(super) fn dyn_type_map_lock(
    dyn_types: &DynTypeMap
) -> MutexGuard<'_, BTreeMap<String, DynTypeHandle>> {
    dyn_types.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Formats `dyn_types` as `name([type names...])`.
pub(super) fn dyn_type_map_fmt_names(
    name: &str,
    dyn_types: &DynTypeMap,
    f: &mut fmt::Formatter<'_>,
) -> fmt::Result {
    f.debug_tuple(name)
        .field(&dyn_type_map_lock(dyn_types).keys().collect::<Vec<_>>())
        .finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::*;

    struct Shown<'a>(&'a DynTypeMap);

    impl fmt::Debug for Shown<'_> {
        fn fmt(
            &self,
            f: &mut fmt::Formatter<'_>,
        ) -> fmt::Result {
            dyn_type_map_fmt_names("Map", self.0, f)
        }
    }

    #[test]
    fn test_fmt_names() {
        let dyn_types = DynTypeMap::default();
        assert_eq!(format!("{:?}", Shown(&dyn_types)), "Map([])");

        dyn_type_map_lock(&dyn_types).insert(PROBE_NAME.to_string(), probe_dyn_type());
        assert_eq!(
            format!("{:?}", Shown(&dyn_types)),
            format!("Map([{PROBE_NAME:?}])")
        );
    }

    #[test]
    fn test_lock_ignores_poison() {
        let dyn_types = DynTypeMap::default();

        let poisoner = dyn_types.clone();
        let result = std::thread::spawn(move || {
            let _guard = dyn_type_map_lock(&poisoner);
            panic!("poison the lock");
        })
        .join();
        assert!(result.is_err());
        assert!(dyn_types.is_poisoned());

        dyn_type_map_lock(&dyn_types).insert(PROBE_NAME.to_string(), probe_dyn_type());
        assert!(dyn_type_map_lock(&dyn_types).contains_key(PROBE_NAME));
    }
}
