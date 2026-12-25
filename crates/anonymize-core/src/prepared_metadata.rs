use std::ops::Range;

use crate::processors::{CountryMatchData, PatternSlice, RegexMatchMeta};
use crate::resolution::SourceDetail;
use crate::types::{Error, Result};
use crate::validators::{validate_id, validator_proves_value};

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct PreparedRegexMatchData {
  slice: PatternSlice,
  rows: Vec<PreparedRegexMatchRow>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct PreparedRegexMatchRow {
  label: String,
  score: f64,
  source_detail: Option<SourceDetail>,
  validation: RegexValidation,
  proves_value: bool,
  min_byte_length: Option<u32>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum RegexValidation {
  None,
  /// Any value, but not on the strength of the capital that opens a sentence.
  MidSentence,
  /// Letters, a number and a year joined by slashes or hyphens, unless they
  /// designate a standard or a European act.
  ReferenceNumber,
  Validator {
    id: String,
    input: Option<ValidatorInput>,
  },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ValidatorInput {
  DigitsOnly,
  CryptoWalletCandidate,
  /// The match with its whitespace removed, for numbers that documents print
  /// in groups and whose validator accepts only the unspaced form.
  WithoutWhitespace,
  /// Company numbers, whose one check digit is too weak to stand alone: the
  /// number also has to be all that follows the damaged spelling of its label,
  /// or stand next to another.
  FieldValue,
  /// An IBAN and the bank identifier code printed behind it. A word behind the
  /// IBAN that names no bank of the same country is left out.
  IbanAndBankCode,
}

impl ValidatorInput {
  fn parse(value: &str, field: &'static str) -> Result<Self> {
    match value {
      "digits-only" => Ok(Self::DigitsOnly),
      "crypto-wallet-candidate" => Ok(Self::CryptoWalletCandidate),
      "without-whitespace" => Ok(Self::WithoutWhitespace),
      "field-value" => Ok(Self::FieldValue),
      "iban-and-bank-code" => Ok(Self::IbanAndBankCode),
      _ => Err(Error::InvalidStaticData {
        field,
        reason: format!("unsupported validator_input '{value}'"),
      }),
    }
  }

  fn accepts(self, id: &str, value: &str) -> bool {
    match self {
      Self::DigitsOnly => validate_id(id, value, Some("digits-only")),
      Self::CryptoWalletCandidate => {
        validate_id(id, value, Some("crypto-wallet-candidate"))
      }
      Self::WithoutWhitespace => {
        let compact: String =
          value.chars().filter(|ch| !ch.is_whitespace()).collect();
        validate_id(id, &compact, None)
      }
      Self::FieldValue => {
        let mut digits =
          value.chars().filter(|ch| !ch.is_whitespace()).peekable();
        while digits.peek().is_some() {
          let number: String =
            digits.by_ref().take(COMPANY_NUMBER_DIGITS).collect();
          if !validate_id(id, &number, None) {
            return false;
          }
        }
        true
      }
      Self::IbanAndBankCode => {
        split_bank_code(value).is_some_and(|(account, _)| {
          Self::WithoutWhitespace.accepts(id, account)
        })
      }
    }
  }
}

const COMPANY_NUMBER_DIGITS: usize = 8;

/// The IBAN and the word behind it.
fn split_bank_code(value: &str) -> Option<(&str, &str)> {
  let is_gap = |ch: char| ch.is_whitespace() || ",;/".contains(ch);
  let (account, code) = value.rsplit_once(is_gap)?;
  Some((account.trim_end_matches(is_gap), code))
}

/// Standards bodies, regulators, public registers and European legal orders. A
/// number behind one of them is public, with or without a space between ("EN
/// 1992-1-1/2006").
const PUBLIC_DESIGNATIONS: [&str; 30] = [
  "ANSI", "ASTM", "CVE", "CWE", "ČSN", "DIN", "EBA", "EC", "ECB", "EHK", "EHS",
  "EIOPA", "EN", "ES", "ESMA", "ETSI", "EU", "GDPR", "GMT", "IEC", "IEEE",
  "ISO", "NIS", "RAL", "RFC", "STN", "TNI", "UTC", "VDE", "VDI",
];

/// An ordinary word with a number behind it ("Příloha-1/10") refers to nothing
/// outside the text, unless a year makes it a file ("Nabídka-12/2027").
fn is_word_with_number(value: &str) -> bool {
  const MIN_SMALL_LETTERS: usize = 3;
  let mut parts = value.split(['/', '-']);
  let opens_with_word = parts.next().is_some_and(|word| {
    word.chars().all(char::is_alphabetic)
      && word.chars().filter(|ch| ch.is_lowercase()).count()
        >= MIN_SMALL_LETTERS
  });
  opens_with_word
    && !parts.any(|part| {
      matches!(part.as_bytes(), [b'1', b'9', a, b] | [b'2', b'0', a, b]
        if a.is_ascii_digit() && b.is_ascii_digit())
    })
}

/// The value opens with one or more public designations and nothing else that
/// would make a longer word of them.
fn opens_with_public_designation(value: &str) -> bool {
  let mut rest = value;
  while let Some(stripped) = PUBLIC_DESIGNATIONS
    .iter()
    .filter_map(|designation| rest.strip_prefix(designation))
    // "ECB" is no "EC" with a letter behind it.
    .min_by_key(|stripped| stripped.len())
  {
    rest = stripped;
  }
  rest.len() < value.len() && !rest.starts_with(char::is_alphabetic)
}

/// Whether `full_text[start..end]` is the whole token and no part of a longer
/// number, path or address.
fn is_whole_reference(full_text: &str, start: usize, end: usize) -> bool {
  let before = full_text
    .get(..start)
    .and_then(|before| before.chars().next_back());
  let mut after = full_text.get(end..).unwrap_or_default().chars();
  let goes_on = match after.next() {
    Some('-') => after.next().is_some_and(char::is_alphanumeric),
    Some(ch) => ch.is_alphanumeric() || ch == '/',
    None => false,
  };
  !before.is_some_and(|ch| ch.is_alphanumeric() || "/._-".contains(ch))
    && !goes_on
}

/// The label of a company number after poor recognition ("lC0", "1Č", "_ČO").
/// Any other label says that the number is something else.
fn is_damaged_company_label(before_colon: &str) -> bool {
  let label = before_colon
    .rsplit(|ch: char| ch.is_whitespace() || "(,;".contains(ch))
    .next()
    .unwrap_or_default();
  let mut letters = label.chars();
  letters.next().is_some_and(|ch| "IÍiíl1|!_JT".contains(ch))
    && letters.next().is_some_and(|ch| "ČCčcĆć€G".contains(ch))
    && letters.next().is_none_or(|ch| "O0oQDÓó".contains(ch))
    && letters.next().is_none()
}

/// The number in `full_text[start..end]` fills the field of a damaged label,
/// or two numbers stand side by side.
fn is_field_value(full_text: &str, start: usize, end: usize) -> bool {
  const MAX_SPACES: usize = 2;
  let (Some(before), Some(value), Some(after)) = (
    full_text.get(..start),
    full_text.get(start..end),
    full_text.get(end..),
  ) else {
    return false;
  };
  let is_space = |ch: char| ch.is_whitespace() && ch != '\n';
  let is_digit = |ch: &char| ch.is_ascii_digit();
  let spaces = before.chars().rev().take_while(|ch| is_space(*ch)).count();
  let opens = spaces <= MAX_SPACES
    && before
      .trim_end_matches(is_space)
      .strip_suffix(':')
      .is_some_and(|label| {
        is_damaged_company_label(label.trim_end_matches(is_space))
      });
  let is_pair = value.chars().filter(is_digit).count() > COMPANY_NUMBER_DIGITS;

  let mut following = after.chars();
  let closes = match following.next() {
    Some('/') => false,
    Some(ch) if matches!(ch, '.' | ',' | '-') || is_space(ch) => {
      !following.next().is_some_and(|next| next.is_ascii_digit())
    }
    _ => true,
  };
  (opens || is_pair) && closes
}

/// The word at `start` follows the end of a sentence, or opens the prose of a
/// paragraph, a list item or an explanation behind a colon. A line of its own
/// is a field or a heading.
fn opens_sentence(full_text: &str, start: usize, end: usize) -> bool {
  let (Some(before), Some(after)) =
    (full_text.get(..start), full_text.get(end..))
  else {
    return false;
  };
  if opens_paragraph(before)
    && after
      .strip_prefix(' ')
      .is_some_and(|rest| rest.starts_with(char::is_lowercase))
  {
    return true;
  }
  let sentence = before.trim_end();
  sentence.len() < before.len()
    && sentence
      .trim_end_matches(|ch: char| {
        matches!(ch, '"' | '“' | '”' | '’' | '»' | ')' | ']')
      })
      .ends_with(['.', '!', '?', '…'])
}

/// Nothing but the mark of a list item, or a colon, stands before the word on
/// its line.
fn opens_paragraph(before: &str) -> bool {
  const MAX_MARK_CHARS: usize = 4;
  let is_space = |ch: char| ch.is_whitespace() && ch != '\n';
  let line = before.trim_end_matches(is_space);
  if line.ends_with(['\n', ':']) {
    return true;
  }
  if !line.ends_with([')', '-', '–', '•', '*']) {
    return false;
  }
  let mark: usize = line
    .chars()
    .rev()
    .take(MAX_MARK_CHARS)
    .take_while(|ch| !ch.is_whitespace())
    .map(char::len_utf8)
    .sum();
  line
    .get(..line.len().saturating_sub(mark))
    .is_some_and(|rest| {
      let rest = rest.trim_end_matches(is_space);
      rest.is_empty() || rest.ends_with('\n')
    })
}

/// What the text around a match says about it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum MatchPlace {
  Fits,
  Refused,
  /// The capital letter only opens a sentence, so the text has to name the
  /// same thing in full elsewhere.
  OpensSentence,
}

impl RegexValidation {
  fn prepare(
    requires_validation: bool,
    validator_id: Option<String>,
    validator_input: Option<&str>,
    pattern: u32,
    field: &'static str,
  ) -> Result<Self> {
    let Some(id) = validator_id else {
      if !requires_validation && validator_input == Some("mid-sentence") {
        return Ok(Self::MidSentence);
      }
      if !requires_validation && validator_input == Some("reference-number") {
        return Ok(Self::ReferenceNumber);
      }
      if requires_validation || validator_input.is_some() {
        return Err(Error::UnsupportedRegexValidation { pattern });
      }
      return Ok(Self::None);
    };
    if !is_supported_validator(&id) {
      return Err(Error::InvalidStaticData {
        field,
        reason: format!("unsupported validator_id '{id}'"),
      });
    }
    let input = validator_input
      .map(|input| ValidatorInput::parse(input, field))
      .transpose()?;
    Ok(Self::Validator { id, input })
  }

  fn place(&self, full_text: &str, start: usize, end: usize) -> MatchPlace {
    let refused = match self {
      Self::MidSentence if opens_sentence(full_text, start, end) => {
        return MatchPlace::OpensSentence;
      }
      Self::Validator {
        input: Some(ValidatorInput::FieldValue),
        ..
      } => !is_field_value(full_text, start, end),
      Self::ReferenceNumber => !is_whole_reference(full_text, start, end),
      Self::None | Self::MidSentence | Self::Validator { .. } => false,
    };
    if refused {
      MatchPlace::Refused
    } else {
      MatchPlace::Fits
    }
  }

  fn accepts(&self, value: &str) -> bool {
    match self {
      Self::None | Self::MidSentence => true,
      Self::ReferenceNumber => {
        !opens_with_public_designation(value) && !is_word_with_number(value)
      }
      Self::Validator { id, input } => input.map_or_else(
        || validate_id(id, value, None),
        |input| input.accepts(id, value),
      ),
    }
  }

  /// Bytes of an accepted `value` that belong to the entity.
  fn accepted_len(&self, value: &str) -> usize {
    const COUNTRY_IN_BANK_CODE: Range<usize> = 4..6;
    match self {
      Self::Validator {
        input: Some(ValidatorInput::IbanAndBankCode),
        ..
      } => split_bank_code(value)
        .filter(|(account, code)| {
          account.get(..2) != code.get(COUNTRY_IN_BANK_CODE)
        })
        .map_or(value.len(), |(account, _)| account.len()),
      Self::None
      | Self::MidSentence
      | Self::ReferenceNumber
      | Self::Validator { .. } => value.len(),
    }
  }

  fn proves_value(&self) -> bool {
    match self {
      Self::None | Self::MidSentence | Self::ReferenceNumber => false,
      Self::Validator { id, .. } => validator_proves_value(id),
    }
  }
}

impl PreparedRegexMatchData {
  pub(crate) fn new(
    data: Vec<RegexMatchMeta>,
    slice: PatternSlice,
    field: &'static str,
  ) -> Result<Self> {
    validate_length(field, slice, data.len())?;
    let rows = data
      .into_iter()
      .enumerate()
      .map(|(index, row)| {
        let pattern = pattern_at(slice, index, field)?;
        let validation = RegexValidation::prepare(
          row.requires_validation,
          row.validator_id,
          row.validator_input.as_deref(),
          pattern,
          field,
        )?;
        Ok(PreparedRegexMatchRow {
          label: row.label,
          score: row.score,
          source_detail: row.source_detail,
          proves_value: validation.proves_value(),
          validation,
          min_byte_length: row.min_byte_length,
        })
      })
      .collect::<Result<Vec<_>>>()?;
    Ok(Self { slice, rows })
  }

  pub(crate) const fn is_empty(&self) -> bool {
    self.rows.is_empty()
  }

  /// Whether a value the row accepted identifies itself, whatever precedes it.
  /// Of two rows that match one span only the first is reported, so a row that
  /// checks nothing also asks the rows of its label that do.
  pub(crate) fn proves_value(
    &self,
    row: &PreparedRegexMatchRow,
    value: &str,
  ) -> bool {
    row.proves_value
      || (row.validation == RegexValidation::None
        && self.rows.iter().any(|other| {
          other.proves_value && other.label == row.label && other.accepts(value)
        }))
  }

  /// The row that reads `text` as the value of a field. Of two rows that match
  /// one span only the first is reported, and a number of one country often
  /// has the shape of another one's, so a refused match is offered to it.
  pub(crate) fn field_value_row(
    &self,
    text: &str,
  ) -> Option<&PreparedRegexMatchRow> {
    let is_number = text
      .chars()
      .all(|ch| ch.is_ascii_digit() || ch.is_whitespace());
    let digits = text.chars().filter(char::is_ascii_digit).count();
    if !is_number || digits != COMPANY_NUMBER_DIGITS {
      return None;
    }
    self.rows.iter().find(|row| {
      matches!(
        row.validation,
        RegexValidation::Validator {
          input: Some(ValidatorInput::FieldValue),
          ..
        }
      ) && row.accepts(text)
    })
  }

  pub(crate) fn get(&self, pattern: u32) -> Option<&PreparedRegexMatchRow> {
    self
      .slice
      .local_index(pattern)
      .and_then(|index| self.rows.get(index))
  }
}

impl PreparedRegexMatchRow {
  pub(crate) fn label(&self) -> &str {
    &self.label
  }

  pub(crate) const fn score(&self) -> f64 {
    self.score
  }

  pub(crate) const fn source_detail(&self) -> Option<SourceDetail> {
    self.source_detail
  }

  pub(crate) fn accepts(&self, value: &str) -> bool {
    self.validation.accepts(value)
  }

  pub(crate) fn accepted_len(&self, value: &str) -> usize {
    self.validation.accepted_len(value)
  }

  pub(crate) fn place(
    &self,
    full_text: &str,
    start: usize,
    end: usize,
  ) -> MatchPlace {
    self.validation.place(full_text, start, end)
  }

  pub(crate) fn accepts_byte_length(&self, length: u32) -> bool {
    self.min_byte_length.is_none_or(|minimum| length >= minimum)
  }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct PreparedCountryMatchData {
  slice: PatternSlice,
  rows: Vec<PreparedCountryMatchRow>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct PreparedCountryMatchRow {
  label: String,
}

impl PreparedCountryMatchData {
  pub(crate) fn new(
    data: CountryMatchData,
    slice: PatternSlice,
  ) -> Result<Self> {
    validate_length("country_data.labels", slice, data.labels.len())?;
    validate_length("country_data.isoCodes", slice, data.iso_codes.len())?;
    validate_length("country_data.variants", slice, data.variants.len())?;
    let rows = data
      .labels
      .into_iter()
      .zip(data.iso_codes)
      .zip(data.variants)
      .map(|((label, _iso_code), _variant)| PreparedCountryMatchRow { label })
      .collect();
    Ok(Self { slice, rows })
  }

  pub(crate) fn label(&self, pattern: u32) -> Option<&str> {
    self
      .slice
      .local_index(pattern)
      .and_then(|index| self.rows.get(index))
      .map(|row| row.label.as_str())
  }
}

fn pattern_at(
  slice: PatternSlice,
  index: usize,
  field: &'static str,
) -> Result<u32> {
  let index = u32::try_from(index).map_err(|_| Error::InvalidStaticData {
    field,
    reason: "metadata index exceeds u32 range".to_owned(),
  })?;
  slice
    .start
    .checked_add(index)
    .ok_or_else(|| Error::InvalidStaticData {
      field,
      reason: "pattern index exceeds u32 range".to_owned(),
    })
}

fn validate_length(
  field: &'static str,
  slice: PatternSlice,
  actual: usize,
) -> Result<()> {
  let expected = usize::try_from(slice.len()).map_err(|_| {
    Error::StaticDataLengthMismatch {
      field,
      expected: usize::MAX,
      actual,
    }
  })?;
  if actual == expected {
    return Ok(());
  }
  Err(Error::StaticDataLengthMismatch {
    field,
    expected,
    actual,
  })
}

fn is_supported_validator(id: &str) -> bool {
  crate::validators::supports_id(id)
}

#[cfg(test)]
mod tests {
  use proptest::prelude::*;

  use super::*;
  use crate::processors::{
    CountryVariant, process_prepared_country_matches,
    process_prepared_regex_matches,
  };
  use crate::types::SearchMatch;

  #[test]
  fn a_capital_behind_a_full_stop_opens_a_sentence() {
    for text in ["x. Y", "x? Y", "x“. Y", "x.“ Y", "(x.) Y", "1.\nY"] {
      assert!(
        opens_sentence(text, text.len().saturating_sub(1), text.len()),
        "{text}"
      );
    }
    for text in ["Y", "x Y", "x: Y", "x\nY", "x, Y", "x.Y", "„Y"] {
      assert!(
        !opens_sentence(text, text.len().saturating_sub(1), text.len()),
        "{text}"
      );
    }
    let opens = |before: &str, after: &str| {
      let text = format!("{before}Y{after}");
      opens_sentence(&text, before.len(), before.len().saturating_add(1))
    };
    for before in ["x\n", "§ 1\n  ", "a) ", "x\n- ", "•  ", "x\n   a) ", "x: "]
    {
      assert!(opens(before, " is"), "{before:?}");
      for after in ["", "\nx", ", x", " X", "“ x", ") x"] {
        assert!(!opens(before, after), "{before:?}{after:?}");
      }
    }
    for before in ["", "x ", "podle (x) ", "podle a) ", "x, "] {
      assert!(!opens(before, " is"), "{before:?}");
    }
  }

  #[test]
  fn a_word_with_a_number_refers_to_a_file_only_with_a_year() {
    for value in ["Příloha-1/10", "Verze-24/04"] {
      assert!(is_word_with_number(value), "{value}");
    }
    for value in ["Nabídka-12/2027", "AB-1/10", "Ab1-1/10"] {
      assert!(!is_word_with_number(value), "{value}");
    }
  }

  #[test]
  fn a_public_designation_opens_no_reference_number() {
    for designation in PUBLIC_DESIGNATIONS {
      for number in ["1234-1-2/2027", "-1234-1-2/2027", "-EN-1234/2027"] {
        let value = format!("{designation}{number}");
        assert!(opens_with_public_designation(&value), "{value}");
      }
    }
    assert!(opens_with_public_designation("ČSNEN1234-1-2/2027"));
    assert!(!opens_with_public_designation("ENAB-123/2027"));
  }

  #[test]
  fn a_reference_number_is_the_whole_token() {
    const VALUE: &str = "AB-123/2027";
    let is_whole = |text: &str| {
      text.find(VALUE).is_some_and(|start| {
        is_whole_reference(text, start, start.saturating_add(VALUE.len()))
      })
    };
    for text in [
      "AB-123/2027",
      "x AB-123/2027.",
      "(AB-123/2027)",
      "„AB-123/2027“",
      "AB-123/2027\nX",
      "AB-123/2027 - X",
    ] {
      assert!(is_whole(text), "{text}");
    }
    for text in [
      "xAB-123/2027",
      "x/AB-123/2027",
      "x.AB-123/2027",
      "AB-123/2027/",
      "AB-123/2027-X",
      "AB-123/2027ö",
    ] {
      assert!(!is_whole(text), "{text}");
    }
  }

  #[test]
  fn a_bank_code_belongs_to_a_valid_iban_of_its_country() {
    const IBAN: &str = "CZ65 0800 0000 1920 0014 5399";
    let validation = RegexValidation::Validator {
      id: "iban".to_owned(),
      input: Some(ValidatorInput::IbanAndBankCode),
    };
    for gap in [" ", ", ", "/", " ; "] {
      let with_code = format!("{IBAN}{gap}LIPACZPX");
      assert!(validation.accepts(&with_code), "{gap:?}");
      assert_eq!(validation.accepted_len(&with_code), with_code.len());
      for word in ["DATABASE", "DOKLADEM"] {
        let with_word = format!("{IBAN}{gap}{word}");
        assert!(validation.accepts(&with_word), "{gap:?}");
        assert_eq!(validation.accepted_len(&with_word), IBAN.len());
      }
    }
    assert!(!validation.accepts("CZ66 0800 0000 1920 0014 5399 LIPACZPX"));
  }

  #[test]
  fn a_field_value_stands_alone_behind_its_damaged_label_or_next_to_another() {
    const VALUE: &str = "123 45 679";
    const PAIR: &str = "12345679 123 45 679";
    let is_value = |text: &str| {
      let value = if text.contains(PAIR) { PAIR } else { VALUE };
      text.rfind(value).is_some_and(|start| {
        is_field_value(text, start, start.saturating_add(value.len()))
      })
    };
    let accepts =
      |value: &str| ValidatorInput::FieldValue.accepts("cz.ico", value);
    assert!(accepts(VALUE) && accepts(PAIR));
    assert!(!accepts("12345678 123 45 679") && !accepts("12345679 123 45 678"));

    for text in [
      "1Č:123 45 679",
      "1Č: 123 45 679, y",
      "1Č:  123 45 679.",
      "1Č: 123 45 679\n12",
      "1Č: 123 45 679 y",
      PAIR,
      "(12345679 123 45 679)",
    ] {
      assert!(is_value(text), "{text}");
    }
    for text in [
      "123 45 679",
      "x: 123 45 679",
      "Kód: 123 45 679",
      "Počet: 123 45 679",
      "CO: 123 45 679",
      "x 123 45 679",
      "1Č:   123 45 679",
      "1Č:\n123 45 679",
      "1Č: 123 45 679/2",
      "1Č: 123 45 679 12",
      "1Č: 123 45 679-12",
      "1Č: 123 45 679,50",
      "12345679 123 45 679 12",
      "1234567 123 45 679",
      "12345679  123 45 679",
    ] {
      assert!(!is_value(text), "{text}");
    }
  }

  proptest! {
    #[test]
    fn regex_preparation_accepts_only_complete_validator_states(
      requires_validation in any::<bool>(),
      has_validator in any::<bool>(),
      has_input in any::<bool>(),
    ) {
      let data = RegexMatchMeta {
        label: "identifier".to_owned(),
        score: 0.9,
        source_detail: None,
        requires_validation,
        validator_id: has_validator.then(|| "phone.nanp".to_owned()),
        validator_input: has_input.then(|| "digits-only".to_owned()),
        min_byte_length: None,
      };
      let result = PreparedRegexMatchData::new(
        vec![data],
        PatternSlice { start: 9, end: 10 },
        "regex_meta",
      );
      prop_assert_eq!(
        result.is_ok(),
        has_validator || (!requires_validation && !has_input),
      );
    }

    #[test]
    fn country_preparation_accepts_only_aligned_rows(
      labels in prop::collection::vec("[a-z]{1,8}", 0..12),
      iso_codes in prop::collection::vec("[A-Z]{2}", 0..12),
      variants in prop::collection::vec(
        prop_oneof![
          Just(CountryVariant::Name),
          Just(CountryVariant::Alias),
          Just(CountryVariant::Alpha3),
          Just(CountryVariant::Alpha2),
        ],
        0..12,
      ),
    ) {
      let expected = labels.len();
      let data = CountryMatchData { labels, iso_codes: iso_codes.clone(), variants: variants.clone() };
      let slice = PatternSlice {
        start: 2,
        end: 2_u32.saturating_add(u32::try_from(expected).unwrap_or(u32::MAX)),
      };
      let result = PreparedCountryMatchData::new(data, slice);
      prop_assert_eq!(result.is_ok(), iso_codes.len() == expected && variants.len() == expected);
    }

    #[test]
    fn regex_prepared_processing_matches_row_reference(
      slice_start in 1_u32..100,
      rows in prop::collection::vec(("[a-z]{1,8}", 0_u8..5, any::<bool>()), 0..12),
    ) {
      let slice = PatternSlice {
        start: slice_start,
        end: slice_start.saturating_add(u32::try_from(rows.len()).unwrap_or(u32::MAX)),
      };
      let mut full_text = String::new();
      let mut matches = Vec::with_capacity(rows.len());
      let mut metadata = Vec::with_capacity(rows.len());
      let mut expected = Vec::new();

      for (index, (label, case, custom_source)) in rows.into_iter().enumerate() {
        if !full_text.is_empty() {
          full_text.push('|');
        }
        let value = match case {
          2 => "(212) 555-0142",
          3 => "012-555-0142",
          4 => "401 023 2137",
          _ => "plain",
        };
        let start = u32::try_from(full_text.len()).unwrap_or(u32::MAX);
        full_text.push_str(value);
        let end = u32::try_from(full_text.len()).unwrap_or(u32::MAX);
        let pattern = slice_start
          .saturating_add(u32::try_from(index).unwrap_or(u32::MAX));
        matches.push(SearchMatch::Regex { pattern, start, end });

        let score = f64::from(u32::try_from(index).unwrap_or(u32::MAX)) / 100.0;
        let source_detail = custom_source.then_some(SourceDetail::CustomRegex);
        let (requires_validation, validator_id, validator_input, min_byte_length, accepted) =
          match case {
            1 => (false, None, None, Some(end.saturating_sub(start).saturating_add(1)), false),
            2 => (true, Some("phone.nanp".to_owned()), None, None, true),
            3 => (true, Some("phone.nanp".to_owned()), None, None, false),
            4 => (
              true,
              Some("gb.nhs".to_owned()),
              Some("digits-only".to_owned()),
              None,
              true,
            ),
            _ => (false, None, None, None, true),
          };
        metadata.push(RegexMatchMeta {
          label: label.clone(),
          score,
          source_detail,
          requires_validation,
          validator_id,
          validator_input,
          min_byte_length,
        });
        if accepted {
          expected.push((label, value.to_owned(), score, source_detail));
        }
      }

      let prepared = PreparedRegexMatchData::new(metadata, slice, "regex_meta");
      prop_assert!(prepared.is_ok());
      let actual = prepared
        .as_ref()
        .map_err(|error| TestCaseError::fail(error.to_string()))
        .and_then(|prepared| {
          process_prepared_regex_matches(&matches, &full_text, prepared, crate::processors::RegexMatchText::Original)
            .map_err(|error| TestCaseError::fail(error.to_string()))
        })?;
      let actual = actual
        .into_iter()
        .map(|entity| (entity.label, entity.text, entity.score, entity.source_detail))
        .collect::<Vec<_>>();
      prop_assert_eq!(actual, expected);
    }

    #[test]
    fn country_prepared_processing_preserves_label_rows(
      slice_start in 1_u32..100,
      labels in prop::collection::vec("[a-z]{1,8}", 0..12),
    ) {
      let slice = PatternSlice {
        start: slice_start,
        end: slice_start.saturating_add(u32::try_from(labels.len()).unwrap_or(u32::MAX)),
      };
      let matches = labels
        .iter()
        .enumerate()
        .map(|(index, _)| SearchMatch::Literal {
          pattern: slice_start
            .saturating_add(u32::try_from(index).unwrap_or(u32::MAX)),
          start: 0,
          end: 5,
        })
        .collect::<Vec<_>>();
      let data = CountryMatchData {
        iso_codes: labels.iter().map(|_| "ZZ".to_owned()).collect(),
        variants: labels.iter().map(|_| CountryVariant::Name).collect(),
        labels: labels.clone(),
      };
      let prepared = PreparedCountryMatchData::new(data, slice);
      prop_assert!(prepared.is_ok());
      let actual = prepared
        .as_ref()
        .map_err(|error| TestCaseError::fail(error.to_string()))
        .and_then(|prepared| {
          process_prepared_country_matches(&matches, "Alpha", prepared)
            .map_err(|error| TestCaseError::fail(error.to_string()))
        })?
        .into_iter()
        .map(|entity| entity.label)
        .collect::<Vec<_>>();
      prop_assert_eq!(actual, labels);
    }
  }

  #[test]
  fn regex_validation_state_is_resolved_during_preparation() {
    let invalid = RegexMatchMeta {
      label: "identifier".to_owned(),
      score: 0.9,
      source_detail: None,
      requires_validation: true,
      validator_id: None,
      validator_input: None,
      min_byte_length: None,
    };
    assert!(matches!(
      PreparedRegexMatchData::new(
        vec![invalid],
        PatternSlice { start: 7, end: 8 },
        "regex_meta",
      ),
      Err(Error::UnsupportedRegexValidation { pattern: 7 })
    ));
  }
}
