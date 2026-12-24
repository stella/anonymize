//! `trigger_data`: ports `buildTriggerPatterns` (`detectors/triggers.ts:426`)
//! and the trigger-support members wired at `build-unified-search.ts:1509`.
//!
//! Emitted whenever `triggerRules.length > 0`, which happens exactly when
//! `config.enableTriggerPhrases` is set (the source builds `triggerRules` only
//! in that branch, `build-unified-search.ts:751`, and the loaded rule set is
//! always non-empty).
//!
//! # Rule ordering (index-exact, positional prepare)
//!
//! `rules` is the concatenation, in order, of:
//! 1. `expandTriggerGroups(triggers.<lang>.json)` for every trigger language in
//!    `manifest.json` declaration order that matches the content-language
//!    selection (mirrors `loadLanguageConfigs("triggers", ...)`);
//! 2. `expandTriggerGroups(triggers.global.json)`;
//! 3. the synthesized year-word date triggers.
//!
//! Within a group the configured triggers come first, then their extension
//! variants, then the derived spellings: the case forms from
//! `trigger-inflections.json` and the whitespace variants of every label.
//!
//! # Support members
//!
//! - `address_stop_keywords`: `getAddressStopKeywordsSync()` after warm-up.
//! - `party_position_terms`: `getLegalRoleHeadsSync()`
//!   ([`super::legal_forms::role_heads`]), then `labelQualifiers` from
//!   `trigger-support.json`.
//! - `post_nominals`: the static `POST_NOMINALS` table.
//! - `sentence_terminal_currency_terms`:
//!   [`super::monetary::sentence_terminal_currency_terms`].
//! - `phone_extension_labels` / `number_markers` / `number_labels`:
//!   `languageKeyedTerms(TRIGGER_SUPPORT.<field>, contentLanguages)`.
//! - `person_field_labels`: the same language-scoped canonical form-field
//!   vocabulary used by signature and resolved-span boundaries.
//!
//! The binding-to-core conversion excludes the legal-form data's explicit
//! detection-only suffix delta before populating core trigger data, so an
//! institutional head cannot reclassify a value such as "John Court".

use std::collections::{BTreeMap, HashSet};
use std::ops::Range;

use serde::Deserialize;
use serde_json::Value;
use stella_anonymize_core::assemble::{
  AssembleError, OrderedMap, data_file, parse_data_file,
  parse_ordered_data_file,
};

use super::js::{canonical_regexp_flags, escape_regexp_source, utf16_len};
use super::language::{language_config_matches, language_keyed_terms};
use super::{AssembleContext, legal_forms, monetary, signature};
use crate::{
  BindingTriggerData, BindingTriggerRule, BindingTriggerStrategy,
  BindingTriggerValidation,
};

/// `POST_NOMINALS` from `config/titles.ts`, in declaration order.
const POST_NOMINALS: &[&str] = &[
  "Ph.D.", "Ph.D", "CSc.", "DrSc.", "ArtD.", "D.Phil.", "DPhil.", "MPhil.",
  "MBA", "MPA", "LL.M.", "LL.B.", "M.Sc.", "B.Sc.", "MSc.", "BSc.", "M.Eng.",
  "B.Eng.", "M.A.", "B.A.", "JCD", "JD", "DiS.", "ACCA", "FCCA", "CIPM",
  "CIPT", "CIPP/E", "CIPP", "KC", "QC",
];

pub(super) fn post_nominals() -> Vec<String> {
  POST_NOMINALS.iter().map(|s| (*s).to_string()).collect()
}

/// A trigger group config row from `triggers.<lang>.json` / global.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TriggerGroupConfig {
  #[serde(default)]
  triggers: Vec<String>,
  label: String,
  strategy: StrategyConfig,
  #[serde(default)]
  validations: Vec<ValidationConfig>,
  #[serde(default)]
  extensions: Vec<String>,
  #[serde(default)]
  include_trigger: Option<bool>,
}

/// Strategy config as spelled in the JSON (camelCase fields, kebab `type`).
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum StrategyConfig {
  ToNextComma {
    #[serde(rename = "stopWords")]
    stop_words: Option<Vec<String>>,
    #[serde(rename = "maxLength")]
    max_length: Option<u32>,
  },
  ToEndOfLine,
  NWords {
    count: u32,
  },
  CompanyIdValue,
  Address {
    #[serde(rename = "maxChars")]
    max_chars: Option<u32>,
  },
  MatchPattern {
    pattern: String,
    flags: Option<String>,
  },
}

/// Validation config as spelled in the JSON.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum ValidationConfig {
  StartsUppercase,
  MinLength {
    min: u32,
  },
  MaxLength {
    max: u32,
  },
  NoDigits,
  HasDigits,
  MatchesPattern {
    pattern: String,
    flags: Option<String>,
  },
  ValidId {
    validator: String,
  },
}

/// Mirrors `toNativeTriggerStrategy`.
fn to_native_strategy(strategy: StrategyConfig) -> BindingTriggerStrategy {
  match strategy {
    StrategyConfig::ToNextComma {
      stop_words,
      max_length,
    } => BindingTriggerStrategy::ToNextComma {
      stop_words: stop_words.unwrap_or_default(),
      max_length,
    },
    StrategyConfig::ToEndOfLine => BindingTriggerStrategy::ToEndOfLine {},
    StrategyConfig::NWords { count } => {
      BindingTriggerStrategy::NWords { count }
    }
    StrategyConfig::CompanyIdValue => BindingTriggerStrategy::CompanyIdValue {},
    StrategyConfig::Address { max_chars } => {
      BindingTriggerStrategy::Address { max_chars }
    }
    StrategyConfig::MatchPattern { pattern, flags } => {
      BindingTriggerStrategy::MatchPattern { pattern, flags }
    }
  }
}

/// Mirrors `compileValidations` + `toNativeTriggerValidation`: `matches-pattern`
/// carries the compiled `RegExp.source` (with `/` escaping) and canonical flags
/// (g/y stripped); every other validation maps straight through.
fn to_native_validation(
  validation: ValidationConfig,
) -> BindingTriggerValidation {
  match validation {
    ValidationConfig::StartsUppercase => {
      BindingTriggerValidation::StartsUppercase {}
    }
    ValidationConfig::MinLength { min } => {
      BindingTriggerValidation::MinLength { min }
    }
    ValidationConfig::MaxLength { max } => {
      BindingTriggerValidation::MaxLength { max }
    }
    ValidationConfig::NoDigits => BindingTriggerValidation::NoDigits {},
    ValidationConfig::HasDigits => BindingTriggerValidation::HasDigits {},
    ValidationConfig::MatchesPattern { pattern, flags } => {
      let canonical = canonical_regexp_flags(flags.as_deref().unwrap_or(""));
      BindingTriggerValidation::MatchesPattern {
        pattern: escape_regexp_source(&pattern),
        flags: (!canonical.is_empty()).then_some(canonical),
      }
    }
    ValidationConfig::ValidId { validator } => {
      BindingTriggerValidation::ValidId { validator }
    }
  }
}

/// Abbreviation joints (`r.|č.`) that expand into both the closed-up and the
/// spaced spelling. Joints past the limit keep their configured spelling, so
/// one label never expands into more than `2^MAX_SPACED_JOINTS` spellings.
const MAX_SPACED_JOINTS: usize = 4;

/// Case forms of the noun phrases that head trigger labels, for one language.
///
/// A label is inflected at its head only: `číslo účtu` becomes `čísla účtu`
/// or `číslem účtu`, while the attribute after the head never changes.
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LabelInflections {
  /// Interchangeable spellings of the number word that ends a label
  /// (`parcela č.`, `parcela číslo`).
  #[serde(default)]
  number_words: Vec<String>,
  /// One paradigm per phrase. The first entry is the citation form that
  /// configured triggers use; the others are its remaining forms.
  #[serde(default)]
  phrases: Vec<Vec<String>>,
}

/// Loads `trigger-inflections.json`, keyed by language code.
fn label_inflections()
-> Result<BTreeMap<String, LabelInflections>, AssembleError> {
  #[derive(Deserialize)]
  struct TriggerInflections {
    languages: BTreeMap<String, LabelInflections>,
  }
  let data: TriggerInflections = parse_data_file("trigger-inflections.json")?;
  Ok(data.languages)
}

impl LabelInflections {
  /// The configured label first, then every form of its head phrase combined
  /// with every spelling of its closing number word.
  fn forms(&self, label: &str) -> Vec<String> {
    let mut heads = vec![label.to_string()];
    if let Some((range, phrase)) = self.head_phrase(label) {
      let before = label.get(..range.start).unwrap_or_default();
      let after = label.get(range.end..).unwrap_or_default();
      heads.extend(
        phrase
          .iter()
          .skip(1)
          .map(|form| format!("{before}{form}{after}")),
      );
    }
    let mut forms = Vec::new();
    for head in heads {
      let closing = self.number_words.iter().find_map(|word| {
        let stem = head.strip_suffix(word.as_str())?;
        stem.ends_with(' ').then(|| (stem.to_string(), word))
      });
      forms.push(head);
      if let Some((stem, word)) = closing {
        forms.extend(
          self
            .number_words
            .iter()
            .filter(|other| *other != word)
            .map(|other| format!("{stem}{other}")),
        );
      }
    }
    forms
  }

  /// The leftmost, then longest, paradigm whose citation form stands in the
  /// label as whole words.
  fn head_phrase(&self, label: &str) -> Option<(Range<usize>, &[String])> {
    self
      .phrases
      .iter()
      .filter_map(|phrase| {
        let citation = phrase.first()?;
        let boundary = |ch: Option<char>| ch.is_none_or(|ch| ch == ' ');
        label
          .match_indices(citation.as_str())
          .map(|(start, found)| start..start.saturating_add(found.len()))
          .find(|range| {
            let before = label.get(..range.start).unwrap_or_default();
            let after = label.get(range.end..).unwrap_or_default();
            boundary(before.chars().next_back())
              && boundary(after.chars().next())
          })
          .map(|range| (range, phrase.as_slice()))
      })
      .min_by_key(|(range, _)| (range.start, std::cmp::Reverse(range.end)))
  }
}

/// A place inside a label where typists vary the whitespace.
#[derive(Clone, Copy, PartialEq, Eq)]
enum LabelJoint {
  /// After an abbreviation's period: `r.č.` and `r. č.` are one label.
  Abbreviation { spaced: bool },
  /// An ordinary word space.
  Word,
}

/// Every whitespace spelling of one label: each abbreviation joint closed up
/// and spaced, and the spaced label soft-wrapped at any single joint or, at
/// an abbreviation joint, spaced twice.
fn spacing_variants(label: &str) -> Vec<String> {
  let mut parts = vec![String::new()];
  let mut joints = Vec::new();
  let mut chars = label.chars().peekable();
  let mut previous = None;
  while let Some(ch) = chars.next() {
    let next = chars.peek().copied();
    if ch == ' '
      && previous.is_some_and(|before: char| !before.is_whitespace())
      && next.is_some_and(|after| !after.is_whitespace())
    {
      joints.push(if previous == Some('.') {
        LabelJoint::Abbreviation { spaced: true }
      } else {
        LabelJoint::Word
      });
      parts.push(String::new());
    } else {
      if previous == Some('.') && ch.is_alphabetic() {
        joints.push(LabelJoint::Abbreviation { spaced: false });
        parts.push(String::new());
      }
      if let Some(part) = parts.last_mut() {
        part.push(ch);
      }
    }
    previous = Some(ch);
  }

  let render = |separator: &dyn Fn(usize, LabelJoint) -> &'static str| {
    let mut rendered = String::with_capacity(label.len());
    for (index, part) in parts.iter().enumerate() {
      if let Some(joint_index) = index.checked_sub(1)
        && let Some(joint) = joints.get(joint_index)
      {
        rendered.push_str(separator(joint_index, *joint));
      }
      rendered.push_str(part);
    }
    rendered
  };

  let abbreviations: Vec<usize> = joints
    .iter()
    .enumerate()
    .filter(|(_, joint)| matches!(joint, LabelJoint::Abbreviation { .. }))
    .map(|(index, _)| index)
    .take(MAX_SPACED_JOINTS)
    .collect();
  let mut variants = Vec::new();
  for choice in 0..1_u32 << abbreviations.len() {
    variants.push(render(&|index, joint| match joint {
      LabelJoint::Word => " ",
      LabelJoint::Abbreviation { spaced } => {
        let spaced = abbreviations
          .iter()
          .position(|abbreviation| *abbreviation == index)
          .map_or(spaced, |bit| choice >> bit & 1 == 1);
        if spaced { " " } else { "" }
      }
    }));
  }
  for (varied, joint) in joints.iter().enumerate() {
    let mut vary = |space: &'static str| {
      variants.push(render(&|index, _| {
        if index == varied { space } else { " " }
      }));
    };
    vary("\n");
    // Justified text doubles the space after an abbreviation's period.
    if matches!(joint, LabelJoint::Abbreviation { .. }) {
      vary("  ");
    }
  }
  variants
}

/// Expands every group into its rules: the configured triggers first
/// (deduped), then the extension variants added per trigger in loop order,
/// then the case forms and whitespace spellings derived from the triggers.
///
/// The derived spellings are literals, so the shared trigger automaton
/// matches them in the same single pass as the configured ones.
fn expand_trigger_groups(
  groups: Vec<TriggerGroupConfig>,
  inflections: Option<&LabelInflections>,
  rules: &mut Vec<BindingTriggerRule>,
) {
  for group in groups {
    let include_trigger = group.include_trigger.unwrap_or(false);
    let strategy = to_native_strategy(group.strategy);
    let validations: Vec<BindingTriggerValidation> = group
      .validations
      .into_iter()
      .map(to_native_validation)
      .collect();

    let mut order: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut add = |value: String| {
      if seen.insert(value.clone()) {
        order.push(value);
      }
    };
    for trigger in &group.triggers {
      add(trigger.clone());
    }
    let has = |ext: &str| group.extensions.iter().any(|entry| entry == ext);
    for trigger in &group.triggers {
      if has("add-colon") && !trigger.ends_with(':') {
        add(format!("{trigger}:"));
      }
      if has("add-trailing-space") && !trigger.ends_with(' ') {
        add(format!("{trigger} "));
      }
      if has("add-colon-space")
        && !trigger.ends_with(": ")
        && !trigger.ends_with(':')
      {
        add(format!("{trigger}: "));
      }
      if has("normalize-spaces") && trigger.contains(' ') {
        add(trigger.replace(' ', "\u{00A0}"));
      }
    }
    for trigger in &group.triggers {
      let forms = inflections.map_or_else(
        || vec![trigger.clone()],
        |inflections| inflections.forms(trigger),
      );
      for form in forms {
        for spelling in spacing_variants(&form) {
          add(spelling);
        }
      }
    }

    for trigger in order {
      rules.push(BindingTriggerRule {
        trigger,
        label: group.label.clone(),
        strategy: strategy.clone(),
        validations: validations.clone(),
        include_trigger,
      });
    }
  }
}

/// Trigger languages in `manifest.json` declaration order.
fn trigger_languages() -> Result<Vec<String>, AssembleError> {
  #[derive(Deserialize)]
  struct Manifest {
    languages: OrderedMap<ManifestLanguage>,
  }
  #[derive(Deserialize)]
  struct ManifestLanguage {
    #[serde(default)]
    triggers: Option<bool>,
  }
  let manifest: Manifest = parse_data_file("manifest.json")?;
  Ok(
    manifest
      .languages
      .iter()
      .filter(|(_, lang)| lang.triggers == Some(true))
      .map(|(code, _)| code.clone())
      .collect(),
  )
}

/// Mirrors the year-word synthesis: for every language entry that matches the
/// selection, add an `n-words` date trigger per word, deduped by lowercase
/// across the whole `year-words.json` file.
fn push_year_word_rules(
  selected: Option<&[String]>,
  rules: &mut Vec<BindingTriggerRule>,
) -> Result<(), AssembleError> {
  let data: OrderedMap<Value> = parse_ordered_data_file("year-words.json")?;
  let validation = ValidationConfig::MatchesPattern {
    pattern: r"^(?:19|20)\d{2}\.?$".to_string(),
    flags: None,
  };
  let native_validation = to_native_validation(validation);
  let mut seen = HashSet::new();
  for (key, words) in &data {
    if key.starts_with('_') {
      continue;
    }
    let Some(words) = words.as_array() else {
      continue;
    };
    if !language_config_matches(key, selected) {
      continue;
    }
    for word in words {
      let Some(word) = word.as_str() else {
        continue;
      };
      if !seen.insert(word.to_lowercase()) {
        continue;
      }
      rules.push(BindingTriggerRule {
        trigger: word.to_string(),
        label: "date".to_string(),
        strategy: BindingTriggerStrategy::NWords { count: 1 },
        validations: vec![native_validation.clone()],
        include_trigger: false,
      });
    }
  }
  Ok(())
}

/// Mirrors `buildTriggerPatterns(...).rules`.
///
/// Exposed so the `regex_patterns` tail (trigger literals) and `trigger_data`
/// share one rule build, mirroring the single `sources.triggers` the
/// TypeScript source threads into both.
pub(super) fn build_trigger_rules(
  selected: Option<&[String]>,
) -> Result<Vec<BindingTriggerRule>, AssembleError> {
  let mut rules = Vec::new();
  let inflections = label_inflections()?;
  for code in trigger_languages()? {
    if !language_config_matches(&code, selected) {
      continue;
    }
    let file = format!("triggers.{code}.json");
    if data_file(&file).is_none() {
      continue;
    }
    let groups: Vec<TriggerGroupConfig> = parse_data_file(&file)?;
    expand_trigger_groups(groups, inflections.get(&code), &mut rules);
  }
  let global: Vec<TriggerGroupConfig> =
    parse_data_file("triggers.global.json")?;
  expand_trigger_groups(global, None, &mut rules);
  push_year_word_rules(selected, &mut rules)?;
  Ok(rules)
}

/// Mirrors `getAddressStopKeywordsSync()` after `loadAddressStopKeywords`:
/// union every non-`_` array from `address-stop-keywords.json` (lowercased,
/// first-occurrence dedup), then stable longest-first sort.
fn address_stop_keywords() -> Result<Vec<String>, AssembleError> {
  let data: OrderedMap<Value> =
    parse_ordered_data_file("address-stop-keywords.json")?;
  let mut seen = HashSet::new();
  let mut out = Vec::new();
  let add =
    |value: &str, dedup: &mut HashSet<String>, acc: &mut Vec<String>| {
      if value.is_empty() {
        return;
      }
      let lower = value.to_lowercase();
      if dedup.insert(lower.clone()) {
        acc.push(lower);
      }
    };
  for (key, values) in &data {
    if key.starts_with('_') {
      continue;
    }
    let Some(values) = values.as_array() else {
      continue;
    };
    for value in values {
      if let Some(value) = value.as_str() {
        add(value, &mut seen, &mut out);
      }
    }
  }
  // `out.sort((a, b) => b.length - a.length)`: stable longest-first by UTF-16
  // length.
  out.sort_by_key(|value| std::cmp::Reverse(utf16_len(value)));
  Ok(out)
}

/// Loads a `TRIGGER_SUPPORT.<field>` map (`trigger-support.json`).
#[derive(Clone, Copy)]
enum TriggerSupportField {
  PhoneExtensionLabels,
  NumberMarkers,
  NumberLabels,
  LabelQualifiers,
}

fn trigger_support_field(
  field: TriggerSupportField,
  selected: Option<&[String]>,
) -> Result<Vec<String>, AssembleError> {
  #[derive(Deserialize)]
  struct TriggerSupport {
    #[serde(rename = "phoneExtensionLabels", default)]
    phone_extension_labels: OrderedMap<Value>,
    #[serde(rename = "numberMarkers", default)]
    number_markers: OrderedMap<Value>,
    #[serde(rename = "numberLabels", default)]
    number_labels: OrderedMap<Value>,
    #[serde(rename = "labelQualifiers", default)]
    label_qualifiers: OrderedMap<Value>,
  }
  let support: TriggerSupport = parse_data_file("trigger-support.json")?;
  let map = match field {
    TriggerSupportField::PhoneExtensionLabels => {
      &support.phone_extension_labels
    }
    TriggerSupportField::NumberMarkers => &support.number_markers,
    TriggerSupportField::NumberLabels => &support.number_labels,
    TriggerSupportField::LabelQualifiers => &support.label_qualifiers,
  };
  Ok(language_keyed_terms(map, selected))
}

/// The contract roles, then the other words that say whose identifier or
/// address a label introduces, first occurrence kept.
fn party_position_terms(
  selected: Option<&[String]>,
) -> Result<Vec<String>, AssembleError> {
  let mut terms = legal_forms::role_heads(selected)?;
  let mut seen: HashSet<String> = terms.iter().cloned().collect();
  for term in
    trigger_support_field(TriggerSupportField::LabelQualifiers, selected)?
  {
    if seen.insert(term.clone()) {
      terms.push(term);
    }
  }
  Ok(terms)
}

/// Builds `trigger_data` from the shared trigger rules.
///
/// Mirrors the `if (triggerRules.length > 0)` guard: an empty rule set (only
/// possible when trigger phrases are disabled) omits the field.
///
/// # Errors
///
/// Returns [`AssembleError`] when any embedded trigger-support data file fails
/// to parse.
pub(super) fn build_trigger_data(
  ctx: &AssembleContext<'_>,
  rules: Vec<BindingTriggerRule>,
) -> Result<Option<BindingTriggerData>, AssembleError> {
  if rules.is_empty() {
    return Ok(None);
  }
  let selected = ctx.content_languages.as_deref();
  Ok(Some(BindingTriggerData {
    rules,
    address_stop_keywords: address_stop_keywords()?,
    party_position_terms: party_position_terms(selected)?,
    post_nominals: post_nominals(),
    sentence_terminal_currency_terms:
      monetary::sentence_terminal_currency_terms(ctx)?,
    phone_extension_labels: trigger_support_field(
      TriggerSupportField::PhoneExtensionLabels,
      selected,
    )?,
    number_markers: trigger_support_field(
      TriggerSupportField::NumberMarkers,
      selected,
    )?,
    number_labels: trigger_support_field(
      TriggerSupportField::NumberLabels,
      selected,
    )?,
    person_field_labels: signature::form_field_labels(selected)?,
  }))
}

#[cfg(test)]
mod tests {
  #![allow(clippy::expect_used)]

  use std::collections::BTreeSet;

  use super::{
    LabelInflections, MAX_SPACED_JOINTS, label_inflections, spacing_variants,
  };

  /// The words of a paradigm count where they stand as words, also when an
  /// earlier word of the label contains them.
  #[test]
  fn the_head_phrase_is_found_behind_a_word_that_contains_it() {
    let inflections = LabelInflections {
      phrases: vec![vec!["číslo".to_owned(), "čísla".to_owned()]],
      number_words: Vec::new(),
    };

    assert_eq!(
      inflections.forms("evidenčníčíslo číslo"),
      ["evidenčníčíslo číslo", "evidenčníčíslo čísla"]
    );
    assert_eq!(inflections.forms("pročíslo"), ["pročíslo"]);
  }

  /// However a label is typed in the data, it covers the same spellings.
  #[test]
  fn spacing_variants_do_not_depend_on_the_configured_spacing() {
    let labels: [&[&str]; 5] = [
      &["r.", "č."],
      &["sp.", "zn."],
      &["parc.", "č."],
      &["Kto.", "Nr."],
      &["č.", "j."],
    ];
    for parts in labels {
      let closed = parts.concat();
      let spaced = parts.join(" ");
      let spellings = |label: &str| {
        spacing_variants(label).into_iter().collect::<BTreeSet<_>>()
      };
      let expected = BTreeSet::from([
        closed.clone(),
        spaced.clone(),
        parts.join("\n"),
        parts.join("  "),
      ]);

      assert_eq!(spellings(&closed), expected);
      assert_eq!(spellings(&spaced), expected);
    }
  }

  #[test]
  fn a_plain_label_only_wraps_at_its_word_spaces() {
    assert_eq!(
      spacing_variants("bank account number"),
      [
        "bank account number",
        "bank\naccount number",
        "bank account\nnumber"
      ]
    );
    assert_eq!(spacing_variants("VAT"), ["VAT"]);
  }

  #[test]
  fn many_abbreviations_expand_into_a_bounded_number_of_labels() {
    let label = "a.b.c.d.e.f.g.h.i.j.";
    let joints = 9;

    assert!(
      spacing_variants(label).len() <= (1 << MAX_SPACED_JOINTS) + 2 * joints
    );
  }

  #[test]
  fn inflection_changes_the_head_and_the_number_word_only() {
    let inflections = LabelInflections {
      number_words: vec!["č.".to_string(), "číslo".to_string()],
      phrases: vec![
        vec!["účet".to_string(), "účtu".to_string()],
        vec!["bankovní účet".to_string(), "bankovního účtu".to_string()],
      ],
    };

    assert_eq!(
      inflections.forms("bankovní účet č."),
      [
        "bankovní účet č.",
        "bankovní účet číslo",
        "bankovního účtu č.",
        "bankovního účtu číslo",
      ]
    );
    // The phrase must stand as whole words, and unknown labels stay as typed.
    assert_eq!(inflections.forms("zúčet"), ["zúčet"]);
  }

  #[test]
  fn every_configured_paradigm_reaches_its_forms() {
    for inflections in label_inflections().expect("embedded data").values() {
      for phrase in &inflections.phrases {
        let head = phrase.first().expect("a paradigm has a citation form");
        let forms = inflections.forms(head);
        for form in phrase {
          assert!(forms.contains(form), "{head} does not reach {form}");
        }
      }
    }
  }
}
