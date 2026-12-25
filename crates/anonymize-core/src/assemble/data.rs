//! Embedded canonical data config tree.
//!
//! The `DATA_FILES` table is generated at build time by `build.rs` from
//! `packages/data/config/*.json`. Parsing is on demand (no module-level side
//! effects): callers request a file by name and deserialize it into a typed
//! shape only when a slice needs it.

use std::fmt;
use std::marker::PhantomData;

use serde::de::{DeserializeOwned, MapAccess, Visitor};
use serde::{Deserialize, Deserializer};

use super::error::AssembleError;

include!(concat!(env!("OUT_DIR"), "/assemble_data_generated.rs"));

/// All embedded data file names, sorted, as generated from the config tree.
#[must_use]
pub fn data_file_names() -> Vec<&'static str> {
  DATA_FILES.iter().map(|(name, _)| *name).collect()
}

/// Number of embedded data files.
#[must_use]
pub fn data_file_count() -> usize {
  DATA_FILES.len()
}

/// Returns the raw contents of an embedded data file by name, if present.
#[must_use]
pub fn data_file(name: &str) -> Option<&'static str> {
  // DATA_FILES is emitted sorted by name (build.rs), so binary search holds.
  DATA_FILES
    .binary_search_by_key(&name, |(file_name, _)| file_name)
    .ok()
    .and_then(|index| DATA_FILES.get(index).map(|(_, contents)| *contents))
}

/// Parses an embedded data file into a typed shape on demand.
///
/// # Errors
///
/// Returns [`AssembleError::MissingDataFile`] when the name is not embedded and
/// [`AssembleError::DataParse`] when the contents do not match `T`.
pub fn parse_data_file<T: DeserializeOwned>(
  name: &str,
) -> Result<T, AssembleError> {
  let contents =
    data_file(name).ok_or_else(|| AssembleError::MissingDataFile {
      name: name.to_string(),
    })?;
  serde_json::from_str(contents).map_err(|error| AssembleError::DataParse {
    name: name.to_string(),
    message: error.to_string(),
  })
}

/// A JSON object deserialized while preserving its document key order.
///
/// `serde_json`'s `Value`/`Map` sort keys into a `BTreeMap` unless the
/// `preserve_order` feature is on, which would rewrite the semantics globally.
/// The assembler ports TypeScript logic that iterates `Object.entries(...)` in
/// insertion order (dictionary flatten/dedup, month tables), so key order is
/// load-bearing. Streaming deserialization through `MapAccess` yields entries
/// in document order regardless of that feature, so this newtype captures the
/// JS `Object.entries` order without touching the rest of the crate.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct OrderedMap<T>(pub Vec<(String, T)>);

impl<T> OrderedMap<T> {
  /// Linear-scan lookup by key. The dictionary maps this backs are small
  /// (dozens of language/file keys), so O(n) is fine and keeps insertion
  /// order the single source of truth.
  #[must_use]
  pub fn get(&self, key: &str) -> Option<&T> {
    self
      .0
      .iter()
      .find(|(entry_key, _)| entry_key == key)
      .map(|(_, value)| value)
  }

  /// Iterates values in insertion order.
  pub fn values(&self) -> impl Iterator<Item = &T> {
    self.0.iter().map(|(_, value)| value)
  }

  /// Iterates the `(key, value)` pairs in document order.
  pub fn iter(&self) -> std::slice::Iter<'_, (String, T)> {
    self.0.iter()
  }
}

impl<'a, T> IntoIterator for &'a OrderedMap<T> {
  type Item = &'a (String, T);
  type IntoIter = std::slice::Iter<'a, (String, T)>;

  fn into_iter(self) -> Self::IntoIter {
    self.0.iter()
  }
}

impl<T: serde::Serialize> serde::Serialize for OrderedMap<T> {
  fn serialize<S: serde::Serializer>(
    &self,
    serializer: S,
  ) -> Result<S::Ok, S::Error> {
    serializer.collect_map(self.0.iter().map(|(key, value)| (key, value)))
  }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for OrderedMap<T> {
  fn deserialize<D: Deserializer<'de>>(
    deserializer: D,
  ) -> Result<Self, D::Error> {
    struct OrderedVisitor<T>(PhantomData<T>);

    impl<'de, T: Deserialize<'de>> Visitor<'de> for OrderedVisitor<T> {
      type Value = Vec<(String, T)>;

      fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a JSON object")
      }

      fn visit_map<A: MapAccess<'de>>(
        self,
        mut map: A,
      ) -> Result<Self::Value, A::Error> {
        let mut entries = Vec::new();
        while let Some((key, value)) = map.next_entry::<String, T>()? {
          entries.push((key, value));
        }
        Ok(entries)
      }
    }

    deserializer
      .deserialize_map(OrderedVisitor(PhantomData))
      .map(OrderedMap)
  }
}

/// Parses an embedded data file into an order-preserving object on demand.
///
/// # Errors
///
/// Returns [`AssembleError::MissingDataFile`] when the name is not embedded and
/// [`AssembleError::DataParse`] when the contents do not match `OrderedMap<T>`.
pub fn parse_ordered_data_file<T: DeserializeOwned>(
  name: &str,
) -> Result<OrderedMap<T>, AssembleError> {
  parse_data_file(name)
}

#[cfg(test)]
mod tests {
  #![allow(clippy::unwrap_used)]

  use super::*;

  #[test]
  fn embeds_the_full_config_tree() {
    // Guards against a build.rs regression that silently drops files.
    assert!(
      data_file_count() >= 80,
      "expected the full config tree, found {} files",
      data_file_count()
    );
  }

  #[test]
  fn every_embedded_file_is_valid_json() {
    // Load-time validation: every embedded artifact must parse as JSON.
    for name in data_file_names() {
      let value = parse_data_file::<serde_json::Value>(name);
      assert!(value.is_ok(), "embedded data file {name} is not valid JSON");
    }
  }

  /// The build drops whitespace between tokens and nothing else: the parsed
  /// documents are equal, and so is the order of everything visible.
  #[test]
  fn embedded_files_differ_from_their_source_in_formatting_only() {
    let config =
      concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/data/config");
    let visible = |json: &str| {
      json
        .chars()
        .filter(|ch| !ch.is_whitespace())
        .collect::<String>()
    };
    for name in data_file_names() {
      let source = std::fs::read_to_string(format!("{config}/{name}")).unwrap();
      let embedded = data_file(name).unwrap();

      assert_eq!(
        serde_json::from_str::<serde_json::Value>(embedded).unwrap(),
        serde_json::from_str::<serde_json::Value>(&source).unwrap(),
        "{name}"
      );
      assert_eq!(visible(embedded), visible(&source), "{name}");
      assert!(!embedded.contains('\n'), "{name}");
    }
  }

  /// A label the trigger data gives a value is either an identifier or one of
  /// the kinds below; a new one has to be sorted before it ships.
  #[test]
  fn every_trigger_label_is_an_identifier_or_a_known_other_kind() {
    use crate::labels::{
      ADDRESS_LABEL, DATE_LABEL, DATE_OF_BIRTH_LABEL, EMAIL_ADDRESS_LABEL,
      MONETARY_AMOUNT_LABEL, ORGANIZATION_LABEL, PERSON_LABEL,
      PHONE_NUMBER_LABEL, is_identifier_label,
    };
    let mut seen = 0_usize;
    for name in data_file_names() {
      let Some(groups) = name
        .starts_with("triggers.")
        .then(|| parse_data_file::<serde_json::Value>(name).unwrap())
      else {
        continue;
      };
      for group in groups.as_array().into_iter().flatten() {
        let label = group.get("label").and_then(|label| label.as_str());
        let label = label.unwrap();
        seen = seen.saturating_add(1);
        assert!(
          is_identifier_label(label)
            || matches!(
              label,
              ADDRESS_LABEL
                | DATE_LABEL
                | DATE_OF_BIRTH_LABEL
                | EMAIL_ADDRESS_LABEL
                | MONETARY_AMOUNT_LABEL
                | ORGANIZATION_LABEL
                | PERSON_LABEL
                | PHONE_NUMBER_LABEL
                | "land parcel"
            ),
          "{name}: {label}"
        );
      }
    }
    assert!(seen > 0, "no trigger data was checked");
  }

  #[test]
  fn known_file_is_reachable() {
    assert!(
      data_file("countries.json").is_some(),
      "countries.json should be embedded"
    );
    assert!(data_file("does-not-exist.json").is_none());
  }
}
