use crate::types::Result;

use super::common::{byte_len, is_caller_owned};
use super::document::ResolutionDocument;
use super::{DetectionSource, PipelineEntity, SourceDetail};

const LEGAL_PERIOD_SUFFIXES: &str =
  include_str!("../../data/legal-period-suffixes.txt");
const ADDRESS_FINAL_ABBREVS: &str =
  include_str!("../../data/address-final-abbrevs.txt");

#[must_use]
pub fn sanitize_entities(entities: &[PipelineEntity]) -> Vec<PipelineEntity> {
  let mut sanitized = Vec::with_capacity(entities.len());
  for entity in entities {
    if preserves_literal_boundaries(entity) {
      sanitized.push(entity.clone());
      continue;
    }
    if let Some(cleaned) = clean_entity_text(entity.clone(), &entity.text) {
      sanitized.push(cleaned);
    }
  }
  sanitized
}

pub(super) fn retain_sanitizable_entities(
  entities: Vec<PipelineEntity>,
) -> Vec<PipelineEntity> {
  entities
    .into_iter()
    .filter(|entity| {
      preserves_literal_boundaries(entity)
        || sanitized_text_range(entity, &entity.text).is_some()
    })
    .collect()
}

pub(crate) fn sanitize_entities_with_document(
  entities: Vec<PipelineEntity>,
  document: &ResolutionDocument<'_>,
) -> Result<Vec<PipelineEntity>> {
  let mut sanitized = Vec::with_capacity(entities.len());

  for entity in entities {
    if preserves_literal_boundaries(&entity) {
      sanitized.push(entity);
      continue;
    }

    let raw_text = document.slice_ref(entity.start, entity.end)?;
    let Some(cleaned) = clean_entity_text(entity, raw_text) else {
      continue;
    };
    sanitized.push(cleaned);
  }

  Ok(sanitized)
}

fn clean_entity_text(
  mut entity: PipelineEntity,
  raw_text: &str,
) -> Option<PipelineEntity> {
  let (start_byte, end_byte) = sanitized_text_range(&entity, raw_text)?;
  let cleaned_raw = raw_text.get(start_byte..end_byte)?;
  let start = entity
    .start
    .saturating_add(byte_len(raw_text.get(..start_byte).unwrap_or_default()));
  let end = start.saturating_add(byte_len(cleaned_raw));

  entity.start = start;
  entity.end = end;
  if entity.text != cleaned_raw
    || display_whitespace_needs_collapse(cleaned_raw)
  {
    entity.text = collapse_display_whitespace(cleaned_raw);
  }
  Some(entity)
}

fn sanitized_text_range(
  entity: &PipelineEntity,
  raw_text: &str,
) -> Option<(usize, usize)> {
  let mut start_byte = 0;
  let mut end_byte = raw_text.len();

  while let Some((ch, len)) = first_char(raw_text.get(start_byte..end_byte)?) {
    if ch.is_whitespace() || is_leading_trim(ch, &entity.label) {
      start_byte = start_byte.saturating_add(len);
      continue;
    }
    break;
  }

  trim_leading_date_artifacts(entity, raw_text, &mut start_byte, end_byte);
  trim_house_number_label(entity, raw_text, &mut start_byte, end_byte);

  while let Some((ch, len)) = first_char(raw_text.get(start_byte..end_byte)?) {
    if ch.is_whitespace() {
      start_byte = start_byte.saturating_add(len);
      continue;
    }
    break;
  }

  while let Some((ch, len)) = last_char(raw_text.get(start_byte..end_byte)?) {
    if ch.is_whitespace() || is_trailing_trim(ch, &entity.label) {
      end_byte = end_byte.saturating_sub(len);
      continue;
    }
    break;
  }

  // Address triggers and street patterns can both span into a following
  // numbered section. Require a sentence boundary so ordinary unit and
  // house numbers remain part of the address.
  if entity.label == crate::labels::ADDRESS_LABEL
    && matches!(
      entity.source,
      DetectionSource::Trigger | DetectionSource::Regex
    )
    && let Some(marker) = raw_text.find('§')
    && let Some(prefix) = raw_text.get(start_byte..marker)
    && prefix.ends_with(char::is_whitespace)
    && prefix.chars().any(|ch| ch.is_ascii_digit())
    && prefix.trim_end().ends_with('.')
    && crate::false_positives::is_marked_section_number(
      raw_text.get(marker..end_byte)?,
    )
  {
    end_byte = start_byte.saturating_add(prefix.trim_end().len());
  }

  if should_strip_period(entity, raw_text, start_byte, end_byte) {
    end_byte = end_byte.saturating_sub('.'.len_utf8());
  }

  while let Some((ch, len)) = last_char(raw_text.get(start_byte..end_byte)?) {
    if ch.is_whitespace() || is_trailing_trim(ch, &entity.label) {
      end_byte = end_byte.saturating_sub(len);
      continue;
    }
    break;
  }

  if start_byte >= end_byte {
    return None;
  }

  let cleaned_raw = raw_text.get(start_byte..end_byte)?;
  if !cleaned_raw.chars().any(char::is_alphanumeric) {
    return None;
  }

  Some((start_byte, end_byte))
}

fn preserves_literal_boundaries(entity: &PipelineEntity) -> bool {
  is_caller_owned(entity)
    || has_curated_literal_boundary(entity)
    || has_structured_record_boundary(entity)
}

fn has_curated_literal_boundary(entity: &PipelineEntity) -> bool {
  matches!(
    entity.source,
    DetectionSource::DenyList | DetectionSource::Gazetteer
  ) && entity.label != "person"
    && entity.source_detail != Some(SourceDetail::GazetteerExtension)
    && entity
      .text
      .chars()
      .next()
      .into_iter()
      .chain(entity.text.chars().next_back())
      .any(is_literal_boundary_punct)
}

fn has_structured_record_boundary(entity: &PipelineEntity) -> bool {
  entity.label == crate::labels::CREDIT_CARD_NUMBER_LABEL
    && entity.source == DetectionSource::Regex
    && entity.text.ends_with('?')
    && (entity.text.starts_with("%B") || entity.text.starts_with(';'))
}

fn is_leading_trim(ch: char, label: &str) -> bool {
  if label_allows_colon(label) {
    matches!(
      ch,
      ',' | ';' | '"' | '\'' | '“' | '”' | '‘' | '’' | '«' | '¿' | '¡'
    )
  } else {
    matches!(
      ch,
      ',' | ';' | ':' | '"' | '\'' | '“' | '”' | '‘' | '’' | '«' | '¿' | '¡'
    )
  }
}

/// "č. p. 45" carries its label so that the address around it can absorb both.
/// Where no address did, only the number is the value.
fn trim_house_number_label(
  entity: &PipelineEntity,
  raw_text: &str,
  start_byte: &mut usize,
  end_byte: usize,
) {
  if entity.label != crate::labels::ADDRESS_LABEL
    || entity.source != DetectionSource::Trigger
  {
    return;
  }
  let Some(text) = raw_text.get(*start_byte..end_byte) else {
    return;
  };
  let Some(number) = text.find(|ch: char| ch.is_ascii_digit()) else {
    return;
  };
  let (label, value) = text.split_at(number);
  let mut words = label.split_whitespace().peekable();
  if words.peek().is_some()
    && words
      .all(|word| word.ends_with('.') && word.starts_with(char::is_lowercase))
    && !value.trim_end().contains(char::is_whitespace)
  {
    *start_byte = start_byte.saturating_add(number);
  }
}

fn trim_leading_date_artifacts(
  entity: &PipelineEntity,
  raw_text: &str,
  start_byte: &mut usize,
  end_byte: usize,
) {
  if !matches!(entity.label.as_str(), "date" | "date of birth") {
    return;
  }

  let Some(text) = raw_text.get(*start_byte..end_byte) else {
    return;
  };
  let dot_len = leading_dot_run_len(text);
  if dot_len == 0 {
    return;
  }

  let should_trim = dot_len >= 2
    || text
      .get(dot_len..)
      .and_then(|suffix| suffix.chars().next())
      .is_some_and(char::is_whitespace);
  if should_trim {
    *start_byte = (*start_byte).saturating_add(dot_len);
  }
}

fn leading_dot_run_len(text: &str) -> usize {
  let mut len = 0usize;
  for ch in text.chars() {
    if ch != '.' {
      break;
    }
    len = len.saturating_add(ch.len_utf8());
  }
  len
}

fn is_trailing_trim(ch: char, label: &str) -> bool {
  if label_allows_colon(label) {
    matches!(
      ch,
      ',' | ';' | '"' | '\'' | '“' | '”' | '‘' | '’' | '»' | '!' | '?'
    )
  } else {
    matches!(
      ch,
      ',' | ';' | ':' | '"' | '\'' | '“' | '”' | '‘' | '’' | '»' | '!' | '?'
    )
  }
}

const fn is_literal_boundary_punct(ch: char) -> bool {
  matches!(
    ch,
    '"'
      | '\''
      | '“'
      | '”'
      | '„'
      | '‟'
      | '‘'
      | '’'
      | '‛'
      | '«'
      | '»'
      | '!'
      | '.'
  )
}

fn should_strip_period(
  entity: &PipelineEntity,
  raw_text: &str,
  start_byte: usize,
  end_byte: usize,
) -> bool {
  if !matches!(
    entity.label.as_str(),
    "organization" | "location" | "address"
  ) {
    return false;
  }
  let Some(text) = raw_text.get(start_byte..end_byte) else {
    return false;
  };
  if !text.ends_with('.') || known_period_suffix(text) {
    return false;
  }
  // A gazetteer hit extended over a legal form ends with that form's dot.
  if entity.source == DetectionSource::LegalForm
    || entity.source_detail == Some(SourceDetail::GazetteerExtension)
  {
    return false;
  }
  if entity.label == crate::labels::ADDRESS_LABEL
    && known_address_final_abbrev(text)
  {
    return false;
  }
  !(entity.label == crate::labels::LOCATION_LABEL
    && known_location_final_abbrev(text))
}

fn known_period_suffix(text: &str) -> bool {
  LEGAL_PERIOD_SUFFIXES
    .lines()
    .any(|suffix| text.ends_with(suffix))
}

fn known_address_final_abbrev(text: &str) -> bool {
  ADDRESS_FINAL_ABBREVS.lines().any(|suffix| {
    text
      .strip_suffix(suffix)
      .is_some_and(|prefix| prefix.ends_with(char::is_whitespace))
  })
}

/// Whether `word`, written without its full stop, is one of the shortened words
/// that can end an address.
pub(super) fn shortens_street_word(word: &str) -> bool {
  ADDRESS_FINAL_ABBREVS
    .lines()
    .filter_map(|listed| listed.strip_suffix('.'))
    .any(|listed| listed.eq_ignore_ascii_case(word))
}

fn known_location_final_abbrev(text: &str) -> bool {
  text.ends_with("D.C.")
    || text
      .split_whitespace()
      .next_back()
      .is_some_and(|token| token.chars().filter(|ch| *ch == '.').count() >= 2)
}

fn label_allows_colon(label: &str) -> bool {
  matches!(label, "ip address" | "mac address")
}

fn collapse_display_whitespace(text: &str) -> String {
  let mut output = String::new();
  let mut whitespace = String::new();

  for ch in text.chars() {
    if ch.is_whitespace() {
      whitespace.push(ch);
      continue;
    }

    flush_whitespace(&mut output, &mut whitespace);
    output.push(ch);
  }

  flush_whitespace(&mut output, &mut whitespace);
  output
}

fn display_whitespace_needs_collapse(text: &str) -> bool {
  let mut whitespace_count = 0usize;
  for ch in text.chars() {
    if !ch.is_whitespace() {
      whitespace_count = 0;
      continue;
    }
    if matches!(ch, '\n' | '\r') || whitespace_count > 0 {
      return true;
    }
    whitespace_count = 1;
  }
  false
}

fn flush_whitespace(output: &mut String, whitespace: &mut String) {
  if whitespace.is_empty() {
    return;
  }

  if whitespace.chars().any(|ch| matches!(ch, '\n' | '\r'))
    || whitespace.chars().count() >= 2
  {
    output.push(' ');
  } else if let Some(ch) = whitespace.chars().next() {
    output.push(ch);
  }

  whitespace.clear();
}

fn first_char(text: &str) -> Option<(char, usize)> {
  text.chars().next().map(|ch| (ch, ch.len_utf8()))
}

fn last_char(text: &str) -> Option<(char, usize)> {
  text.chars().next_back().map(|ch| (ch, ch.len_utf8()))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_house_number_label_stays_only_inside_a_longer_address() {
    for (source, text, expected) in [
      (DetectionSource::Trigger, "č.p. 6", "6"),
      (DetectionSource::Trigger, "č. p. 45", "45"),
      (DetectionSource::Trigger, "čp. 45/2", "45/2"),
      (DetectionSource::Trigger, "ul. Dlouhá 12", "ul. Dlouhá 12"),
      (
        DetectionSource::Trigger,
        "č. p. 45, 678 01 Blansko",
        "č. p. 45, 678 01 Blansko",
      ),
      (DetectionSource::Trigger, "Lhota č. p. 45", "Lhota č. p. 45"),
      (DetectionSource::Regex, "č. p. 45", "č. p. 45"),
    ] {
      let entity = PipelineEntity::detected(
        0,
        byte_len(text),
        crate::labels::ADDRESS_LABEL,
        text,
        0.9,
        source,
      );
      let sanitized = sanitize_entities(&[entity]);

      assert_eq!(
        sanitized
          .iter()
          .map(|cleaned| cleaned.text.as_str())
          .collect::<Vec<_>>(),
        [expected]
      );
    }
  }

  #[test]
  fn section_boundaries_preserve_units_and_explicit_spans() {
    for (text, detail) in [
      ("18 Art Street § 12", None),
      ("18 Art Street. 12", None),
      ("18 Art Street. § 12-A", None),
      ("18 Art Street. § 12 north", None),
      ("Art Street. § 12", None),
      ("18 Art Street. § 12", Some(SourceDetail::CustomRegex)),
    ] {
      let mut entity = PipelineEntity::detected(
        0,
        byte_len(text),
        crate::labels::ADDRESS_LABEL,
        text,
        0.9,
        DetectionSource::Regex,
      );
      entity.source_detail = detail;
      let original = std::slice::from_ref(&entity);
      assert_eq!(sanitize_entities(original), original);
    }
  }

  #[test]
  fn document_sanitization_reuses_unchanged_text_allocation() -> Result<()> {
    let full_text = "Alice";
    let entity = PipelineEntity::detected(
      0,
      5,
      "person",
      full_text,
      0.9,
      DetectionSource::Regex,
    );
    let text_pointer = entity.text.as_ptr();
    let document = ResolutionDocument::new(full_text);
    let sanitized = sanitize_entities_with_document(vec![entity], &document)?;

    assert_eq!(sanitized.len(), 1);
    assert_eq!(
      sanitized
        .first()
        .map(|sanitized_entity| sanitized_entity.text.as_ptr()),
      Some(text_pointer)
    );
    Ok(())
  }

  #[test]
  fn unchanged_text_allocations_stay_constant_as_entity_count_scales()
  -> Result<()> {
    const ENTITY_COUNT: usize = 20_000;
    let full_text = "Alice";
    let entities = (0..ENTITY_COUNT)
      .map(|_| {
        PipelineEntity::detected(
          0,
          5,
          "person",
          full_text,
          0.9,
          DetectionSource::Regex,
        )
      })
      .collect::<Vec<_>>();
    let input_pointers = entities
      .iter()
      .map(|entity| entity.text.as_ptr())
      .collect::<Vec<_>>();
    let document = ResolutionDocument::new(full_text);
    let sanitized = sanitize_entities_with_document(entities, &document)?;

    assert_eq!(sanitized.len(), ENTITY_COUNT);
    assert!(
      sanitized
        .iter()
        .zip(input_pointers)
        .all(|(entity, input_pointer)| entity.text.as_ptr() == input_pointer)
    );
    Ok(())
  }
}
