use std::fmt;

use bunsen::errors::BunsenResult;

use super::{
    dyn_type_lookup::sealed,
    dyn_type_map::{
        DynTypeMap,
        dyn_type_map_fmt_names,
        dyn_type_map_lock,
    },
};
use crate::{
    DynTypeEnv,
    DynTypeHandle,
    DynTypeLookup,
    DynValueSeed,
    errors,
};

/// A thread-safe, mutable handle to a set of dyn types, keyed by type name.
///
/// Clones share the same dyn types. The registry is for configuration-level
/// controllers; hand delegates a read-only [`DynTypeEnv`] via
/// [`env`](Self::env) instead.
#[derive(Clone, Default)]
pub struct DynTypeRegistry {
    dyn_types: DynTypeMap,
}

impl fmt::Debug for DynTypeRegistry {
    fn fmt(
        &self,
        f: &mut fmt::Formatter<'_>,
    ) -> fmt::Result {
        dyn_type_map_fmt_names("DynTypeRegistry", &self.dyn_types, f)
    }
}

impl sealed::Sealed for DynTypeRegistry {}

impl DynTypeLookup for DynTypeRegistry {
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

impl DynTypeRegistry {
    /// An empty registry.
    pub fn new() -> Self {
        Self::default()
    }

    /// A registry holding `dyn_types`.
    ///
    /// # Returns
    /// `Lookup` (duplicate) if two dyn types share a type name.
    pub fn from_dyn_types(
        dyn_types: impl IntoIterator<Item = DynTypeHandle>
    ) -> BunsenResult<Self> {
        let registry = Self::new();
        for dyn_type in dyn_types {
            registry.register(dyn_type)?;
        }
        Ok(registry)
    }

    /// Registers `dyn_type` under its type name.
    ///
    /// # Returns
    /// `Lookup` (duplicate) if the type name is already registered,
    /// even to the same dyn type.
    pub fn register(
        &self,
        dyn_type: DynTypeHandle,
    ) -> BunsenResult<()> {
        let mut dyn_types = dyn_type_map_lock(&self.dyn_types);
        let type_name = dyn_type.type_name();
        if dyn_types.contains_key(type_name) {
            return Err(errors::duplicate("dyn type", type_name));
        }
        dyn_types.insert(type_name.to_string(), dyn_type);
        Ok(())
    }

    /// A read-only, live view of this registry.
    ///
    /// The env sees dyn types registered after it was made.
    pub fn env(&self) -> DynTypeEnv {
        DynTypeEnv::new(self.dyn_types.clone())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use bunsen::errors::{
        BunsenErrorKind,
        testing::ErrorMatcher,
    };

    use super::*;
    use crate::testing::*;

    #[test]
    fn test_registry_is_send_sync() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<DynTypeRegistry>();
    }

    #[test]
    fn test_new_is_empty() {
        let registry = DynTypeRegistry::new();
        assert!(registry.lookup(PROBE_NAME).is_none());
        assert_eq!(format!("{registry:?}"), "DynTypeRegistry([])");
    }

    #[test]
    fn test_register_and_lookup() {
        let registry = DynTypeRegistry::new();
        let dyn_type = probe_dyn_type();
        registry.register(dyn_type.clone()).expect("register");

        let found = registry.lookup(PROBE_NAME).expect("known");
        assert!(Arc::ptr_eq(&found, &dyn_type));

        assert!(registry.lookup("bunsen.test.Unknown").is_none());
    }

    #[test]
    fn test_from_dyn_types() {
        let registry = registry();
        for name in [PROBE_NAME, MARKER_NAME, CELSIUS_NAME, HANDLE_NAME] {
            let found = registry.lookup(name).expect("known");
            assert_eq!(found.type_name(), name);
        }

        let err = DynTypeRegistry::from_dyn_types([probe_dyn_type(), probe_dyn_type()])
            .expect_err("duplicate");
        ErrorMatcher::kind(BunsenErrorKind::Lookup).assert(&err);
    }

    #[test]
    fn test_register_rejects_duplicates() {
        let registry = DynTypeRegistry::new();
        let dyn_type = probe_dyn_type();
        registry.register(dyn_type.clone()).expect("first");

        // Even the same dyn type cannot be registered twice.
        let err = registry.register(dyn_type.clone()).expect_err("same");
        ErrorMatcher::kind(BunsenErrorKind::Lookup)
            .display_contains(PROBE_NAME)
            .assert(&err);

        assert!(registry.register(probe_dyn_type()).is_err());

        // The original registration is untouched.
        let found = registry.lookup(PROBE_NAME).expect("known");
        assert!(Arc::ptr_eq(&found, &dyn_type));
    }

    #[test]
    fn test_clones_share_dyn_types_across_threads() {
        let registry = DynTypeRegistry::new();

        let writer = registry.clone();
        std::thread::spawn(move || writer.register(probe_dyn_type()).expect("register"))
            .join()
            .expect("join");

        assert!(registry.lookup(PROBE_NAME).is_some());
    }

    #[test]
    fn test_env_shares_the_registry() {
        let registry = DynTypeRegistry::new();
        let env = registry.env();

        registry.register(probe_dyn_type()).expect("register");
        let from_env = env.lookup(PROBE_NAME).expect("via env");
        let from_registry = registry.lookup(PROBE_NAME).expect("via registry");
        assert!(Arc::ptr_eq(&from_env, &from_registry));
    }

    #[test]
    fn test_debug_lists_type_names() {
        let registry = DynTypeRegistry::from_dyn_types([probe_dyn_type()]).expect("registry");
        assert_eq!(
            format!("{registry:?}"),
            format!("DynTypeRegistry([{PROBE_NAME:?}])")
        );
    }
}
