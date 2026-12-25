use crate::types::{Error, Result};

pub(crate) struct ByteOffsets<'a> {
  text: &'a str,
}

impl<'a> ByteOffsets<'a> {
  pub(crate) const fn new(text: &'a str) -> Self {
    Self { text }
  }

  pub(crate) fn len(&self) -> Result<u32> {
    u32::try_from(self.text.len())
      .map_err(|_| Error::ByteOffsetOutOfBounds { offset: u32::MAX })
  }

  pub(crate) fn validate_offset(&self, offset: u32) -> Result<usize> {
    let index = usize::try_from(offset)
      .map_err(|_| Error::ByteOffsetOutOfBounds { offset })?;
    if index > self.text.len() {
      return Err(Error::ByteOffsetOutOfBounds { offset });
    }
    if !self.text.is_char_boundary(index) {
      return Err(Error::ByteOffsetInsideCodepoint { offset });
    }
    Ok(index)
  }

  pub(crate) fn floor_offset(&self, offset: u32) -> Result<u32> {
    let mut index = usize::try_from(offset)
      .map_err(|_| Error::ByteOffsetOutOfBounds { offset })?;
    if index > self.text.len() {
      index = self.text.len();
    }
    while index > 0 && !self.text.is_char_boundary(index) {
      index = index.saturating_sub(1);
    }
    u32::try_from(index)
      .map_err(|_| Error::ByteOffsetOutOfBounds { offset: u32::MAX })
  }

  pub(crate) fn slice(&self, start: u32, end: u32) -> Result<String> {
    Ok(self.slice_ref(start, end)?.to_owned())
  }

  pub(crate) fn slice_ref(&self, start: u32, end: u32) -> Result<&'a str> {
    if start > end {
      return Err(Error::InvalidSpan { start, end });
    }

    let start_byte = self.validate_offset(start)?;
    let end_byte = self.validate_offset(end)?;

    self
      .text
      .get(start_byte..end_byte)
      .ok_or(Error::InvalidSpan { start, end })
  }

  pub(crate) fn utf16_units_between(
    &self,
    start: u32,
    end: u32,
  ) -> Result<u32> {
    if start > end {
      return Err(Error::InvalidSpan { start, end });
    }

    let start_byte = self.validate_offset(start)?;
    let end_byte = self.validate_offset(end)?;
    let units = self
      .text
      .get(start_byte..end_byte)
      .ok_or(Error::InvalidSpan { start, end })?
      .chars()
      .map(char::len_utf16)
      .sum::<usize>();
    u32::try_from(units)
      .map_err(|_| Error::ByteOffsetOutOfBounds { offset: u32::MAX })
  }

  pub(crate) fn offset_after_utf16_units(
    &self,
    start: u32,
    max_units: u32,
  ) -> Result<u32> {
    let start_byte = self.validate_offset(start)?;
    let mut units = 0_u32;
    let tail = self.text.get(start_byte..).ok_or(Error::InvalidSpan {
      start,
      end: self.len()?,
    })?;
    for (relative, ch) in tail.char_indices() {
      let width = u32::try_from(ch.len_utf16()).unwrap_or(u32::MAX);
      if units.saturating_add(width) > max_units {
        let offset = start_byte.saturating_add(relative);
        return u32::try_from(offset)
          .map_err(|_| Error::ByteOffsetOutOfBounds { offset: u32::MAX });
      }
      units = units.saturating_add(width);
    }
    self.len()
  }

  pub(crate) fn offset_before_utf16_units(
    &self,
    end: u32,
    max_units: u32,
  ) -> Result<u32> {
    let end_byte = self.validate_offset(end)?;
    let prefix = self
      .text
      .get(..end_byte)
      .ok_or(Error::InvalidSpan { start: 0, end })?;
    let mut units = 0_u32;
    for (byte, ch) in prefix.char_indices().rev() {
      let width = u32::try_from(ch.len_utf16()).unwrap_or(u32::MAX);
      if units.saturating_add(width) > max_units {
        let offset = byte.saturating_add(ch.len_utf8());
        return u32::try_from(offset)
          .map_err(|_| Error::ByteOffsetOutOfBounds { offset: u32::MAX });
      }
      units = units.saturating_add(width);
    }
    Ok(0)
  }
}

const UTF16_CHUNK_BYTES: usize = 128;

/// Converts between byte offsets and UTF-16 offsets of one text. Only the
/// total at every chunk start is stored; the rest is counted on demand.
pub(crate) struct Utf16Offsets<'a> {
  text: &'a str,
  /// UTF-16 units of all characters that start before each chunk.
  chunk_units: Vec<u32>,
}

impl<'a> Utf16Offsets<'a> {
  pub(crate) fn new(text: &'a str) -> Result<Self> {
    let chunks = text.as_bytes().chunks(UTF16_CHUNK_BYTES);
    let mut chunk_units = Vec::with_capacity(chunks.len());
    let mut units = 0_u32;
    for chunk in chunks {
      chunk_units.push(units);
      units = units
        .checked_add(utf16_units_starting_in(chunk)?)
        .ok_or(Error::ByteOffsetOutOfBounds { offset: u32::MAX })?;
    }
    Ok(Self { text, chunk_units })
  }

  pub(crate) fn units_at(&self, offset: u32) -> Result<u32> {
    let byte = ByteOffsets::new(self.text).validate_offset(offset)?;
    let last_chunk = self.chunk_units.len().saturating_sub(1);
    let chunk = byte.div_euclid(UTF16_CHUNK_BYTES).min(last_chunk);
    let chunk_start = chunk.saturating_mul(UTF16_CHUNK_BYTES);
    let units = self.chunk_units.get(chunk).copied().unwrap_or(0);
    let rest = self
      .text
      .as_bytes()
      .get(chunk_start..byte)
      .ok_or(Error::ByteOffsetOutOfBounds { offset })?;
    Ok(units.saturating_add(utf16_units_starting_in(rest)?))
  }

  pub(crate) fn units_between(&self, start: u32, end: u32) -> Result<u32> {
    if start > end {
      return Err(Error::InvalidSpan { start, end });
    }
    let start_units = self.units_at(start)?;
    Ok(self.units_at(end)?.saturating_sub(start_units))
  }

  /// The first character boundary at most `units` before `offset`.
  pub(crate) fn offset_before(&self, offset: u32, units: u32) -> Result<u32> {
    let target = self.units_at(offset)?.saturating_sub(units);
    to_offset(self.first_boundary_from(target).0)
  }

  /// The last character boundary at most `units` after `offset`.
  pub(crate) fn offset_after(&self, offset: u32, units: u32) -> Result<u32> {
    let target = self.units_at(offset)?.saturating_add(units);
    let (byte, found) = self.first_boundary_from(target);
    if found <= target {
      return to_offset(byte);
    }
    let previous = self
      .text
      .get(..byte)
      .and_then(|head| head.char_indices().next_back())
      .map_or(0, |(start, _)| start);
    to_offset(previous)
  }

  /// The first boundary with at least `target` units before it, or the end of
  /// the text, together with its UTF-16 offset.
  fn first_boundary_from(&self, target: u32) -> (usize, u32) {
    let chunk = self
      .chunk_units
      .partition_point(|units| *units < target)
      .saturating_sub(1);
    let mut units = self.chunk_units.get(chunk).copied().unwrap_or(0);
    let chunk_start = chunk.saturating_mul(UTF16_CHUNK_BYTES);
    let start = self.text.ceil_char_boundary(chunk_start);
    let tail = self.text.get(start..).unwrap_or_default();
    for (relative, ch) in tail.char_indices() {
      if units >= target {
        return (start.saturating_add(relative), units);
      }
      units = units.saturating_add(if ch.len_utf16() == 2 { 2 } else { 1 });
    }
    (self.text.len(), units)
  }
}

/// UTF-16 units of the characters whose first byte lies in `bytes`.
fn utf16_units_starting_in(bytes: &[u8]) -> Result<u32> {
  let units = bytes
    .iter()
    .map(|byte| {
      usize::from(byte & 0xC0 != 0x80)
        .saturating_add(usize::from(*byte >= 0xF0))
    })
    .sum::<usize>();
  to_offset(units)
}

fn to_offset(value: usize) -> Result<u32> {
  u32::try_from(value)
    .map_err(|_| Error::ByteOffsetOutOfBounds { offset: u32::MAX })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
  use proptest::prelude::*;
  use proptest::sample::Index;

  use super::*;

  proptest! {
    #[test]
    fn utf16_offsets_match_a_scan_over_every_character(
      text in "[aé語😀]{0,300}",
      picks in proptest::collection::vec((any::<Index>(), 0_u32..400), 1..16),
    ) {
      let mut boundaries = Vec::new();
      let mut total = 0_u32;
      for (byte, ch) in text.char_indices() {
        boundaries.push((to_offset(byte).unwrap(), total));
        total = total.saturating_add(to_offset(ch.len_utf16()).unwrap());
      }
      boundaries.push((to_offset(text.len()).unwrap(), total));
      let index = Utf16Offsets::new(&text).unwrap();

      for (pick, window) in picks {
        let (offset, units) = *pick.get(&boundaries);
        prop_assert_eq!(index.units_at(offset).unwrap(), units);
        let before = boundaries
          .iter()
          .find(|(_, at)| *at >= units.saturating_sub(window))
          .unwrap();
        prop_assert_eq!(index.offset_before(offset, window).unwrap(), before.0);
        let after = boundaries
          .iter()
          .rfind(|(_, at)| *at <= units.saturating_add(window))
          .unwrap();
        prop_assert_eq!(index.offset_after(offset, window).unwrap(), after.0);
      }
    }
  }

  #[test]
  fn utf16_offsets_reject_offsets_outside_character_boundaries() {
    let index = Utf16Offsets::new("é").unwrap();
    assert_eq!(
      index.units_at(1),
      Err(Error::ByteOffsetInsideCodepoint { offset: 1 })
    );
    assert_eq!(
      index.units_at(3),
      Err(Error::ByteOffsetOutOfBounds { offset: 3 })
    );
  }
}
