//! Single construction point for backtracking-capable regex patterns.
//!
//! Every pattern that can reach a backtracking engine (today: the trigger
//! `match-pattern` strategy, whose patterns come from configuration) must be
//! built through [`BoundedRegex`] and nowhere else. Construction first tries
//! the linear-time `regex` engine, which cannot backtrack by construction;
//! only patterns the linear engine rejects — lookaround, backreferences —
//! fall back to `fancy_regex`, built with an explicit backtrack limit so a
//! pathological pattern/input pair fails with a typed error instead of
//! burning unbounded CPU.

use std::ops::Range;

use crate::types::{Error, Result, SearchEngine};

/// Maximum backtracking steps for the `fancy_regex` fallback.
///
/// Match-pattern haystacks are bounded to a single line of at most
/// `MATCH_PATTERN_LOOKAHEAD` (512) UTF-16 units before they reach the
/// engine, so even a full quadratic backtracking pass over the window costs
/// about 512 * 512 = 262,144 steps. Half a million covers that whole-window
/// quadratic worst case with headroom — the corpus lookaround patterns
/// (bounded-quantifier IBAN shapes) stay orders of magnitude below it —
/// while sitting at half of `fancy_regex`'s default (1,000,000) so
/// exponential pattern/input pairs are cut off sooner.
const BACKTRACK_LIMIT: usize = 500_000;

/// A compiled pattern that is either linear-time by construction or
/// backtracking with an explicit step budget.
#[derive(Clone, Debug)]
pub(crate) enum BoundedRegex {
  Linear(regex::Regex),
  Backtracking(fancy_regex::Regex),
}

/// Named group that marks the value inside a longer match, for patterns that
/// also have to match the words leading up to it.
const VALUE_GROUP: &str = "value";

impl BoundedRegex {
  /// Compiles `source`, preferring the linear engine.
  ///
  /// # Errors
  ///
  /// Returns [`Error::Search`] when the pattern is invalid in both engines.
  pub(crate) fn new(source: &str) -> Result<Self> {
    if let Ok(regex) = regex::Regex::new(source) {
      return Ok(Self::Linear(regex));
    }
    let regex = fancy_regex::RegexBuilder::new(source)
      .backtrack_limit(BACKTRACK_LIMIT)
      .build()
      .map_err(|error| Error::Search {
        engine: SearchEngine::Regex,
        reason: error.to_string(),
      })?;
    Ok(Self::Backtracking(regex))
  }

  /// Finds the first match in `haystack`.
  ///
  /// # Errors
  ///
  /// Returns [`Error::Search`] when the backtracking engine exceeds its
  /// step budget (the linear arm cannot fail).
  pub(crate) fn find(&self, haystack: &str) -> Result<Option<Range<usize>>> {
    match self {
      Self::Linear(regex) => {
        Ok(regex.find(haystack).map(|found| found.range()))
      }
      Self::Backtracking(regex) => regex
        .find(haystack)
        .map(|found| found.map(|matched| matched.range()))
        .map_err(|error| Error::Search {
          engine: SearchEngine::Regex,
          reason: error.to_string(),
        }),
    }
  }

  /// Whether the pattern marks its value with a `(?<value>…)` group.
  pub(crate) fn has_value_group(&self) -> bool {
    match self {
      Self::Linear(regex) => {
        regex.capture_names().any(|name| name == Some(VALUE_GROUP))
      }
      Self::Backtracking(regex) => {
        regex.capture_names().any(|name| name == Some(VALUE_GROUP))
      }
    }
  }

  /// Finds the `(?<value>…)` group of the first match in `haystack`.
  ///
  /// # Errors
  ///
  /// Returns [`Error::Search`] when the backtracking engine exceeds its
  /// step budget (the linear arm cannot fail).
  pub(crate) fn find_value(
    &self,
    haystack: &str,
  ) -> Result<Option<Range<usize>>> {
    match self {
      Self::Linear(regex) => Ok(
        regex
          .captures(haystack)
          .and_then(|captures| captures.name(VALUE_GROUP))
          .map(|value| value.range()),
      ),
      Self::Backtracking(regex) => regex
        .captures(haystack)
        .map(|captures| {
          captures
            .and_then(|captures| captures.name(VALUE_GROUP))
            .map(|value| value.range())
        })
        .map_err(|error| Error::Search {
          engine: SearchEngine::Regex,
          reason: error.to_string(),
        }),
    }
  }
}

#[cfg(test)]
mod tests {
  #![allow(clippy::expect_used)]

  use super::*;

  #[test]
  fn the_value_group_bounds_the_value_in_both_engines() {
    for (source, linear) in [
      (r"no\. (?<value>\d+)", true),
      (r"no\. (?<value>\d+)(?!\d|/)", false),
    ] {
      let regex = BoundedRegex::new(source).expect("pattern compiles");
      assert_eq!(matches!(regex, BoundedRegex::Linear(_)), linear);
      assert!(regex.has_value_group());
      assert_eq!(
        regex.find_value("see no. 123").expect("budget"),
        Some(8..11)
      );
      assert_eq!(regex.find_value("see 123").expect("budget"), None);
    }
    assert!(
      !BoundedRegex::new(r"(?<year>\d{4})")
        .expect("pattern compiles")
        .has_value_group()
    );
  }

  #[test]
  fn plain_patterns_route_to_the_linear_engine() {
    let regex =
      BoundedRegex::new(r"[a-z]+\d{2}").expect("plain pattern compiles");
    assert!(matches!(regex, BoundedRegex::Linear(_)));
    assert_eq!(
      regex.find("abc12").expect("linear find cannot fail"),
      Some(0..5)
    );
  }

  #[test]
  fn lookaround_patterns_route_to_the_bounded_backtracker() {
    let regex =
      BoundedRegex::new(r"foo(?=bar)").expect("lookaround pattern compiles");
    assert!(matches!(regex, BoundedRegex::Backtracking(_)));
    assert_eq!(regex.find("xfoobar").expect("within budget"), Some(1..4));
    assert_eq!(regex.find("xfoobaz").expect("within budget"), None);
  }

  #[test]
  fn corpus_iban_lookahead_pattern_matches_through_the_wrapper() {
    // The German IBAN trigger pattern is the corpus's lookaround user of
    // the backtracking arm; it must match identically through the wrapper.
    let regex = BoundedRegex::new(
      r"\b[A-Z]{2}\d{2}(?=(?:\s?[\dA-Z]){11,30}\b)(?:\s?[\dA-Z]{1,4}){3,8}\b",
    )
    .expect("corpus pattern compiles");
    assert!(matches!(regex, BoundedRegex::Backtracking(_)));
    let haystack = "IBAN: DE89 3704 0044 0532 0130 00";
    assert_eq!(
      regex.find(haystack).expect("well within the budget"),
      Some(6..haystack.len())
    );
  }

  #[test]
  fn corpus_phone_pattern_routes_linear_and_matches() {
    // The global phone trigger pattern has no fancy syntax; it must ride
    // the linear engine and still match the same span.
    let regex = BoundedRegex::new(
      r"(?:\+\d{1,3}[\s.\-]?)?\(?\d{1,4}\)?(?:[\s.\-]\d{1,4}){2,4}",
    )
    .expect("corpus pattern compiles");
    assert!(matches!(regex, BoundedRegex::Linear(_)));
    assert_eq!(
      regex.find("call +420 604 123 456 now").expect("linear"),
      Some(5..21)
    );
  }

  #[test]
  fn both_engines_return_the_marked_value() {
    for (pattern, linear) in [
      (r"^(?:\p{Ll}+ ){0,3}(?<value>\d+)", true),
      (r"^(?:(?!per)\p{Ll}+ ){0,3}(?<value>\d+)", false),
    ] {
      let regex = BoundedRegex::new(pattern).expect("pattern compiles");
      assert_eq!(matches!(regex, BoundedRegex::Linear(_)), linear);
      assert!(regex.has_value_group());
      assert_eq!(
        regex.find_value("of the order 123 x").expect("in budget"),
        Some(13..16)
      );
      assert_eq!(regex.find_value("of the").expect("in budget"), None);
    }
    let plain = BoundedRegex::new(r"^\d+").expect("pattern compiles");
    assert!(!plain.has_value_group());
  }

  /// Static detection rows see whole documents, so none of them may need more
  /// steps than the budget allows, whatever the text repeats and however it
  /// refuses the match at its end.
  #[test]
  fn every_static_pattern_stays_within_the_step_budget() {
    const TABLE: &str = include_str!(
      "../../anonymize-adapter-contract/src/assemble/native-regex-table.json"
    );
    const WINDOW_CHARS: usize = 512;
    const PARTS: [&str; 24] = [
      "1", "1-", "1/", "1.", "1 ", "1 / ", "12-", "/2020", "-2020", "A1-",
      "a1/", "a-", "a ", "A", "A ", "Ab ", "Ab-", "Ab nad ", "Ab, ", "1. ab ",
      ". ", " ", "\n", "Ab 1\n",
    ];
    const OPENINGS: [&str; 3] = ["", "A", "Ab 1, "];
    const ENDINGS: [&str; 4] = ["", "/", "?", " 1"];
    const TRIGGERS: [&str; 3] = [
      include_str!("../../../packages/data/config/triggers.cs.json"),
      include_str!("../../../packages/data/config/triggers.sk.json"),
      include_str!("../../../packages/data/config/triggers.global.json"),
    ];
    let parse = |source: &str| -> Vec<serde_json::Value> {
      serde_json::from_str(source).expect("rows parse")
    };
    // Trigger patterns read the text right behind the label.
    let rows: Vec<(String, String)> = parse(TABLE)
      .iter()
      .enumerate()
      .filter_map(|(index, row)| {
        let source = row.pointer("/pattern/pattern")?.as_str()?;
        Some((format!("row {index}"), source.to_owned()))
      })
      .chain(TRIGGERS.into_iter().flat_map(parse).filter_map(|rule| {
        let source = rule.pointer("/strategy/pattern")?.as_str()?;
        let id = rule.pointer("/id")?.as_str()?;
        Some((id.to_owned(), format!("^(?:{source})")))
      }))
      .collect();
    let mut checked = 0_usize;
    let mut failed = Vec::new();
    for (name, source) in &rows {
      let regex = BoundedRegex::new(source).expect("row compiles");
      if matches!(regex, BoundedRegex::Linear(_)) {
        continue;
      }
      checked = checked.saturating_add(1);
      for part in PARTS {
        let repeated: String =
          part.chars().cycle().take(WINDOW_CHARS).collect();
        for opening in OPENINGS {
          for ending in ENDINGS {
            if regex.find(&format!("{opening}{repeated}{ending}")).is_err() {
              failed.push(format!("{name}: {opening}{part:?}…{ending}"));
            }
          }
        }
      }
    }

    assert!(checked > 0, "no row was checked");
    assert_eq!(failed, Vec::<String>::new());
  }

  #[test]
  fn catastrophic_backtracking_errors_out_instead_of_hanging() {
    // A backreference forces the whole match onto the backtracking VM (a
    // pure `(a|aa)+` is otherwise lowered to the linear engine), and the
    // overlapping alternatives make the partitioning search exponential against
    // a long non-matching tail. The step budget must turn it into a typed
    // error quickly instead of hanging.
    let regex =
      BoundedRegex::new(r"(a|aa)+\1$").expect("pathological pattern compiles");
    assert!(matches!(regex, BoundedRegex::Backtracking(_)));
    let haystack = format!("{}c", "a".repeat(40));
    let error = regex
      .find(&haystack)
      .expect_err("the backtrack budget must trip");
    assert!(
      matches!(error, Error::Search { .. }),
      "budget exhaustion must surface as the typed search error"
    );
  }
}
