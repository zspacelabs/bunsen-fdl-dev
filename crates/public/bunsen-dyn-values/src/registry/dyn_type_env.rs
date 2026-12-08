use std::fmt;

use super::{
    dyn_type_lookup::sealed,
    dyn_type_map::{
        DynTypeMap,
        dyn_type_map_fmt_names,
        dyn_type_map_lock,
    },
};
use crate::{
    DynTypeHandle,
    DynTypeLookup,
    DynValueSeed,
};

/// A read-only, live view of a [`DynTypeRegistry`].
///
/// Cheap to clone and shareable across threads. Holders can look dyn types up,
/// but cannot alter the registry. Made only by
/// [`DynTypeRegistry::env`].
///
/// [`DynTypeRegistry`]: crate::DynTypeRegistry
/// [`DynTypeRegistry::env`]: crate::DynTypeRegistry::env
#[derive(Clone)]
pub struct DynTypeEnv {
    dyn_types: DynTypeMap,
}

impl DynTypeEnv {
    /// A view of `dyn_types`.
    pub(super) fn new(dyn_types: DynTypeMap) -> Self {
        DynTypeEnv { dyn_types }
    }
}

impl fmt::Debug for DynTypeEnv {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        dyn_type_map_fmt_names("DynTypeEnv", &self.dyn_types, f)
    }
}

impl sealed::Sealed for DynTypeEnv {}

impl DynTypeLookup for DynTypeEnv {
    fn lookup(
        &self,
        type_name: &str,
    ) -> Option<DynTypeHandle> {
        dyn_type_map_lock(&self.dyn_types).get(type_name).cloned()
    }

    fn dyn_value_seed(&self) -> DynValueSeed<'_> {
        DynValueSeed::new(self)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::{
        DynTypeRegistry,
        testing::*,
    };

    #[test]
    fn test_env_is_send_sync() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<DynTypeEnv>();
    }

    #[test]
    fn test_lookup() {
        let env = registry().env();

        let found = env.lookup(PROBE_NAME).expect("known");
        assert_eq!(found.type_name(), PROBE_NAME);

        assert!(env.lookup("bunsen.test.Unknown").is_none());
    }

    #[test]
    fn test_env_is_a_live_view() {
        let registry = DynTypeRegistry::new();
        let env = registry.env();
        assert!(env.lookup(PROBE_NAME).is_none());

        let dyn_type = probe_dyn_type();
        registry.register(dyn_type.clone()).expect("register");

        let found = env.lookup(PROBE_NAME).expect("visible through env");
        assert!(Arc::ptr_eq(&found, &dyn_type));
    }

    #[test]
    fn test_clones_read_across_threads() {
        let registry = DynTypeRegistry::from_dyn_types([probe_dyn_type()]).expect("registry");
        let env = registry.env();

        let reader = env.clone();
        let found = std::thread::spawn(move || reader.lookup(PROBE_NAME))
            .join()
            .expect("join");
        assert!(found.is_some());
    }

    #[test]
    fn test_debug_lists_type_names() {
        let registry = DynTypeRegistry::from_dyn_types([probe_dyn_type()]).expect("registry");
        assert_eq!(
            format!("{:?}", registry.env()),
            format!("DynTypeEnv([{PROBE_NAME:?}])")
        );
    }
}
