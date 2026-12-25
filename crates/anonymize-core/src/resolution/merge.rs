use std::collections::{BTreeMap, BTreeSet};

use crate::labels::{DATE_LABEL, DATE_OF_BIRTH_LABEL, is_identifier_label};
use crate::types::Result;

use super::common::{entity_len, is_caller_owned};
use super::document::ResolutionDocument;
use super::sanitize::{
  retain_sanitizable_entities, sanitize_entities_with_document,
  shortens_street_word,
};
use super::{DetectionSource, PipelineEntity, SourceDetail};

#[must_use]
pub fn merge_and_dedup(entities: &[PipelineEntity]) -> Vec<PipelineEntity> {
  let merged = merge_sanitizable_entities(entities, None);
  resolve_same_span_label_conflicts(&merged)
}

pub(crate) fn merge_and_dedup_with_document(
  entities: &[PipelineEntity],
  document: &ResolutionDocument<'_>,
) -> Result<Vec<PipelineEntity>> {
  let merged = merge_sanitizable_entities(entities, Some(document));
  let sanitized = sanitize_entities_with_document(merged, document)?;
  Ok(resolve_same_span_label_conflicts(&sanitized))
}

fn merge_sanitizable_entities(
  entities: &[PipelineEntity],
  document: Option<&ResolutionDocument<'_>>,
) -> Vec<PipelineEntity> {
  let Some(merged) = merge_frontier(entities, document) else {
    return Vec::new();
  };

  retain_sanitizable_entities(merged.into_entities())
}

fn merge_frontier(
  entities: &[PipelineEntity],
  document: Option<&ResolutionDocument<'_>>,
) -> Option<MergeFrontier> {
  let mut sorted = entities.to_vec();
  sorted.sort_by_key(|entity| entity.start);
  if let Some(source) = document {
    for group in sorted.chunk_by_mut(|left, right| left.start == right.start) {
      align_birth_date_end(group, source);
    }
  }

  let first = sorted.first().cloned()?;
  let mut merged = MergeFrontier::new(first);

  for mut entity in sorted.into_iter().skip(1) {
    let overlaps = merged.overlapping_slots(&entity);
    if overlaps.is_empty() {
      merged.push(entity);
      continue;
    }

    if let Some(document) = document
      && let Some(insert_at) = overlaps.first().copied()
      && let Some(address) =
        joined_address(&merged, &overlaps, &entity, document)
    {
      merged.replace_overlaps(insert_at, &overlaps, address);
      continue;
    }

    let has_partial_overlap = overlaps.iter().any(|index| {
      merged.get(*index).is_some_and(|existing| {
        existing.start != entity.start || existing.end != entity.end
      })
    });

    if !has_partial_overlap {
      let same_label_index = overlaps.iter().find_map(|index| {
        merged
          .get(*index)
          .is_some_and(|existing| existing.label == entity.label)
          .then_some(*index)
      });

      let Some(index) = same_label_index else {
        merged.push(entity);
        merged.sort_by_start_if_needed();
        continue;
      };

      if let Some(existing) = merged.get(index) {
        if should_replace(&entity, existing) {
          entity.corroborated |=
            existing.is_corroborated() && !entity.is_corroborated();
          merged.replace(index, entity);
        } else if entity.is_corroborated() && !existing.is_corroborated() {
          let mut kept = existing.clone();
          kept.corroborated = true;
          merged.replace(index, kept);
        }
      }
      continue;
    }

    let replaces_all = overlaps.iter().all(|index| {
      merged
        .get(*index)
        .is_some_and(|existing| should_replace(&entity, existing))
    });
    if !replaces_all {
      if let Some(document) = document
        && let [index] = overlaps.as_slice()
        && let Some(existing) = merged.get(*index)
        && let Some(covered) =
          cover_structured_regex_span(existing, &entity, document)
      {
        merged.replace(*index, covered);
      }
      continue;
    }

    let Some(insert_at) = overlaps.first().copied() else {
      continue;
    };
    if let Some(document) = document {
      for index in &overlaps {
        if let Some(existing) = merged.get(*index)
          && let Some(covered) =
            cover_structured_regex_span(&entity, existing, document)
        {
          entity = covered;
        }
      }
    }
    merged.replace_overlaps(insert_at, &overlaps, entity);
  }

  Some(merged)
}

/// A birth trigger supplies the label, but its word count can include the
/// next clause. Trust only a complete native date at the same start. A
/// partial date or a caller pattern must never shorten the fallback span.
fn align_birth_date_end(
  group: &mut [PipelineEntity],
  document: &ResolutionDocument<'_>,
) {
  if group.len() < 2 {
    return;
  }
  // Hotwords can already have reclassified the independent date.
  let Some(date) = group
    .iter()
    .filter(|entity| {
      entity.source == DetectionSource::Regex
        && matches!(entity.label.as_str(), DATE_LABEL | DATE_OF_BIRTH_LABEL)
        && !is_caller_owned(entity)
    })
    .max_by_key(|date| date.end)
  else {
    return;
  };
  let end = date.end;
  let Ok(text) = document.slice_ref(date.start, end) else {
    return;
  };
  let mut numbers = text
    .split(|ch: char| !ch.is_ascii_digit())
    .filter(|part| !part.is_empty());
  let (Some(first), Some(last)) = (numbers.next(), numbers.next_back()) else {
    return;
  };
  if first.len() != 4 && last.len() != 4 {
    return;
  }
  for trigger in group {
    if trigger.source == DetectionSource::Trigger
      && trigger.label == DATE_OF_BIRTH_LABEL
      && !is_caller_owned(trigger)
      && trigger.end > end
      && document.slice_ref(end, trigger.end).is_ok_and(|tail| {
        tail.starts_with([',', ';']) || tail.starts_with(char::is_whitespace)
      })
    {
      trigger.end = end;
      text.clone_into(&mut trigger.text);
    }
  }
}

/// A trigger that wins over a structured regex still needs to cover its
/// matched value. A regex winner can discard trigger padding under the
/// existing shape rules.
fn cover_structured_regex_span(
  trigger: &PipelineEntity,
  regex: &PipelineEntity,
  document: &ResolutionDocument<'_>,
) -> Option<PipelineEntity> {
  if trigger.source != DetectionSource::Trigger
    || regex.source != DetectionSource::Regex
    || is_caller_owned(regex)
    || trigger.label != regex.label
    || !regex_shape_preferred_label(&trigger.label)
  {
    return None;
  }
  let start = trigger.start.min(regex.start);
  let end = trigger.end.max(regex.end);
  if start == trigger.start && end == trigger.end {
    return None;
  }

  let mut covered = trigger.clone();
  covered.start = start;
  covered.end = end;
  document
    .slice_ref(start, end)
    .ok()?
    .clone_into(&mut covered.text);
  Some(covered)
}

const MAX_PREPOSITION_CHARS: usize = 2;

/// Several detectors read one address in overlapping pieces: the street with
/// the town, the town with the postal code. Keeping one piece would leave the
/// rest of the address in the text.
fn joined_address(
  merged: &MergeFrontier,
  overlaps: &[usize],
  entity: &PipelineEntity,
  document: &ResolutionDocument<'_>,
) -> Option<PipelineEntity> {
  let is_open_address = |piece: &PipelineEntity| {
    piece.label == crate::labels::ADDRESS_LABEL && !is_caller_owned(piece)
  };
  if !is_open_address(entity) {
    return None;
  }
  let mut joined = entity.clone();
  for index in overlaps {
    let piece = merged.get(*index).filter(|piece| is_open_address(piece))?;
    let start = joined_start(joined.start, piece.start, document)?;
    let (near, far) = (joined.end.min(piece.end), joined.end.max(piece.end));
    let tail = address_tail_len(
      document.slice_ref(start, near).ok()?,
      document.slice_ref(near, far).ok()?,
    );
    if should_replace(piece, &joined) {
      joined = piece.clone();
    }
    joined.start = start;
    joined.end = near.saturating_add(u32::try_from(tail).ok()?);
  }
  document
    .slice_ref(joined.start, joined.end)
    .ok()?
    .clone_into(&mut joined.text);
  Some(joined)
}

/// Bytes of `rest`, the text between two ends, that still belong to the address
/// in `before`. A closing bracket or quote, a semicolon or the end of a
/// sentence ends it at that point.
fn address_tail_len(before: &str, rest: &str) -> usize {
  let own = address_end(before, rest)
    .and_then(|end| rest.get(..end))
    .map_or(rest, str::trim_end);
  if address_goes_on(before, own) {
    own.len()
  } else {
    0
  }
}

/// A short word and a number that nothing but a comma follows ("Apt. 5",
/// "Apt. PH-1").
fn shortens_unit(before: &str, number: &str) -> bool {
  let word = last_word(before);
  (1..=MAX_ABBREVIATION_CHARS).contains(&word.chars().count())
    && word.chars().all(char::is_alphabetic)
    && number.split(',').next().is_some_and(|unit| {
      unit.contains(char::is_numeric)
        && !unit.contains(|ch: char| ch.is_whitespace() || ";.()".contains(ch))
    })
}

fn ends_with_postal_code(address: &str) -> bool {
  const MIN_DIGITS: usize = 5;
  address
    .chars()
    .rev()
    .take_while(|ch| ch.is_ascii_digit() || *ch == ' ')
    .filter(char::is_ascii_digit)
    .count()
    >= MIN_DIGITS
}

/// Offset in `rest` of the first mark that no address goes on behind.
fn address_end(before: &str, rest: &str) -> Option<usize> {
  let mut open_brackets = 0_usize;
  let mut follows_space = false;
  rest.char_indices().find_map(|(index, ch)| {
    let closes_quote = !follows_space && matches!(ch, '"' | '“' | '”' | '»');
    follows_space = ch.is_whitespace();
    let ends = closes_quote
      || match ch {
        ';' => true,
        '(' => {
          open_brackets = open_brackets.saturating_add(1);
          false
        }
        ')' if open_brackets == 0 => true,
        ')' => {
          open_brackets = open_brackets.saturating_sub(1);
          false
        }
        '.' | '!' | '?' if index > 0 => rest
          .get(index.saturating_add(ch.len_utf8())..)
          .is_some_and(|after| {
            let own = rest.get(..index).unwrap_or_default();
            ends_sentence(own, after)
              || (opens_sentence(after)
                && ends_with_town(&format!("{before}{own}")))
          }),
        _ => false,
      };
    ends.then_some(index)
  })
}

/// Whether the mark between `before` and `after` ends a sentence: a capital
/// follows, and the word before it is no abbreviation ("Kpt. Jaroše") and no
/// ordinal number of a street ("1. Máje 5"). Capitals alone ("NY", "ČR") are
/// the code of a state, not an abbreviated word.
fn ends_sentence(before: &str, after: &str) -> bool {
  let next = after.trim_start();
  if next.len() == after.len()
    || !next.starts_with(char::is_uppercase)
    || leads_to_house_number(next)
  {
    return false;
  }
  let word = last_word(before);
  if word.starts_with(char::is_numeric) {
    return !next
      .split_whitespace()
      .nth(1)
      .is_some_and(|second| second.starts_with(char::is_numeric));
  }
  word.starts_with(char::is_uppercase) && !ends_with_abbreviation(before)
}

fn last_word(text: &str) -> &str {
  text
    .rsplit(|ch: char| !ch.is_alphanumeric())
    .next()
    .unwrap_or_default()
}

/// Whether a full stop behind `text` shortens its last word ("Kpt", "Blvd").
/// Capitals alone are a code ("NY"), except right behind a number, where the
/// name of the town starts ("3100 ST. LHOTA").
fn ends_with_abbreviation(text: &str) -> bool {
  let word = last_word(text);
  if word.is_empty() || word.contains(char::is_numeric) {
    return false;
  }
  let length = word.chars().count();
  let is_code = length > 1
    && word.chars().all(char::is_uppercase)
    && !text
      .strip_suffix(word)
      .is_some_and(|head| head.trim_end().ends_with(char::is_numeric));
  (length <= MAX_ABBREVIATION_CHARS && !is_code) || shortens_street_word(word)
}

/// Whether a new sentence can start in `after`, the text behind a full stop.
fn opens_sentence(after: &str) -> bool {
  let next = after.trim_start();
  next.len() < after.len() && next.starts_with(char::is_uppercase)
}

/// Whether the last word of `address` shortens the first part of a name: the
/// town behind its postal code ("3100 St") or the kind of the street ("1234
/// Main Blvd"). The name goes on behind the full stop.
fn opens_shortened_name(address: &str) -> bool {
  const MIN_POSTAL_CODE_DIGITS: usize = 4;
  let word = last_word(address);
  let follows_postal_code = address.strip_suffix(word).is_some_and(|head| {
    head
      .chars()
      .rev()
      .take_while(|ch| ch.is_ascii_digit() || *ch == ' ')
      .filter(char::is_ascii_digit)
      .count()
      >= MIN_POSTAL_CODE_DIGITS
  });
  ends_with_abbreviation(address)
    && (follows_postal_code || shortens_street_word(word))
}

/// Whether the address is complete: a number, then a postal code and nothing
/// but the names of the town and the country ("12 Main Street, New York, NY
/// 10001", "Lipová 5, 602 00 Ústí nad Labem, ČR"). A full stop behind it ends
/// the sentence, whatever follows. A shortened word is no whole name ("3100 St",
/// "1234 Main Blvd").
fn ends_with_town(address: &str) -> bool {
  const MAX_SMALL_WORD_CHARS: usize = 4;
  if ends_with_abbreviation(address) {
    return false;
  }
  let is_number = |word: &str, digits: usize| {
    word.len() == digits && word.bytes().all(|byte| byte.is_ascii_digit())
  };
  let words: Vec<&str> = address.split_whitespace().collect();
  let Some((code, end)) = (0..words.len()).rev().find_map(|index| {
    let word = words.get(index)?.trim_end_matches(',');
    let previous = index.checked_sub(1).and_then(|at| words.get(at));
    let is_split = is_number(word, 2)
      && previous.is_some_and(|word_before| is_number(word_before, 3));
    let is_whole = is_number(word, 5)
      || word
        .split_once('-')
        .is_some_and(|(head, tail)| is_number(head, 2) && is_number(tail, 3))
      || (is_number(word, 4)
        && previous.is_some_and(|word_before| word_before.ends_with(',')));
    if is_split {
      Some((index.saturating_sub(1), index.saturating_add(1)))
    } else {
      is_whole.then_some((index, index.saturating_add(1)))
    }
  }) else {
    return false;
  };
  words.get(..code).is_some_and(|street| {
    street.iter().any(|word| word.contains(char::is_numeric))
  }) && words.get(end..).is_some_and(|town| {
    town.iter().enumerate().all(|(index, word)| {
      // The name itself may start with a shortened word ("3100 St. Lhota").
      let is_shortened = index == 0
        && word.strip_suffix('.').is_some_and(|stem| {
          !stem.contains('.') && stem.chars().count() <= MAX_ABBREVIATION_CHARS
        });
      let is_whole = !word.contains('.') || is_shortened;
      is_whole
        && (!word.starts_with(char::is_lowercase)
          || word.chars().count() <= MAX_SMALL_WORD_CHARS)
    }) && town
      .last()
      .is_none_or(|word| !word.starts_with(char::is_lowercase))
  })
}

/// Whether capitalized words lead from an abbreviation to the number of the
/// house ("Prof. Nováka 5, 602 00", "Blvd. Suite 4"), a lettered unit
/// ("Bldg. B, New York") or the postal code ("Blvd. Saint Michel, 75005").
fn leads_to_house_number(text: &str) -> bool {
  const MAX_NAME_WORDS: usize = 3;
  const MIN_POSTAL_CODE_DIGITS: usize = 4;
  let line = text.lines().next().unwrap_or_default();
  let mut words = line.split_whitespace().peekable();
  let mut names = 0_usize;
  let mut follows_comma = false;
  while let Some(word) = words.next() {
    let bare = word.trim_end_matches(',');
    let ends_part = bare.len() < word.len() || words.peek().is_none();
    if bare.starts_with(char::is_numeric) {
      let digits = bare.chars().take_while(|ch| ch.is_numeric()).count();
      return if follows_comma {
        digits >= MIN_POSTAL_CODE_DIGITS
      } else {
        names > 0 && ends_part && !ends_with_year(bare)
      };
    }
    if follows_comma
      || names == MAX_NAME_WORDS
      || !bare.starts_with(char::is_uppercase)
    {
      return false;
    }
    names = names.saturating_add(1);
    follows_comma = bare.len() < word.len();
    if names == 1 && follows_comma && bare.chars().count() == 1 {
      return true;
    }
  }
  false
}

/// "5/2024" numbers a document, not a house.
fn ends_with_year(number: &str) -> bool {
  const YEAR_DIGITS: usize = 4;
  number.rsplit_once('/').is_some_and(|(_, year)| {
    year.len() == YEAR_DIGITS
      && (year.starts_with("19") || year.starts_with("20"))
  })
}

const MAX_ABBREVIATION_CHARS: usize = 3;

/// Whether `rest` goes on with the address in `before`: with a number or a
/// capitalized word, at most after one small word ("Brandýs nad Labem") or a
/// street word before its number. Other prose ends the address.
fn address_goes_on(before: &str, rest: &str) -> bool {
  const MAX_SMALL_WORD_CHARS: usize = 5;
  let mut chars = rest.chars();
  let opening = chars.next();
  let next = chars.next();
  if opening.is_some_and(char::is_alphanumeric)
    || (opening.is_some_and(|ch| "-–/".contains(ch))
      && next.is_some_and(char::is_alphanumeric))
  {
    return true;
  }
  // The full stop belongs to the last word before `rest`. Only an ordinal
  // number ("28. října 12"), a shortened unit ("Apt. 5") or an abbreviation
  // in the name of the street ("nám. Prof. Nováka 5") goes on behind it.
  if let Some(number) = rest.strip_prefix('.').and_then(|after| {
    after.strip_prefix(|ch: char| ch != '\n' && ch.is_whitespace())
  }) && (shortens_unit(before, number)
    || (number.starts_with(char::is_uppercase) && opens_shortened_name(before))
    || (leads_to_house_number(number) && !ends_with_town(before)))
  {
    return true;
  }
  let rest = match rest.strip_prefix('.') {
    Some(after) if !after.trim_start().starts_with(char::is_lowercase) => {
      return false;
    }
    Some(after) => after,
    None => rest,
  };

  // The town stands in brackets behind its postal code ("602 00 (Lhota)").
  let rest = if ends_with_postal_code(before) {
    rest.trim_start().trim_start_matches('(')
  } else {
    rest
  };

  let mut follows_long_word = false;
  let words = rest
    .split(|ch: char| ch.is_whitespace() || ch == ',')
    .map(|word| word.trim_start_matches(['"', '„', '“', '«']))
    .filter(|word| !word.is_empty())
    .filter(|word| {
      !(word.ends_with('.') && word.starts_with(char::is_lowercase))
    });
  for word in words.take(2) {
    if word.starts_with(char::is_numeric) {
      return true;
    }
    if word.contains(['(', ')', ';']) {
      return false;
    }
    if word.starts_with(char::is_uppercase) {
      return !follows_long_word;
    }
    follows_long_word = word.chars().count() > MAX_SMALL_WORD_CHARS;
  }
  false
}

/// The earlier of two starts, unless only a preposition ("v Brně", "a Roma")
/// or the abbreviated label of a postal code ("C.P. 28001") stands between
/// them. Initials ("T.G. Masaryka 12") belong to the street.
fn joined_start(
  left: u32,
  right: u32,
  document: &ResolutionDocument<'_>,
) -> Option<u32> {
  let (first, last) = (left.min(right), left.max(right));
  let between = document.slice_ref(first, last).ok()?.trim();
  let is_preposition = (1..=MAX_PREPOSITION_CHARS)
    .contains(&between.chars().count())
    && between.chars().all(char::is_lowercase);
  let is_abbreviated_label = document
    .text()
    .get(usize::try_from(last).ok()?..)
    .is_some_and(|after| after.starts_with(|ch: char| ch.is_ascii_digit()))
    && between.ends_with('.')
    && between.chars().all(|ch| ch == '.' || ch.is_uppercase());
  Some(if is_preposition || is_abbreviated_label {
    last
  } else {
    first
  })
}

/// Retained entities in their legacy vector positions, plus the subset whose
/// ends can still overlap the next start-sorted candidate. Slots are never
/// shifted: replacing the first overlap and tombstoning the rest is equivalent
/// to the old remove-then-insert sequence while keeping frontier identifiers
/// stable.
struct MergeFrontier {
  slots: Vec<Option<PipelineEntity>>,
  active_ends: BTreeMap<u32, BTreeSet<usize>>,
  active_slots: BTreeSet<usize>,
  starts_sorted: bool,
  #[cfg(test)]
  candidate_checks: std::cell::Cell<usize>,
  #[cfg(test)]
  index_updates: std::cell::Cell<usize>,
}

impl MergeFrontier {
  fn new(entity: PipelineEntity) -> Self {
    let end = entity.end;
    Self {
      slots: vec![Some(entity)],
      active_ends: BTreeMap::from([(end, BTreeSet::from([0]))]),
      active_slots: BTreeSet::from([0]),
      starts_sorted: true,
      #[cfg(test)]
      candidate_checks: std::cell::Cell::new(0),
      #[cfg(test)]
      index_updates: std::cell::Cell::new(1),
    }
  }

  fn get(&self, slot: usize) -> Option<&PipelineEntity> {
    self.slots.get(slot).and_then(Option::as_ref)
  }

  fn push(&mut self, entity: PipelineEntity) {
    let slot = self.slots.len();
    self.slots.push(Some(entity));
    self.activate(slot);
  }

  // Partial-overlap replacement can move a later-starting candidate into an
  // earlier slot. The legacy algorithm repairs that order only when a new
  // label is retained for an exact span. Track the exceptional state so the
  // repair remains exact without rebuilding an already ordered frontier.
  fn sort_by_start_if_needed(&mut self) {
    if self.starts_sorted {
      return;
    }
    let mut entities = std::mem::take(&mut self.slots)
      .into_iter()
      .flatten()
      .collect::<Vec<_>>();
    entities.sort_by_key(|entity| entity.start);
    self.slots = entities.into_iter().map(Some).collect();
    self.active_ends.clear();
    self.active_slots.clear();
    for slot in 0..self.slots.len() {
      self.activate(slot);
    }
    self.starts_sorted = true;
  }

  fn replace(&mut self, slot: usize, entity: PipelineEntity) {
    if self
      .get(slot)
      .is_some_and(|existing| existing.start != entity.start)
    {
      self.starts_sorted = false;
    }
    self.deactivate(slot);
    let Some(entry) = self.slots.get_mut(slot) else {
      return;
    };
    *entry = Some(entity);
    self.activate(slot);
  }

  fn replace_overlaps(
    &mut self,
    insert_at: usize,
    overlaps: &[usize],
    entity: PipelineEntity,
  ) {
    if self
      .get(insert_at)
      .is_some_and(|existing| existing.start != entity.start)
    {
      self.starts_sorted = false;
    }
    for slot in overlaps {
      self.deactivate(*slot);
      if let Some(entry) = self.slots.get_mut(*slot) {
        *entry = None;
      }
    }
    self.replace(insert_at, entity);
  }

  fn activate(&mut self, slot: usize) {
    let Some(end) = self.get(slot).map(|entity| entity.end) else {
      return;
    };
    self.active_slots.insert(slot);
    self.active_ends.entry(end).or_default().insert(slot);
    #[cfg(test)]
    self
      .index_updates
      .set(self.index_updates.get().saturating_add(1));
  }

  fn deactivate(&mut self, slot: usize) {
    let Some(end) = self.get(slot).map(|entity| entity.end) else {
      return;
    };
    let remove_end = self.active_ends.get_mut(&end).is_some_and(|slots| {
      slots.remove(&slot);
      slots.is_empty()
    });
    if remove_end {
      self.active_ends.remove(&end);
    }
    self.active_slots.remove(&slot);
    #[cfg(test)]
    self
      .index_updates
      .set(self.index_updates.get().saturating_add(1));
  }

  fn retire_ended(&mut self, next_start: u32) {
    while let Some((&end, _)) = self.active_ends.first_key_value() {
      if end > next_start {
        break;
      }
      let Some((_, slots)) = self.active_ends.pop_first() else {
        break;
      };
      for slot in slots {
        self.active_slots.remove(&slot);
      }
    }
  }

  fn overlapping_slots(&mut self, entity: &PipelineEntity) -> Vec<usize> {
    self.retire_ended(entity.start);
    self
      .active_slots
      .iter()
      .copied()
      .filter(|slot| {
        #[cfg(test)]
        self
          .candidate_checks
          .set(self.candidate_checks.get().saturating_add(1));
        self.get(*slot).is_some_and(|existing| {
          existing.end > entity.start && existing.start < entity.end
        })
      })
      .collect()
  }

  fn into_entities(self) -> Vec<PipelineEntity> {
    self.slots.into_iter().flatten().collect()
  }
}

#[allow(clippy::too_many_lines)]
fn should_replace(
  candidate: &PipelineEntity,
  existing: &PipelineEntity,
) -> bool {
  let candidate_len = entity_len(candidate);
  let existing_len = entity_len(existing);
  let candidate_caller_owned = is_caller_owned(candidate);
  let existing_caller_owned = is_caller_owned(existing);
  if candidate_caller_owned != existing_caller_owned {
    // Caller/custom-owned spans only outrank a built-in detection when
    // they are at least as wide. A wide owned span still evicts a narrow
    // built-in fragment (the owned span was being silently overridden by
    // whatever smaller thing a built-in detector happened to catch), but a
    // narrow owned fragment (e.g. a custom regex that only matches part of
    // a date) must not splice out a wider built-in span it sits inside, or
    // the uncovered remainder leaks.
    //
    // Exactly equal spans are not a leak case in either direction; the tie
    // splits by ownership class. Custom-configured spans (custom regex /
    // custom deny-list entries) keep their pre-existing tie win, so the
    // user-configured entity and label survive an exact overlap instead of
    // being silently swapped for the built-in's. Caller-supplied spans
    // (DetectionSource::Caller) deliberately lose exact ties to the
    // deterministic built-in detection instead — see
    // `deterministic_detections_win_equal_span_conflicts_with_callers` —
    // so resolution stays reproducible when a caller echoes a span the
    // pipeline already finds on its own.
    let owned = if candidate_caller_owned {
      candidate
    } else {
      existing
    };
    let owned_len = entity_len(owned);
    let other_len = if candidate_caller_owned {
      existing_len
    } else {
      candidate_len
    };
    if owned_len > other_len {
      return candidate_caller_owned;
    }
    if owned_len < other_len {
      return !candidate_caller_owned;
    }
    let owned_is_custom = matches!(
      owned.source_detail,
      Some(SourceDetail::CustomDenyList | SourceDetail::CustomRegex)
    );
    if owned_is_custom {
      return candidate_caller_owned;
    }
  }

  if literal_contains(candidate, existing) && candidate_len > existing_len {
    return true;
  }
  if literal_contains(existing, candidate) && existing_len > candidate_len {
    return false;
  }

  if curated_organization_contains_fragment(candidate, existing)
    && candidate_len > existing_len
  {
    return true;
  }
  if curated_organization_contains_fragment(existing, candidate)
    && existing_len > candidate_len
  {
    return false;
  }

  if address_contains_number(candidate, existing)
    && candidate_len > existing_len
  {
    return true;
  }
  if address_contains_number(existing, candidate)
    && existing_len > candidate_len
  {
    return false;
  }

  if legal_form_contains(candidate, existing) && candidate_len > existing_len {
    return true;
  }
  if legal_form_contains(existing, candidate) && existing_len > candidate_len {
    return false;
  }

  if same_start_longest_wins(candidate, existing)
    && candidate_len != existing_len
  {
    return candidate_len > existing_len;
  }

  if regex_shape_contains_trigger_fragment(candidate, existing) {
    return true;
  }
  if regex_shape_contains_trigger_fragment(existing, candidate) {
    return false;
  }

  if person_regex_contains_name_fragment(candidate, existing)
    && candidate_len > existing_len
  {
    return true;
  }
  if person_regex_contains_name_fragment(existing, candidate)
    && existing_len > candidate_len
  {
    return false;
  }

  if country_inside_person_or_org(candidate, existing)
    && existing_len > candidate_len
  {
    return false;
  }
  if country_inside_person_or_org(existing, candidate)
    && candidate_len > existing_len
  {
    return true;
  }

  // A longer person that fully contains city-list address tokens (e.g.
  // "Clayton E. Parker" over nested "Clayton" / "Parker") must win even at
  // a lower score. Same-label literal containment does not apply across
  // person vs address, and without this guard the 0.9 city fragments splice
  // the 0.5 person and leak middle initials between them.
  if person_contains_nested_address(candidate, existing)
    && candidate_len > existing_len
  {
    return true;
  }
  if person_contains_nested_address(existing, candidate)
    && existing_len > candidate_len
  {
    return false;
  }

  // An address containing a nested country always wins on containment: an
  // address missing a seed type can score below the country's fixed 0.95,
  // and without this guard the narrower country span would splice out (and
  // thereby truncate) the wider address it sits inside.
  if address_contains_country(candidate, existing) {
    return true;
  }
  if address_contains_country(existing, candidate) {
    return false;
  }

  if address_contains_street_read_as_organization(candidate, existing) {
    return true;
  }
  if address_contains_street_read_as_organization(existing, candidate) {
    return false;
  }

  let candidate_priority = candidate.source.priority();
  let existing_priority = existing.source.priority();
  if candidate_priority != existing_priority {
    return candidate_priority > existing_priority;
  }

  match candidate.score.total_cmp(&existing.score) {
    std::cmp::Ordering::Greater => true,
    std::cmp::Ordering::Less => false,
    std::cmp::Ordering::Equal => candidate_len > existing_len,
  }
}

fn resolve_same_span_label_conflicts(
  entities: &[PipelineEntity],
) -> Vec<PipelineEntity> {
  if entities.len() < 2 {
    return entities.to_vec();
  }

  let mut by_offsets = BTreeMap::<(u32, u32), Vec<usize>>::new();
  for (index, entity) in entities.iter().enumerate() {
    by_offsets
      .entry((entity.start, entity.end))
      .or_default()
      .push(index);
  }

  let mut dropped = BTreeSet::<usize>::new();
  for group in by_offsets.values() {
    if group.len() < 2 {
      continue;
    }

    let labels = group
      .iter()
      .filter_map(|index| entities.get(*index))
      .map(|entity| entity.label.as_str())
      .collect::<BTreeSet<_>>();
    if labels.len() < 2 {
      continue;
    }

    let has_person = labels.contains("person");
    let has_precise_non_address = labels
      .iter()
      .any(|label| *label != "address" && precise_over_address(label));
    let mut yielding_to_person = BTreeSet::<usize>::new();

    if has_person {
      for index in group {
        let Some(entity) = entities.get(*index) else {
          continue;
        };
        if !is_caller_owned(entity) && person_preferred_over(&entity.label) {
          yielding_to_person.insert(*index);
        }
      }
    }

    let mut max_priority = None::<u8>;
    for index in group {
      let Some(entity) = entities.get(*index) else {
        continue;
      };
      if is_caller_owned(entity) || yielding_to_person.contains(index) {
        continue;
      }
      max_priority = Some(max_priority.map_or_else(
        || entity.source.priority(),
        |priority| priority.max(entity.source.priority()),
      ));
    }

    for index in group {
      let Some(entity) = entities.get(*index) else {
        continue;
      };
      if is_caller_owned(entity) {
        continue;
      }
      if yielding_to_person.contains(index) {
        dropped.insert(*index);
        continue;
      }
      if max_priority
        .is_some_and(|priority| entity.source.priority() < priority)
      {
        dropped.insert(*index);
        continue;
      }
      if has_precise_non_address && entity.label == crate::labels::ADDRESS_LABEL
      {
        dropped.insert(*index);
      }
    }
  }

  entities
    .iter()
    .enumerate()
    .filter(|(index, _)| !dropped.contains(index))
    .map(|(_, entity)| entity.clone())
    .collect()
}

fn literal_contains(outer: &PipelineEntity, inner: &PipelineEntity) -> bool {
  outer.label == inner.label
    && matches!(
      outer.source,
      DetectionSource::DenyList | DetectionSource::Gazetteer
    )
    && outer.start <= inner.start
    && outer.end >= inner.end
}

fn curated_organization_contains_fragment(
  outer: &PipelineEntity,
  inner: &PipelineEntity,
) -> bool {
  let is_read_by_name = outer.source == DetectionSource::Regex;
  (is_read_by_name
    || matches!(
      outer.source,
      DetectionSource::DenyList | DetectionSource::Gazetteer
    ))
    && outer.label == crate::labels::ORGANIZATION_LABEL
    && (matches!(inner.label.as_str(), "address" | "country")
      || (is_read_by_name
        && matches!(inner.label.as_str(), "person" | "organization")))
    && !is_caller_owned(inner)
    && outer.start <= inner.start
    && outer.end >= inner.end
}

fn address_contains_number(
  outer: &PipelineEntity,
  inner: &PipelineEntity,
) -> bool {
  outer.label == crate::labels::ADDRESS_LABEL
    && inner.label == crate::labels::ADDRESS_LABEL
    && outer.start <= inner.start
    && outer.end >= inner.end
    && (is_bare_postal_code(&inner.text) || is_labelled_house_number(inner))
}

/// "Nemocnice", a line break, then the street: the words after the label of an
/// organization are its address when an address holds them and more.
fn address_contains_street_read_as_organization(
  outer: &PipelineEntity,
  inner: &PipelineEntity,
) -> bool {
  outer.label == crate::labels::ADDRESS_LABEL
    && outer.source == DetectionSource::Regex
    && inner.label == crate::labels::ORGANIZATION_LABEL
    && inner.source == DetectionSource::Trigger
    && outer.start <= inner.start
    && outer.end > inner.end
    && inner.text.contains(|ch: char| ch.is_ascii_digit())
}

fn legal_form_contains(outer: &PipelineEntity, inner: &PipelineEntity) -> bool {
  outer.label == inner.label
    && outer.source == DetectionSource::LegalForm
    && outer.start <= inner.start
    && outer.end >= inner.end
}

fn same_start_longest_wins(
  candidate: &PipelineEntity,
  existing: &PipelineEntity,
) -> bool {
  candidate.label == existing.label
    && candidate.start == existing.start
    && longest_wins_label(&candidate.label)
}

fn regex_shape_contains_trigger_fragment(
  outer: &PipelineEntity,
  inner: &PipelineEntity,
) -> bool {
  outer.label == inner.label
    && outer.source == DetectionSource::Regex
    && inner.source == DetectionSource::Trigger
    && regex_shape_preferred_label(&outer.label)
    && regex_shape_covers_trigger_value(outer, inner)
}

/// Whether `outer` (a structured regex match) covers everything of value
/// that `inner` (a trigger match) captured, even when `inner` only
/// partially overlaps `outer` instead of fully containing it.
///
/// A trigger's padding can sweep in leading context and push its start
/// earlier than the regex match's start, while the trigger's own capture
/// cap truncates its end short of the real value (e.g. a phone number).
/// Requiring `outer` to always start at or before `inner` misses that
/// case: the regex starts later, inside the trigger's padded span, but
/// extends further right than the truncated trigger does. Without
/// recognizing that as coverage, the higher-priority truncated trigger
/// wins and the untruncated suffix leaks. So a partial, non-containing
/// overlap still counts as covered when `outer` reaches past `inner`'s
/// raw end — but only when the trigger prefix the regex leaves uncovered
/// is label padding, not value content (see
/// [`trigger_prefix_is_label_padding`]).
fn regex_shape_covers_trigger_value(
  outer: &PipelineEntity,
  inner: &PipelineEntity,
) -> bool {
  let trimmed_inner_end = comparable_trigger_fragment_end(inner);
  if outer.start <= inner.start {
    return outer.end >= trimmed_inner_end;
  }
  outer.end > inner.end
    && outer.end >= trimmed_inner_end
    && trigger_prefix_is_label_padding(inner, outer.start)
}

/// Whether the slice of `inner`'s captured text that a later-starting
/// regex match leaves uncovered (`inner.start..outer_start`) is label
/// padding ("Telefon: ") rather than value content. The regex-shape labels
/// are all numeric shapes, so any numeric character in that prefix means
/// the prefix carries part of the value itself (e.g. a country-code head
/// the regex shape did not match); dropping the trigger would then leave
/// those digits unredacted. A prefix that cannot be sliced on a char
/// boundary is treated as value content, keeping the trigger.
fn trigger_prefix_is_label_padding(
  inner: &PipelineEntity,
  outer_start: u32,
) -> bool {
  let prefix_len = usize::try_from(outer_start.saturating_sub(inner.start))
    .unwrap_or(usize::MAX);
  inner
    .text
    .get(..prefix_len)
    .is_some_and(|prefix| !prefix.chars().any(char::is_numeric))
}

fn comparable_trigger_fragment_end(entity: &PipelineEntity) -> u32 {
  let mut end = entity.end;
  let mut text = entity.text.as_str();
  while let Some((index, ch)) = text.char_indices().next_back() {
    if !is_trigger_fragment_trailing_trim(ch) {
      break;
    }
    end = end.saturating_sub(u32_char_len(ch));
    text = text.get(..index).unwrap_or_default();
  }
  end
}

const fn is_trigger_fragment_trailing_trim(ch: char) -> bool {
  matches!(
    ch,
    '.' | ',' | ';' | ':' | '!' | '?' | ' ' | '\t' | '\n' | '\r'
  )
}

fn u32_char_len(ch: char) -> u32 {
  u32::try_from(ch.len_utf8()).unwrap_or(u32::MAX)
}

fn regex_shape_preferred_label(label: &str) -> bool {
  is_identifier_label(label)
    || matches!(label, DATE_LABEL | DATE_OF_BIRTH_LABEL | "phone number")
}

fn person_regex_contains_name_fragment(
  outer: &PipelineEntity,
  inner: &PipelineEntity,
) -> bool {
  outer.label == crate::labels::PERSON_LABEL
    && inner.label == crate::labels::PERSON_LABEL
    && outer.source == DetectionSource::Regex
    && matches!(
      inner.source,
      DetectionSource::Trigger | DetectionSource::DenyList
    )
    && outer.start <= inner.start
    && outer.end >= inner.end
}

fn country_inside_person_or_org(
  country: &PipelineEntity,
  container: &PipelineEntity,
) -> bool {
  country.label == crate::labels::COUNTRY_LABEL
    && matches!(container.label.as_str(), "person" | "organization")
    && container.start <= country.start
    && container.end >= country.end
}

fn person_contains_nested_address(
  person: &PipelineEntity,
  address: &PipelineEntity,
) -> bool {
  person.label == crate::labels::PERSON_LABEL
    && address.label == crate::labels::ADDRESS_LABEL
    // Built-in deny-list address spans are the city-token source this rule is
    // designed for. Structured trigger, regex, context, and gazetteer spans
    // retain their normal source/score precedence.
    && address.source == DetectionSource::DenyList
    && !is_caller_owned(address)
    && person.start <= address.start
    && person.end >= address.end
}

fn address_contains_country(
  address: &PipelineEntity,
  country: &PipelineEntity,
) -> bool {
  address.label == crate::labels::ADDRESS_LABEL
    && country.label == crate::labels::COUNTRY_LABEL
    && address.start <= country.start
    && address.end >= country.end
}

fn longest_wins_label(label: &str) -> bool {
  matches!(
    label,
    DATE_LABEL
      | DATE_OF_BIRTH_LABEL
      | "monetary amount"
      | "phone number"
      | crate::labels::EMAIL_ADDRESS_LABEL
      | "url"
  )
}

fn precise_over_address(label: &str) -> bool {
  is_identifier_label(label)
    || matches!(
      label,
      "person"
        | DATE_LABEL
        | DATE_OF_BIRTH_LABEL
        | "phone number"
        | crate::labels::EMAIL_ADDRESS_LABEL
        | "monetary amount"
    )
}

fn person_preferred_over(label: &str) -> bool {
  matches!(label, "address" | "country" | "land parcel")
}

/// "č. p. 45" on its own, as the house-number labels read it: abbreviations
/// and a number, no name of a street or town.
fn is_labelled_house_number(entity: &PipelineEntity) -> bool {
  let text = entity.text.trim_end_matches([',', ';', ' ']);
  entity.source == DetectionSource::Trigger
    && text.chars().any(|ch| ch.is_ascii_digit())
    && !text.contains(['\n', ','])
    && text.split_whitespace().all(|word| {
      word.starts_with(|ch: char| ch.is_ascii_digit())
        || !word.starts_with(char::is_uppercase)
    })
}

fn is_bare_postal_code(text: &str) -> bool {
  let compact = text
    .trim_end_matches([',', ';', '.', ' '])
    .chars()
    .filter(|ch| !ch.is_whitespace() && *ch != '-' && *ch != '–')
    .collect::<String>();
  let len = compact.len();
  matches!(len, 5 | 8 | 9) && compact.chars().all(|ch| ch.is_ascii_digit())
}

#[cfg(test)]
mod tests {
  #![allow(clippy::expect_used, clippy::unwrap_used)]

  use std::fmt::Write;

  use proptest::prelude::*;
  use sha2::{Digest, Sha256};

  use super::*;

  use crate::labels::IDENTIFIER_LABELS;
  use crate::resolution::common::byte_len;

  #[test]
  fn every_identifier_keeps_its_shape_and_outranks_an_address() {
    for label in IDENTIFIER_LABELS {
      assert!(regex_shape_preferred_label(label), "{label}");
      assert!(precise_over_address(label), "{label}");
    }
  }

  #[test]
  fn an_address_goes_on_with_its_own_words_only() {
    const BEFORE: &str = "Lipová 28";
    for rest in [
      " 1",
      " 1.",
      ", 602 00 Lhota",
      " nad Labem",
      " č. p. 45, 602 00 Lhota",
      " náměstí 5",
      " - Lhota",
      "-střed",
      "/12",
      ". října 12",
      "\n602 00 Lhota",
      ", okres Lhota",
    ] {
      assert_eq!(address_tail_len(BEFORE, rest), rest.len(), "{rest:?}");
    }
    for rest in [
      "",
      ".",
      ". Smlouva",
      ". 12 kusů",
      ") Smlouva",
      " (Lhota) 5",
      "; Smlouva",
      ", zastoupená Janem",
      " zastoupená Janem",
      " a dále cena",
    ] {
      assert_eq!(address_tail_len(BEFORE, rest), 0, "{rest:?}");
    }
    for (kept, prose) in [
      (" Brno", ") Smlouva"),
      ("\nBrno", "; Smlouva"),
      (" Praha 1", ". Smlouva končí"),
      (", 602 00 Lhota", ". Smlouva"),
      (", Kpt. Jaroše 5", "!\nSmlouva"),
      (", třída 1. Máje 5", ") a dále"),
      (" Lhota (okres Brno)", "). Smlouva"),
      (", 602 00 Lhota", "“ Smlouva"),
      (" \"Lhota", "\" Smlouva"),
    ] {
      let rest = format!("{kept}{prose}");
      assert_eq!(address_tail_len(BEFORE, &rest), kept.len(), "{rest:?}");
    }
  }

  #[test]
  fn a_full_stop_behind_the_town_ends_the_address() {
    let clauses = [
      ". Článek 5, odst. 1 se nepoužije",
      ". Section 4, as amended, applies",
      ". Article 7, paragraph 2 applies",
      ". Artikel 3, Abs. 1 gilt",
      ". A, B",
    ];
    for (street, town) in [
      ("Lipová 5", ", 602 00 Lhota"),
      ("Lipová 5", ", 60200 Lhota nad Labem, ČR"),
      ("Lipová 5", "\n602 00 Praha 1"),
      ("12 Main Street", ", New York, NY 10001"),
      ("Lindenstraße 17", ", 10115 Berlin"),
      ("Lindenstraße 17", ", 1010 Wien"),
      ("ul. Lipowa 5", ", 00-001 Warszawa"),
    ] {
      for clause in clauses {
        let rest = format!("{town}{clause}");
        assert_eq!(address_tail_len(street, &rest), town.len(), "{rest:?}");
        let whole = format!("{street}{town}");
        assert_eq!(address_tail_len(&whole, clause), 0, "{whole:?}{clause:?}");
      }
    }
    for (before, rest) in [
      ("12345 Main", " Blvd. Suite 4, Springfield"),
      ("602 00 Lhota, nám", ". Prof. Nováka 5"),
    ] {
      assert_eq!(address_tail_len(before, rest), rest.len(), "{rest:?}");
    }
  }

  /// Two readings overlap: the first stops at the full stop of a shortened
  /// word, the second starts at the postal code or the number and reads on.
  #[test]
  fn a_shortened_word_behind_a_number_does_not_end_the_joined_address()
  -> Result<()> {
    for (street, shortened, name) in [
      ("Lindenstraße 5, ", "3100 St", ". Lhota"),
      ("Lindenstraße 5, ", "3100 St", ". Lhota 5"),
      ("Lindenstraße 5, ", "3100 ST", ". LHOTA"),
      ("Lindenstraße 5, ", "53757 St", ". Lhota"),
      ("12 Rue de Lhota, ", "93200 Ste", ". Lhota"),
      ("Via Lhota 1, ", "16038 S", ". Lhota Ligure"),
      ("Suite 5, ", "12345 Lhota Blvd", ". Suite 400, Springfield"),
      ("Apt 2, ", "1234 Lhota St", ". Springfield"),
      ("Apt 2, ", "1234 Lhota Blvd", ". Springfield"),
    ] {
      let address = format!("{street}{shortened}{name}");
      for prose in ["", ". Artikel 3, Abs. 1 gilt"] {
        let text = format!("{address}{prose}");
        let piece = |start: usize, end: usize, score: f64| {
          PipelineEntity::detected(
            u32::try_from(start).expect("fixture offset fits"),
            u32::try_from(end).expect("fixture offset fits"),
            crate::labels::ADDRESS_LABEL,
            text.get(start..end).expect("fixture offset fits"),
            score,
            DetectionSource::Regex,
          )
        };
        let near_end = street.len().saturating_add(shortened.len());
        for (near, far) in [(0.8, 0.95), (0.95, 0.8)] {
          let pieces = [
            piece(0, near_end, near),
            piece(street.len(), address.len(), far),
          ];
          let merged = merge_and_dedup_with_document(
            &pieces,
            &ResolutionDocument::new(&text),
          )?;
          assert_eq!(merged.len(), 1, "{text}");
          assert_eq!(
            merged.first().map(|entity| entity.text.as_str()),
            Some(address.as_str())
          );
        }
      }
    }
    Ok(())
  }

  #[test]
  fn a_town_with_a_shortened_word_ends_its_sentence() {
    for town in [
      ", 3100 St. Lhota",
      ", 53757 St. Lhota",
      ", 93200 Ste. Lhota",
      ", 16038 S. Lhota",
      ", 602 00 (Lhota)",
    ] {
      for clause in [". Artikel 3, Abs. 1 gilt", ". Section 4, as amended"] {
        let rest = format!("{town}{clause}");
        assert_eq!(address_tail_len("Lipová 5", &rest), town.len(), "{rest:?}");
      }
    }
  }

  #[test]
  fn an_abbreviation_does_not_end_the_address() {
    for (before, rest) in [
      ("Lipová 1, nám", ". Prof. Nováka 5, 602 00 Lhota"),
      ("nám. Prof", ". Nováka 5"),
      ("500 Park Avenue Bldg", ". B, Springfield, NY 10001"),
      ("12 Blvd", ". Saint Michel, 75005 Paris"),
      ("123 Main", " Blvd. Suite 4, Springfield"),
    ] {
      assert_eq!(address_tail_len(before, rest), rest.len(), "{rest:?}");
    }
    for (kept, prose) in [
      (", Springfield, NY", ". The lease ends"),
      (", 602 00 Lhota, ČR", ". Smlouva končí"),
      (", 602 00 Lhota", ". Smlouva 5/2024, dále"),
      (", 602 00 Lhota", ". Smlouva 5 končí"),
    ] {
      let rest = format!("{kept}{prose}");
      assert_eq!(address_tail_len("Lipová 28", &rest), kept.len(), "{rest:?}");
    }
  }

  #[test]
  fn a_town_in_brackets_belongs_to_its_postal_code() {
    const TOWN: &str = " (Brandýs n. Labem)";
    let tail = |before: &str| address_tail_len(before, TOWN);
    assert_eq!(tail("Lipová 28, 602 00"), TOWN.len());
    assert_eq!(tail("Lipová 28"), 0);
    assert_eq!(address_tail_len("Lipová 28, 602 00", " (dále jen A)"), 0);
  }

  #[test]
  fn a_shortened_unit_takes_its_number_along() {
    for rest in [". 5", ". 12b", ". PH-1", ". 5, 602 00 Lhota"] {
      assert_eq!(address_tail_len("Lipová 12 Apt", rest), rest.len());
    }
    for (before, rest) in [
      ("Lipová 12, Brno", ". 5"),
      ("Lipová 12, Aš", ". 12 kusů"),
      ("Lipová 12", ". 5"),
      ("Lipová 12 Apt", ".\n5"),
      ("Lipová 12 Apt", ". Smlouva"),
    ] {
      assert_eq!(address_tail_len(before, rest), 0, "{before}{rest}");
    }
  }

  /// Whichever detector read past the end of the address, and in whichever
  /// order the two readings arrive, the prose stays outside.
  #[test]
  fn a_joined_address_ends_with_its_sentence() -> Result<()> {
    const NEAR: &str = "Lipová 12, 602 00 Lhota";
    for prose in [
      ". Smlouva",
      ") Smlouva",
      "“ Smlouva",
      "\nzastoupená Janem",
      ", zastoupená Janem",
    ] {
      let text = format!("{NEAR}{prose}");
      let piece = |value: &str, score: f64, source| {
        PipelineEntity::detected(
          0,
          byte_len(value),
          crate::labels::ADDRESS_LABEL,
          value,
          score,
          source,
        )
      };
      for (near, far) in [(0.8, 0.95), (0.95, 0.8)] {
        let near = piece(NEAR, near, DetectionSource::Regex);
        let far = piece(&text, far, DetectionSource::Trigger);
        for order in [[near.clone(), far.clone()], [far, near]] {
          let merged = merge_and_dedup_with_document(
            &order,
            &ResolutionDocument::new(&text),
          )?;
          assert_eq!(merged.len(), 1);
          assert_eq!(
            merged.first().map(|entity| entity.text.as_str()),
            Some(NEAR)
          );
        }
      }
    }
    Ok(())
  }

  /// A labelled house number or a postal code is a part of the address around
  /// it, whichever detector read it.
  #[test]
  fn an_address_wins_over_the_number_inside_it() -> Result<()> {
    for (text, inner) in [
      ("Lhota č. p. 45, 678 01 Brno", "č. p. 45,"),
      ("Lhota č. p. 45, 678 01 Brno", "678 01"),
      ("Lhota čp. 45", "čp. 45"),
    ] {
      let start = text.find(inner).expect("the fixture holds the number");
      let outer = PipelineEntity::detected(
        0,
        byte_len(text),
        crate::labels::ADDRESS_LABEL,
        text,
        0.8,
        DetectionSource::Regex,
      );
      let number = PipelineEntity::detected(
        u32::try_from(start).expect("fixture offset fits"),
        u32::try_from(start.saturating_add(inner.len()))
          .expect("fixture offset fits"),
        crate::labels::ADDRESS_LABEL,
        inner,
        0.95,
        DetectionSource::Trigger,
      );
      for order in [[outer.clone(), number.clone()], [number, outer.clone()]] {
        let merged = merge_and_dedup_with_document(
          &order,
          &ResolutionDocument::new(text),
        )?;
        assert_eq!(merged.len(), 1);
        assert_eq!(merged.first().map(|entity| entity.end), Some(outer.end));
      }
    }
    Ok(())
  }

  #[test]
  fn partial_and_custom_dates_do_not_shorten_birth_triggers() {
    for (candidate, detail, text) in [
      ("14 August", None, "14 August 1992"),
      ("August 1992", None, "August 1992 continued"),
      (
        "14/08/1992",
        Some(SourceDetail::CustomRegex),
        "14/08/1992 continued",
      ),
      ("14/08/1992", None, "14/08/1992-01"),
    ] {
      let mut date = PipelineEntity::detected(
        0,
        byte_len(candidate),
        crate::labels::DATE_LABEL,
        candidate,
        1.0,
        DetectionSource::Regex,
      );
      date.source_detail = detail;
      let trigger = PipelineEntity::detected(
        0,
        byte_len(text),
        crate::labels::DATE_OF_BIRTH_LABEL,
        text,
        0.9,
        DetectionSource::Trigger,
      );
      let mut group = [trigger, date];
      let expected = group.clone();
      align_birth_date_end(&mut group, &ResolutionDocument::new(text));
      assert_eq!(group, expected);
    }
  }

  #[test]
  fn trigger_wins_equal_organization_spans_in_both_orders() -> Result<()> {
    let text = "Example Agency";
    let document = ResolutionDocument::new(text);
    let end = u32::try_from(text.len()).expect("fixture length fits");
    let detection = |score, source| {
      PipelineEntity::detected(0, end, "organization", text, score, source)
    };
    let trigger = detection(0.8, DetectionSource::Trigger);
    let dictionary = detection(1.0, DetectionSource::DenyList);
    for pair in [
      [trigger.clone(), dictionary.clone()],
      [dictionary, trigger.clone()],
    ] {
      let merged = merge_and_dedup_with_document(&pair, &document)?;
      assert_eq!(merged.as_slice(), std::slice::from_ref(&trigger));
    }
    Ok(())
  }

  #[test]
  fn document_merge_filters_punctuation_only_detector_text() -> Result<()> {
    let source_text = "..........\tExample suffix";
    let entity = PipelineEntity::detected(
      0,
      u32::try_from(source_text.len()).unwrap_or(u32::MAX),
      "address",
      "..........",
      0.9,
      DetectionSource::Regex,
    );
    let document = ResolutionDocument::new(source_text);

    let merged = merge_and_dedup_with_document(&[entity], &document)?;

    assert_eq!(merged, Vec::<PipelineEntity>::new());
    Ok(())
  }

  #[test]
  fn document_merge_uses_utf8_source_span_after_display_collapse() -> Result<()>
  {
    let source_text = "0 \t \t č. p";
    let source_end = u32::try_from(source_text.len()).unwrap_or(u32::MAX);
    let entity = PipelineEntity::detected(
      0,
      source_end,
      "address",
      "0 č. p",
      0.9,
      DetectionSource::Trigger,
    );
    let document = ResolutionDocument::new(source_text);

    let merged = merge_and_dedup_with_document(&[entity], &document)?;

    assert_eq!(merged.len(), 1);
    assert_eq!(merged.first().map(|item| item.start), Some(0));
    assert_eq!(merged.first().map(|item| item.end), Some(source_end));
    assert_eq!(
      merged.first().map(|item| item.text.as_str()),
      Some("0 č. p")
    );
    Ok(())
  }

  proptest! {
    #[test]
    fn document_merge_covers_structured_overlap_with_value_at_both_ends(
      leading in "[0-9]{1,6}",
      shared in "[0-9]{1,6}",
      trailing in "[0-9]{1,6}",
      prefix in prop::sample::select(vec!["", "◆ "]),
    ) {
      let text = format!("{prefix}{leading}{shared}{trailing}.");
      let start = byte_len(prefix);
      let end = byte_len(&text).saturating_sub(1);
      let regex_start = start.saturating_add(byte_len(&leading));
      let trigger_end = regex_start.saturating_add(byte_len(&shared));
      let trigger = PipelineEntity::detected(
        start,
        trigger_end,
        crate::labels::PHONE_NUMBER_LABEL,
        format!("{leading}{shared}"),
        0.95,
        DetectionSource::Trigger,
      );
      let regex = PipelineEntity::detected(
        regex_start,
        end,
        crate::labels::PHONE_NUMBER_LABEL,
        format!("{shared}{trailing}"),
        0.9,
        DetectionSource::Regex,
      );
      let document = ResolutionDocument::new(&text);
      let merged = merge_and_dedup_with_document(&[trigger, regex], &document)
        .map_err(|error| TestCaseError::fail(error.to_string()))?;
      prop_assert_eq!(
        merged.first().map(|entity| (entity.start, entity.end, entity.source)),
        Some((start, end, DetectionSource::Trigger)),
      );
    }
  }

  fn legacy_merge_and_dedup(
    entities: &[PipelineEntity],
  ) -> Vec<PipelineEntity> {
    if entities.is_empty() {
      return Vec::new();
    }

    let mut sorted = entities.to_vec();
    sorted.sort_by_key(|entity| entity.start);
    let Some(first) = sorted.first() else {
      return Vec::new();
    };
    let mut merged = vec![first.clone()];

    for entity in sorted.into_iter().skip(1) {
      let overlaps = merged
        .iter()
        .enumerate()
        .filter_map(|(index, existing)| {
          (existing.end > entity.start && existing.start < entity.end)
            .then_some(index)
        })
        .collect::<Vec<_>>();
      if overlaps.is_empty() {
        merged.push(entity);
        continue;
      }

      let has_partial_overlap = overlaps.iter().any(|index| {
        merged.get(*index).is_some_and(|existing| {
          existing.start != entity.start || existing.end != entity.end
        })
      });
      if !has_partial_overlap {
        let same_label_index = overlaps.iter().find_map(|index| {
          merged
            .get(*index)
            .is_some_and(|existing| existing.label == entity.label)
            .then_some(*index)
        });
        let Some(index) = same_label_index else {
          merged.push(entity);
          merged.sort_by_key(|entry| entry.start);
          continue;
        };
        if let Some(slot) = merged.get_mut(index) {
          let supported = entity.is_corroborated() || slot.is_corroborated();
          if should_replace(&entity, slot) {
            *slot = entity;
          }
          slot.corroborated |= supported && !slot.is_corroborated();
        }
        continue;
      }

      let replaces_all = overlaps.iter().all(|index| {
        merged
          .get(*index)
          .is_some_and(|existing| should_replace(&entity, existing))
      });
      if !replaces_all {
        continue;
      }
      let Some(insert_at) = overlaps.first().copied() else {
        continue;
      };
      for index in overlaps.iter().rev() {
        merged.remove(*index);
      }
      merged.insert(insert_at, entity);
    }

    let merged = retain_sanitizable_entities(merged);
    resolve_same_span_label_conflicts(&merged)
  }

  fn source_strategy() -> impl Strategy<Value = DetectionSource> {
    prop_oneof![
      Just(DetectionSource::Caller),
      Just(DetectionSource::Trigger),
      Just(DetectionSource::Regex),
      Just(DetectionSource::DenyList),
      Just(DetectionSource::LegalForm),
      Just(DetectionSource::Gazetteer),
      Just(DetectionSource::Country),
      Just(DetectionSource::Ner),
      Just(DetectionSource::Coreference),
    ]
  }

  fn entity_strategy() -> impl Strategy<Value = PipelineEntity> {
    (
      0_u32..48,
      0_u32..48,
      prop::sample::select(vec![
        "person",
        "address",
        "country",
        DATE_LABEL,
        "phone number",
        "organization",
      ]),
      prop::sample::select(vec![0.1_f64, 0.5, 0.9, 1.0]),
      source_strategy(),
      prop::option::of(prop::sample::select(vec![
        SourceDetail::CustomDenyList,
        SourceDetail::CustomRegex,
        SourceDetail::GazetteerExtension,
        SourceDetail::AddressContext,
      ])),
    )
      .prop_map(|(start, end, label, score, source, source_detail)| {
        let mut entity = PipelineEntity::detected(
          start,
          end,
          label,
          "x".repeat(
            usize::try_from(end.saturating_sub(start)).unwrap_or_default(),
          ),
          score,
          source,
        );
        entity.source_detail = source_detail;
        entity
      })
  }

  proptest! {
    #[test]
    fn frontier_merge_matches_legacy_resolution(
      entities in prop::collection::vec(entity_strategy(), 0..96),
    ) {
      prop_assert_eq!(
        merge_and_dedup(&entities),
        legacy_merge_and_dedup(&entities),
      );
    }
  }

  fn disjoint_entities(count: usize) -> Vec<PipelineEntity> {
    (0..count)
      .map(|index| {
        let start = u32::try_from(index.saturating_mul(3)).unwrap_or(u32::MAX);
        PipelineEntity::detected(
          start,
          start.saturating_add(1),
          "person",
          "x",
          0.9,
          DetectionSource::Regex,
        )
      })
      .collect()
  }

  fn frontier_candidate_checks(entities: &[PipelineEntity]) -> usize {
    merge_frontier(entities, None)
      .map_or(0, |frontier| frontier.candidate_checks.get())
  }

  fn frontier_index_updates(entities: &[PipelineEntity]) -> usize {
    merge_frontier(entities, None)
      .map_or(0, |frontier| frontier.index_updates.get())
  }

  fn dense_same_span_entities(groups: usize) -> Vec<PipelineEntity> {
    const LABELS: [&str; 3] = ["person", "address", "organization"];
    let mut entities = Vec::with_capacity(groups.saturating_mul(LABELS.len()));
    for group in 0..groups {
      let start = u32::try_from(group.saturating_mul(2)).unwrap_or(u32::MAX);
      for label in LABELS {
        entities.push(PipelineEntity::detected(
          start,
          start.saturating_add(1),
          label,
          "x",
          0.9,
          DetectionSource::Regex,
        ));
      }
    }
    entities
  }

  fn output_digest(entities: &[PipelineEntity]) -> String {
    let mut digest = Sha256::new();
    for entity in entities {
      digest.update(format!("{entity:?}\n"));
    }
    let digest = digest.finalize();
    let mut encoded = String::with_capacity(digest.len().saturating_mul(2));
    for byte in digest {
      write!(&mut encoded, "{byte:02x}").expect("write to string");
    }
    encoded
  }

  #[test]
  #[ignore = "release-mode scaling regression check"]
  fn disjoint_resolution_merge_scales_with_candidate_count() {
    const SMALL_COUNT: usize = 4_096;
    const LARGE_COUNT: usize = 0x4000;
    let small = disjoint_entities(SMALL_COUNT);
    let large = disjoint_entities(LARGE_COUNT);

    let small_checks = frontier_candidate_checks(&small);
    let large_checks = frontier_candidate_checks(&large);
    assert_eq!(small_checks, 0);
    assert_eq!(large_checks, 0);

    let started = web_time::Instant::now();
    let resolved = merge_and_dedup(&large);
    let elapsed = started.elapsed();
    assert_eq!(resolved.len(), LARGE_COUNT);
    assert!(resolved.windows(2).all(|pair| {
      pair
        .first()
        .zip(pair.get(1))
        .is_some_and(|(left, right)| left.end < right.start)
    }));
    assert_eq!(
      output_digest(&resolved),
      "54a42554aa0ae252f22661c137dab924775ef545f0b231b09cb3c414021af06a",
    );
    std::hint::black_box(elapsed);
  }

  #[test]
  fn dense_same_span_conflicts_have_linear_index_work() {
    const SMALL_GROUPS: usize = 1_024;
    const LARGE_GROUPS: usize = 4_096;
    let small = dense_same_span_entities(SMALL_GROUPS);
    let large = dense_same_span_entities(LARGE_GROUPS);

    let small_updates = frontier_index_updates(&small);
    let large_updates = frontier_index_updates(&large);
    assert_eq!(small_updates, small.len());
    assert_eq!(large_updates, large.len());
    assert_eq!(large_updates, small_updates.saturating_mul(4));
    assert_eq!(merge_and_dedup(&small), legacy_merge_and_dedup(&small));

    let resolved = merge_and_dedup(&large);
    assert_eq!(resolved.len(), LARGE_GROUPS.saturating_mul(2));
    assert!(resolved.windows(2).all(|pair| {
      pair
        .first()
        .zip(pair.get(1))
        .is_some_and(|(left, right)| left.start <= right.start)
    }));
  }

  #[test]
  fn exact_span_conflict_repairs_legacy_order_after_partial_replacement() {
    let entity = |start, end, label, source| {
      PipelineEntity::detected(
        start,
        end,
        label,
        "x".repeat(usize::try_from(end.saturating_sub(start)).unwrap_or(0)),
        0.1,
        source,
      )
    };
    let entities = vec![
      entity(37, 45, "person", DetectionSource::Caller),
      entity(5, 16, "person", DetectionSource::Caller),
      entity(15, 26, "person", DetectionSource::Trigger),
      entity(37, 45, "address", DetectionSource::Caller),
      entity(5, 0, "person", DetectionSource::Caller),
    ];

    assert_eq!(
      merge_and_dedup(&entities),
      legacy_merge_and_dedup(&entities)
    );
  }
}
