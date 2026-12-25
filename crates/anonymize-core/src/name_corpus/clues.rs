//! Names the dictionaries do not hold, found by adding up clues.
//!
//! A candidate is a short run of capitalized words. Each clue that holds adds
//! its weight from `person-clues.json`, and a candidate that reaches the
//! threshold is a name. The surnames found that way, and those the deny list
//! found, then count as a clue of their own for the rest of the document, in
//! every case form.

use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};
use std::iter;
use std::ops::Range;

use super::{
  HIGH_CONFIDENCE_NAME_SCORE, PreparedNameCorpusData, WordSegment,
  is_all_upper, is_sentence_start, lower_string_set, segmented_word_texts,
  starts_uppercase, title_case_simple, usize_to_u32,
};
use crate::declension::{expand_surname, expand_surname_family};
use crate::labels::{ADDRESS_LABEL, PERSON_LABEL};
use crate::resolution::{DetectionSource, PipelineEntity};
use crate::types::Result;

/// Names that must be sure before a list vouches for its other members.
const MIN_SURE_LIST_NAMES: usize = 2;
const MAX_LIST_JOINT_BYTES: usize = 24;
/// "ml.", "st.", "jun."
const MAX_GENERATION_BYTES: usize = 4;
/// Shortest name the clues may announce: one word alone is too ambiguous.
const MIN_NAME_WORDS: usize = 2;
/// Longest name, in words, and longest gap between two of them.
const MAX_NAME_WORDS: usize = 4;
const MAX_WORD_GAP: usize = 4;
/// Words that may stand between a label and the name it announces.
const MAX_CONNECTORS: usize = 3;
const MAX_POST_NOMINAL_WORDS: usize = 4;
/// Lines between a name and the label before it or the data after it.
const MAX_CLUE_LINES: usize = 3;
/// A line shorter than this ends on purpose, not because the text wrapped.
const MIN_WRAPPED_LINE_BYTES: usize = 40;
const MAX_HOUSE_NUMBER_DIGITS: usize = 4;
/// Letters two forms of one surname always share.
const FAMILY_PREFIX_CHARS: usize = 3;
/// Longest part of a surname its forms do not share (`-kovými` of `Čapek`).
const MAX_ENDING_CHARS: usize = 6;
/// Bytes after a candidate that can hold a legal form or a degree.
const SUFFIX_WINDOW_CHARS: usize = 24;

/// Points each clue adds to (or takes from) a candidate name.
#[derive(
  Clone,
  Copy,
  Debug,
  Default,
  Eq,
  PartialEq,
  serde::Deserialize,
  serde::Serialize,
)]
pub struct PersonClueWeights {
  /// Two or more capitalized words stand together.
  pub capitalized_pair: i32,
  /// A word is a known given name.
  pub first_name: i32,
  /// A word is a known surname, or a known name in another case.
  pub surname: i32,
  /// The first or last word ends like a surname.
  pub surname_ending: i32,
  /// A title stands before the name, or a degree after it.
  pub title: i32,
  /// A label that announces a person stands before the name.
  pub person_label: i32,
  /// A label that announces a person or an organization stands before it.
  pub party_label: i32,
  /// Birth date, birth number or residence follows the name.
  pub personal_data: i32,
  /// The document already named somebody with this surname.
  pub introduced: i32,
  /// The name stands in a list with two or more names that are sure.
  pub listed: i32,
  /// Per word that is no name: listed, or written in lower case elsewhere in
  /// the document.
  pub common_word: i32,
  /// An introduced surname stands next to another capitalized word.
  pub capitalized_neighbor: i32,
  pub sentence_start: i32,
  pub all_caps: i32,
  /// The name continues on the next line.
  pub line_break: i32,
  /// A street, municipality or house number stands next to the words.
  pub place: i32,
  /// A legal form follows the words.
  pub legal_form: i32,
}

/// Weights and words that decide whether capitalized words name a person.
#[derive(
  Clone, Debug, Default, Eq, PartialEq, serde::Deserialize, serde::Serialize,
)]
pub struct PersonClueData {
  pub threshold: i32,
  pub weights: PersonClueWeights,
  pub person_labels: Vec<String>,
  pub party_labels: Vec<String>,
  pub connectors: Vec<String>,
  pub personal_data: Vec<String>,
  pub surname_endings: Vec<String>,
  pub common_endings: Vec<String>,
  pub common_words: Vec<String>,
  pub places: Vec<String>,
  pub list_words: Vec<String>,
  pub post_nominals: Vec<String>,
  pub legal_forms: Vec<String>,
}

impl PersonClueData {
  pub(crate) fn word_count(&self) -> usize {
    [
      &self.person_labels,
      &self.party_labels,
      &self.connectors,
      &self.personal_data,
      &self.surname_endings,
      &self.common_endings,
      &self.common_words,
      &self.places,
      &self.list_words,
      &self.post_nominals,
      &self.legal_forms,
    ]
    .into_iter()
    .fold(0, |total, list| total.saturating_add(list.len()))
  }
}

#[derive(Clone, Debug)]
pub(super) struct PreparedPersonClues {
  threshold: i32,
  weights: PersonClueWeights,
  person_labels: Phrases,
  party_labels: Phrases,
  connectors: HashSet<String>,
  personal_data: Phrases,
  surname_endings: Vec<String>,
  common_endings: Vec<String>,
  common_words: HashSet<String>,
  places: Phrases,
  list_words: HashSet<String>,
  post_nominal_words: HashSet<String>,
  post_nominals: Suffixes,
  legal_forms: Suffixes,
}

impl PreparedPersonClues {
  pub(super) fn new(data: PersonClueData) -> Self {
    Self {
      threshold: data.threshold,
      weights: data.weights,
      person_labels: Phrases::read_backwards(&data.person_labels),
      party_labels: Phrases::read_backwards(&data.party_labels),
      connectors: lower_string_set(data.connectors),
      personal_data: Phrases::read_forwards(&data.personal_data),
      surname_endings: data.surname_endings,
      common_endings: data.common_endings,
      common_words: lower_string_set(data.common_words),
      places: Phrases::read_backwards(&data.places),
      list_words: lower_string_set(data.list_words),
      post_nominal_words: data
        .post_nominals
        .iter()
        .flat_map(|value| segmented_word_texts(value))
        .map(str::to_lowercase)
        .collect(),
      post_nominals: Suffixes::new(&data.post_nominals),
      legal_forms: Suffixes::new(&data.legal_forms),
    }
  }
}

/// Phrases indexed by the word next to the name, with their other words in
/// reading direction away from it.
#[derive(Clone, Debug)]
struct Phrases(HashMap<String, Vec<Vec<String>>>);

impl Phrases {
  fn read_backwards(phrases: &[String]) -> Self {
    Self::index(phrases, str::to_lowercase, |words| words.reverse())
  }

  fn read_forwards(phrases: &[String]) -> Self {
    Self::index(phrases, str::to_lowercase, |_| ())
  }

  fn index(
    phrases: &[String],
    case: fn(&str) -> String,
    order: fn(&mut Vec<String>),
  ) -> Self {
    let mut index: HashMap<String, Vec<Vec<String>>> = HashMap::new();
    for phrase in phrases {
      let mut words: Vec<String> =
        segmented_word_texts(phrase).map(case).collect();
      order(&mut words);
      let mut words = words.into_iter();
      if let Some(key) = words.next() {
        index.entry(key).or_default().push(words.collect());
      }
    }
    Self(index)
  }

  /// Whether the lower-case word is a phrase of its own.
  fn contain_word(&self, lower: &str) -> bool {
    self
      .0
      .get(lower)
      .is_some_and(|rests| rests.iter().any(Vec::is_empty))
  }

  /// Whether the words, taken in reading direction, begin with a phrase.
  fn matches<'a>(&self, words: impl Iterator<Item = &'a str>) -> bool {
    self.begins(words.map(str::to_lowercase))
  }

  /// [`Self::matches`] for words whose case matters (`SE`, not `se`).
  fn matches_as_written<'a>(
    &self,
    words: impl Iterator<Item = &'a str>,
  ) -> bool {
    self.begins(words.map(str::to_owned))
  }

  fn begins(&self, mut words: impl Iterator<Item = String>) -> bool {
    let Some(rests) = words.next().and_then(|key| self.0.get(&key)) else {
      return false;
    };
    let longest = rests.iter().map(Vec::len).max().unwrap_or(0);
    let following: Vec<String> = words.take(longest).collect();
    rests.iter().any(|rest| following.starts_with(rest))
  }
}

/// Legal forms or degrees as they are written after a name.
#[derive(Clone, Debug)]
struct Suffixes {
  /// `s.r.o.`, `Ph.D.`: compared with spaces removed.
  dotted: Vec<String>,
  /// `SE`, `MBA`, `státní podnik`: compared word by word.
  plain: Phrases,
}

impl Suffixes {
  fn new(values: &[String]) -> Self {
    let (dotted, plain): (Vec<String>, Vec<String>) = values
      .iter()
      .cloned()
      .partition(|value| value.contains('.'));
    Self {
      dotted: dotted.iter().map(|value| without_space(value)).collect(),
      plain: Phrases::index(&plain, str::to_owned, |_| ()),
    }
  }

  fn begin(&self, after: &str) -> bool {
    let after = line_head(after).trim_start_matches([' ', ',', '\u{a0}']);
    if self.plain.matches_as_written(segmented_word_texts(after)) {
      return true;
    }
    let compact = without_space(after);
    self
      .dotted
      .iter()
      .any(|form| compact.starts_with(form.as_str()))
  }
}

/// The start of the line that follows a candidate.
fn line_head(after: &str) -> &str {
  let end = after
    .char_indices()
    .take(SUFFIX_WINDOW_CHARS)
    .take_while(|(_, ch)| *ch != '\n')
    .last()
    .map_or(0, |(index, ch)| index.saturating_add(ch.len_utf8()));
  after.get(..end).unwrap_or_default()
}

fn without_space(text: &str) -> String {
  text.chars().filter(|ch| !ch.is_whitespace()).collect()
}

/// How a word can take part in a name.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum NameWord {
  Capitalized,
  AllCaps,
  /// `J.`
  Initial,
}

fn name_word(text: &str, word: &WordSegment<'_>) -> Option<NameWord> {
  if !starts_uppercase(word.text)
    || !word.text.chars().all(|ch| ch.is_alphabetic() || ch == '\'')
  {
    return None;
  }
  if word.text.chars().nth(1).is_none() {
    return text
      .get(word.end..)
      .is_some_and(|after| after.starts_with('.'))
      .then_some(NameWord::Initial);
  }
  Some(if is_all_upper(word.text) {
    NameWord::AllCaps
  } else {
    NameWord::Capitalized
  })
}

/// Consecutive capitalized words, by index into the document's words.
#[derive(Clone, Debug)]
struct Run {
  words: Range<usize>,
  /// Index of the first word on the second line, when the text wrapped.
  wrapped_at: Option<usize>,
}

/// The document as the clues see it.
struct Document<'a> {
  text: &'a str,
  words: &'a [WordSegment<'a>],
  /// Words written in lower case somewhere, collected on first use.
  lower_case: OnceCell<HashSet<&'a str>>,
}

impl<'a> Document<'a> {
  fn word(&self, index: usize) -> Option<&'a WordSegment<'a>> {
    self.words.get(index)
  }

  fn between(&self, start: usize, end: usize) -> &'a str {
    self.text.get(start..end).unwrap_or_default()
  }

  fn occurs_in_lower_case(&self, lower: &str) -> bool {
    self
      .lower_case
      .get_or_init(|| {
        self
          .words
          .iter()
          .filter(|word| {
            word.text.chars().next().is_some_and(char::is_lowercase)
              && self.stands_alone(word)
          })
          .map(|word| word.text)
          .collect()
      })
      .contains(lower)
  }

  /// Not a part of an e-mail or web address, which spell names in lower case.
  fn stands_alone(&self, word: &WordSegment<'_>) -> bool {
    let joins = |ch: char| matches!(ch, '.' | '@' | '/' | '_' | '-');
    let before = self.between(0, word.start).chars().next_back();
    let mut after = self.between(word.end, self.text.len()).chars();
    let joined_after = after.next().is_some_and(joins)
      && after.next().is_some_and(char::is_alphanumeric);
    !before.is_some_and(joins) && !joined_after
  }

  /// The words from `first` on, in reading order.
  fn texts_from(&self, first: usize) -> impl Iterator<Item = &'a str> {
    self.words.iter().skip(first).map(|word| word.text)
  }

  /// The words from `last` back to the start of the text.
  fn texts_back_from(&self, last: usize) -> impl Iterator<Item = &'a str> {
    self
      .words
      .get(..=last)
      .unwrap_or_default()
      .iter()
      .rev()
      .map(|word| word.text)
  }

  fn span(&self, words: &Range<usize>) -> Option<Range<usize>> {
    let first = self.word(words.start)?;
    let last = self.word(words.end.checked_sub(1)?)?;
    Some(first.start..last.end)
  }

  fn runs(&self) -> Vec<Run> {
    let mut runs = Vec::new();
    let mut index = 0;
    while let Some(word) = self.word(index) {
      let Some(shape) = name_word(self.text, word) else {
        index = index.saturating_add(1);
        continue;
      };
      let start = index;
      let mut previous = (word, shape);
      let mut wrapped_at = None;
      index = index.saturating_add(1);
      while let Some(next) = self.word(index) {
        let Some(next_shape) = name_word(self.text, next) else {
          break;
        };
        match self.joint(previous.0, previous.1, next) {
          Some(Joint::SameLine) => {}
          Some(Joint::NextLine) if wrapped_at.is_none() => {
            wrapped_at = Some(index);
          }
          Some(Joint::NextLine) | None => break,
        }
        previous = (next, next_shape);
        index = index.saturating_add(1);
      }
      runs.push(Run {
        words: start..index,
        wrapped_at,
      });
    }
    runs
  }

  fn joint(
    &self,
    previous: &WordSegment<'_>,
    shape: NameWord,
    next: &WordSegment<'_>,
  ) -> Option<Joint> {
    let gap = self.between(previous.end, next.start);
    if gap == "-" {
      return Some(Joint::SameLine);
    }
    let gap = if shape == NameWord::Initial {
      gap.strip_prefix('.')?
    } else {
      gap
    };
    if !gap.chars().all(char::is_whitespace) || gap.is_empty() {
      return (shape == NameWord::Initial && gap.is_empty())
        .then_some(Joint::SameLine);
    }
    match gap.matches('\n').count() {
      0 => (gap.chars().count() <= MAX_WORD_GAP).then_some(Joint::SameLine),
      1 => {
        let line_start = self
          .between(0, previous.start)
          .rfind('\n')
          .map_or(0, |index| index.saturating_add(1));
        (previous.end.saturating_sub(line_start) >= MIN_WRAPPED_LINE_BYTES)
          .then_some(Joint::NextLine)
      }
      _ => None,
    }
  }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Joint {
  SameLine,
  NextLine,
}

/// What the deny list already found under a candidate.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Known {
  Nothing,
  /// One word of a name, so the rest of it is still open.
  NamePart,
  Name,
  Address,
}

/// Deny-list spans in document order. Lookups advance with the candidates.
struct KnownSpans {
  spans: Vec<(Range<usize>, Known)>,
  next: usize,
}

impl KnownSpans {
  fn new(entities: &[PipelineEntity], is_title: impl Fn(&str) -> bool) -> Self {
    let mut spans: Vec<(Range<usize>, Known)> = entities
      .iter()
      .filter_map(|entity| {
        let known = match entity.label.as_str() {
          PERSON_LABEL
            if segmented_word_texts(&entity.text)
              .filter(|word| !is_title(word))
              .nth(1)
              .is_some() =>
          {
            Known::Name
          }
          PERSON_LABEL => Known::NamePart,
          ADDRESS_LABEL => Known::Address,
          _ => return None,
        };
        let start = usize::try_from(entity.start).ok()?;
        Some((start..usize::try_from(entity.end).ok()?, known))
      })
      .collect();
    spans.sort_by_key(|(span, _)| (span.start, span.end));
    Self { spans, next: 0 }
  }

  /// Candidates come in document order, so spans that end before one are
  /// done with.
  fn under(&mut self, candidate: &Range<usize>) -> Known {
    while self
      .spans
      .get(self.next)
      .is_some_and(|(span, _)| span.end <= candidate.start)
    {
      self.next = self.next.saturating_add(1);
    }
    let mut known = Known::Nothing;
    for (span, found) in self.spans.iter().skip(self.next) {
      if span.start >= candidate.end {
        break;
      }
      if span.end <= candidate.start {
        continue;
      }
      known = match (known, *found) {
        (Known::Name, _) | (_, Known::Name) => Known::Name,
        (Known::Address, _) | (_, Known::Address) => Known::Address,
        (_, found) => found,
      };
    }
    known
  }
}

/// Surnames (or given names) the document introduced, in every case form.
/// Spelling out the forms is the expensive part, so it waits for a word that
/// shares the first letters of a name and differs from it by an ending only.
#[derive(Default)]
struct Families(HashMap<String, Family>);

#[derive(Default)]
struct Family {
  written: HashSet<String>,
  /// The written names without the letters an ending can take.
  stems: HashSet<String>,
  /// Forms of the names as written, which are mostly nominatives.
  forms: OnceCell<HashSet<String>>,
  /// Forms of every nominative the written names can be a form of.
  all_forms: OnceCell<HashSet<String>>,
}

impl Family {
  fn contains(&self, lower: &str) -> bool {
    self.written.contains(lower)
      || self.differs_by_ending(lower)
        && (self
          .spelled_out(&self.forms, expand_surname)
          .contains(lower)
          || self
            .spelled_out(&self.all_forms, expand_surname_family)
            .contains(lower))
  }

  /// Whether only the last letters of the word and of a written name differ,
  /// as between two forms of one name (`Hrušková`, `Hruškovou`; `Čapek`,
  /// `Čapkovi`). Looked up by stem, so a document full of similar surnames
  /// costs no more for each word than any other.
  fn differs_by_ending(&self, lower: &str) -> bool {
    stems(lower).any(|stem| self.stems.contains(stem))
  }

  fn spelled_out<'a>(
    &self,
    forms: &'a OnceCell<HashSet<String>>,
    expand: fn(&str) -> Vec<String>,
  ) -> &'a HashSet<String> {
    forms.get_or_init(|| {
      self.written.iter().flat_map(|name| expand(name)).collect()
    })
  }
}

/// The word without its last letters, for each length an ending can have.
fn stems(word: &str) -> impl Iterator<Item = &str> {
  iter::once(word.len())
    .chain(word.char_indices().rev().map(|(index, _)| index))
    .take(MAX_ENDING_CHARS.saturating_add(1))
    .filter_map(|end| word.get(..end))
}

impl Families {
  fn add(&mut self, name: &str) {
    let lower = name.to_lowercase();
    if let Some(prefix) = family_prefix(&lower) {
      let family = self.0.entry(prefix.to_owned()).or_default();
      family.stems.extend(stems(&lower).map(str::to_owned));
      family.written.insert(lower);
    }
  }

  fn contain(&self, name: &str) -> bool {
    if self.0.is_empty() {
      return false;
    }
    let lower = name.to_lowercase();
    family_prefix(&lower)
      .and_then(|key| self.0.get(key))
      .is_some_and(|family| family.contains(&lower))
  }
}

fn family_prefix(lower: &str) -> Option<&str> {
  let (index, ch) = lower
    .char_indices()
    .nth(FAMILY_PREFIX_CHARS.saturating_sub(1))?;
  lower.get(..index.saturating_add(ch.len_utf8()))
}

/// People the document has named so far.
#[derive(Default)]
struct Introduced {
  surnames: Families,
  given_names: Families,
}

impl PreparedNameCorpusData {
  /// Names among the document's `words` that the clues reach.
  pub(super) fn detect_by_clues(
    &self,
    clues: &PreparedPersonClues,
    text: &str,
    words: &[WordSegment<'_>],
    deny_list_entities: &[PipelineEntity],
  ) -> Result<Vec<PipelineEntity>> {
    let document = Document {
      text,
      words,
      lower_case: OnceCell::new(),
    };
    let runs = document.runs();
    let mut introduced = Introduced::default();
    for entity in deny_list_entities {
      if entity.label == PERSON_LABEL {
        self.introduce_known_name(clues, &entity.text, &mut introduced);
      }
    }

    let mut known = KnownSpans::new(deny_list_entities, |word| {
      self.is_title(&word.to_lowercase())
    });
    let mut names: Vec<Option<Range<usize>>> = runs
      .iter()
      .map(|run| self.announced_name(clues, &document, run, false, &mut known))
      .collect();
    // A name vouches for its neighbours in a list only once it is sure of
    // itself, so the lists are read after every run had its own chance.
    let sure =
      sure_names(&document, &runs, &names, deny_list_entities, |word| {
        self.is_title(&word.to_lowercase())
      });
    let listed = clues.listed_beside_names(&document, &runs, &sure);
    if listed.contains(&true) {
      let mut known_in_lists = KnownSpans::new(deny_list_entities, |word| {
        self.is_title(&word.to_lowercase())
      });
      for ((run, is_listed), name) in runs.iter().zip(listed).zip(&mut names) {
        if is_listed {
          *name = self.announced_name(
            clues,
            &document,
            run,
            true,
            &mut known_in_lists,
          );
        }
      }
    }

    let mut entities = Vec::new();
    let mut open = Vec::new();
    for (run, name) in runs.into_iter().zip(names) {
      let Some(name) = name else {
        open.push(run);
        continue;
      };
      self.introduce(&document, &name, &mut introduced);
      entities.push(person(&document, &name)?);
    }

    if introduced.surnames.0.is_empty() {
      return Ok(entities);
    }
    // The spans are read in text order, so the second pass starts over.
    let mut known_again = KnownSpans::new(deny_list_entities, |word| {
      self.is_title(&word.to_lowercase())
    });
    for run in open {
      for found in self.introduced_names(
        clues,
        &document,
        &run,
        &introduced,
        &mut known_again,
      ) {
        entities.push(person(&document, &found)?);
      }
    }
    Ok(entities)
  }

  /// The run without the labels and common words at its edges, when what is
  /// left reaches the threshold.
  fn announced_name(
    &self,
    clues: &PreparedPersonClues,
    document: &Document<'_>,
    run: &Run,
    listed: bool,
    known: &mut KnownSpans,
  ) -> Option<Range<usize>> {
    if run.words.len() < MIN_NAME_WORDS {
      return None;
    }
    let whole = self.trimmed(clues, document, run.words.clone());
    let parts = run.wrapped_at.map(|at| {
      [run.words.start..at, at..run.words.end]
        .map(|part| self.trimmed(clues, document, part))
    });
    iter::once(whole)
      .chain(parts.into_iter().flatten())
      .find(|words| {
        let wraps = run
          .wrapped_at
          .is_some_and(|at| words.start < at && at < words.end);
        self.reaches_threshold(clues, document, words, wraps, listed, known)
      })
  }

  fn trimmed(
    &self,
    clues: &PreparedPersonClues,
    document: &Document<'_>,
    mut words: Range<usize>,
  ) -> Range<usize> {
    let is_edge = |index: usize| {
      document.word(index).is_none_or(|word| {
        let lower = word.text.to_lowercase();
        self.is_listed_common_word(clues, &lower)
          || self.is_title(&lower)
          || clues.person_labels.contain_word(&lower)
          || clues.party_labels.contain_word(&lower)
          || clues.personal_data.contain_word(&lower)
          || clues.post_nominal_words.contains(&lower)
      })
    };
    while words.start < words.end && is_edge(words.start) {
      words.start = words.start.saturating_add(1);
    }
    while words.start < words.end && is_edge(words.end.saturating_sub(1)) {
      words.end = words.end.saturating_sub(1);
    }
    words
  }

  fn reaches_threshold(
    &self,
    clues: &PreparedPersonClues,
    document: &Document<'_>,
    words: &Range<usize>,
    wraps: bool,
    listed: bool,
    known: &mut KnownSpans,
  ) -> bool {
    if !(MIN_NAME_WORDS..=MAX_NAME_WORDS).contains(&words.len()) {
      return false;
    }
    let Some(span) = document.span(words) else {
      return false;
    };
    let known = known.under(&span);
    if known == Known::Name {
      return false;
    }

    let weights = &clues.weights;
    let texts: Vec<&str> = words
      .clone()
      .filter_map(|index| document.word(index))
      .map(|word| word.text)
      .collect();
    let cased: Vec<String> =
      texts.iter().map(|text| title_case_simple(text)).collect();
    let title = self.title_before(document, words.start)
      || clues
        .post_nominals
        .begin(document.between(span.end, document.text.len()));
    let label = clues.label_before(document, words.start);
    let mut points = weights.capitalized_pair;
    points = points.saturating_add(when(
      cased.iter().any(|word| self.is_first_name_token(word)),
      weights.first_name,
    ));
    points = points.saturating_add(when(
      known == Known::NamePart
        || cased.iter().any(|word| self.is_surname_token(word)),
      weights.surname,
    ));
    points = points.saturating_add(when(
      [texts.first(), texts.last()]
        .into_iter()
        .flatten()
        .any(|text| {
          let lower = text.to_lowercase();
          clues
            .surname_endings
            .iter()
            .any(|end| lower.ends_with(end.as_str()))
        }),
      weights.surname_ending,
    ));
    points = points.saturating_add(when(title, weights.title));
    points = points.saturating_add(match label {
      Some(Label::Person) => weights.person_label,
      Some(Label::Party) => weights.party_label,
      None => 0,
    });
    points = points.saturating_add(when(
      clues.personal_data_after(document, words.end),
      weights.personal_data,
    ));
    points = points.saturating_add(when(listed, weights.listed));
    if points < clues.threshold {
      return false;
    }

    points = points.saturating_add(when(
      !title && label.is_none() && is_sentence_start(document.text, span.start),
      weights.sentence_start,
    ));
    points = points.saturating_add(when(
      texts.iter().all(|text| is_all_upper(text)),
      weights.all_caps,
    ));
    points = points.saturating_add(when(wraps, weights.line_break));
    for text in &texts {
      points = points.saturating_add(when(
        self.is_common_word(clues, document, text),
        weights.common_word,
      ));
    }
    points = points.saturating_add(when(
      known == Known::Address || clues.place_around(document, words),
      weights.place,
    ));
    points = points.saturating_add(when(
      clues
        .legal_forms
        .begin(document.between(span.end, document.text.len())),
      weights.legal_form,
    ));
    points >= clues.threshold
  }

  /// Every introduced surname in the run, with the given names and initials
  /// around it.
  fn introduced_names(
    &self,
    clues: &PreparedPersonClues,
    document: &Document<'_>,
    run: &Run,
    introduced: &Introduced,
    known: &mut KnownSpans,
  ) -> Vec<Range<usize>> {
    let weights = &clues.weights;
    let mut found = Vec::new();
    let mut floor = run.words.start;
    for index in run.words.clone() {
      let Some(word) = document.word(index) else {
        break;
      };
      if index < floor || !introduced.surnames.contain(word.text) {
        continue;
      }
      let is_given = |neighbor: usize| {
        document.word(neighbor).is_some_and(|given| {
          name_word(document.text, given) == Some(NameWord::Initial)
            || introduced.given_names.contain(given.text)
        })
      };
      let mut words = index..index.saturating_add(1);
      while words.start > floor && is_given(words.start.saturating_sub(1)) {
        words.start = words.start.saturating_sub(1);
      }
      while words.end < run.words.end && is_given(words.end) {
        words.end = words.end.saturating_add(1);
      }
      floor = words.end;
      let Some(span) = document.span(&words) else {
        continue;
      };
      let known = known.under(&span);
      if matches!(known, Known::Name) {
        continue;
      }
      let rest = [
        self.trimmed(clues, document, run.words.start..words.start),
        self.trimmed(clues, document, words.end..run.words.end),
      ];
      let mut points = weights.introduced;
      points = points.saturating_add(when(
        self.is_common_word(clues, document, word.text),
        weights.common_word,
      ));
      // The one capital of a word that opens a sentence or a line is no
      // neighbour.
      let is_opening = |side: &Range<usize>| {
        side.len() == 1
          && document.word(side.start).is_some_and(|opening| {
            !is_all_upper(opening.text)
              && (is_sentence_start(document.text, opening.start)
                || document
                  .between(0, opening.start)
                  .trim_end_matches([' ', '\t'])
                  .ends_with('\n'))
          })
      };
      points = points.saturating_add(when(
        rest
          .iter()
          .any(|side| !side.is_empty() && !is_opening(side)),
        weights.capitalized_neighbor,
      ));
      points =
        points.saturating_add(when(is_all_upper(word.text), weights.all_caps));
      points = points.saturating_add(when(
        known == Known::Address || clues.place_around(document, &words),
        weights.place,
      ));
      points = points.saturating_add(when(
        clues
          .legal_forms
          .begin(document.between(span.end, document.text.len())),
        weights.legal_form,
      ));
      if points >= clues.threshold {
        found.push(words);
      }
    }
    found
  }

  /// The surname of a name that has a known given name; other deny-list
  /// spans are too weak to look for elsewhere.
  fn introduce_known_name(
    &self,
    clues: &PreparedPersonClues,
    name: &str,
    introduced: &mut Introduced,
  ) {
    let words: Vec<&str> = segmented_word_texts(name)
      .filter(|word| {
        starts_uppercase(word)
          && word.chars().nth(1).is_some()
          && !self.is_listed_common_word(clues, &word.to_lowercase())
      })
      .collect();
    let is_given =
      |word: &&str| self.is_first_name_token(&title_case_simple(word));
    if !words.iter().any(is_given) {
      return;
    }
    introduce_words(&words, is_given, introduced);
  }

  fn introduce(
    &self,
    document: &Document<'_>,
    found: &Range<usize>,
    introduced: &mut Introduced,
  ) {
    let words: Vec<&str> = found
      .clone()
      .filter_map(|index| document.word(index))
      .map(|word| word.text)
      .filter(|word| word.chars().nth(1).is_some())
      .collect();
    introduce_words(
      &words,
      |word| self.is_first_name_token(&title_case_simple(word)),
      introduced,
    );
  }

  fn title_before(&self, document: &Document<'_>, start: usize) -> bool {
    let Some(title) = start.checked_sub(1).and_then(|at| document.word(at))
    else {
      return false;
    };
    let Some(first) = document.word(start) else {
      return false;
    };
    let gap = document.between(title.end, first.start);
    let gap = gap.strip_prefix('.').unwrap_or(gap);
    gap.chars().all(|ch| ch.is_whitespace() && ch != '\n')
      && self.is_title(&title.text.to_lowercase())
  }

  fn is_title(&self, lower: &str) -> bool {
    self.title_tokens.contains(lower)
      || self.title_abbreviations.contains(lower)
  }

  fn is_common_word(
    &self,
    clues: &PreparedPersonClues,
    document: &Document<'_>,
    word: &str,
  ) -> bool {
    let lower = word.to_lowercase();
    self.is_listed_common_word(clues, &lower)
      || document.occurs_in_lower_case(&lower)
  }

  fn is_listed_common_word(
    &self,
    clues: &PreparedPersonClues,
    lower: &str,
  ) -> bool {
    clues.common_words.contains(lower)
      || self.excluded_words.contains(lower)
      || self.organization_terms.contains(lower)
      || clues
        .common_endings
        .iter()
        .any(|end| lower.ends_with(end.as_str()))
  }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Label {
  Person,
  Party,
}

impl PreparedPersonClues {
  /// The label that announces the word at `start`, past the few words that
  /// may stand between them (`kontaktní osobou objednatele je`).
  fn label_before(
    &self,
    document: &Document<'_>,
    start: usize,
  ) -> Option<Label> {
    let first = document.word(start)?;
    let mut last = start.checked_sub(1)?;
    let mut later = first.start;
    for _ in 0..=MAX_CONNECTORS {
      let word = document.word(last)?;
      if !announces(document.between(word.end, later)) {
        return None;
      }
      if self.person_labels.matches(document.texts_back_from(last)) {
        return Some(Label::Person);
      }
      if self.party_labels.matches(document.texts_back_from(last)) {
        return Some(Label::Party);
      }
      if !self.connectors.contains(&word.text.to_lowercase()) {
        return None;
      }
      later = word.start;
      last = last.checked_sub(1)?;
    }
    None
  }

  /// Marks the runs of name length that stand in a list with at least
  /// `MIN_SURE_LIST_NAMES` sure names.
  fn listed_beside_names(
    &self,
    document: &Document<'_>,
    runs: &[Run],
    sure: &[bool],
  ) -> Vec<bool> {
    let mut listed = Vec::with_capacity(runs.len());
    let mut rest = runs;
    while !rest.is_empty() {
      let joints = rest
        .windows(2)
        .take_while(|pair| match pair {
          [left, right] => self.is_list_joint(document, left, right),
          _ => false,
        })
        .count();
      let (list, after) = rest.split_at(joints.saturating_add(1));
      let sure_here = sure.get(listed.len()..).unwrap_or_default();
      let names = sure_here.iter().take(list.len()).filter(|is| **is).count();
      for (run, is_sure) in list.iter().zip(sure_here) {
        listed.push(
          !is_sure
            && names >= MIN_SURE_LIST_NAMES
            && (MIN_NAME_WORDS..=MAX_NAME_WORDS).contains(&run.words.len()),
        );
      }
      rest = after;
    }
    listed
  }

  /// A comma, a semicolon or a conjunction, and nothing else but degrees and
  /// "ml." after the left name.
  fn is_list_joint(
    &self,
    document: &Document<'_>,
    left: &Run,
    right: &Run,
  ) -> bool {
    let (Some(left), Some(right)) =
      (document.span(&left.words), document.span(&right.words))
    else {
      return false;
    };
    let gap = document.between(left.end, right.start);
    if gap.len() > MAX_LIST_JOINT_BYTES || gap.matches('\n').count() > 1 {
      return false;
    }
    let mut joined = gap.contains([',', ';']);
    for word in gap
      .split(|ch: char| ch.is_whitespace() || matches!(ch, ',' | ';'))
      .filter(|word| !word.is_empty())
    {
      let lower = word.to_lowercase();
      if self.list_words.contains(&lower) {
        joined = true;
        continue;
      }
      let is_generation = word == lower
        && word.ends_with('.')
        && word.len() <= MAX_GENERATION_BYTES;
      let is_degree = lower
        .split('.')
        .filter(|part| !part.is_empty())
        .all(|part| self.post_nominal_words.contains(part));
      if !is_generation && !is_degree {
        return false;
      }
    }
    joined
  }

  /// Whether birth date, birth number or residence follow, past degrees.
  fn personal_data_after(&self, document: &Document<'_>, end: usize) -> bool {
    let Some(mut previous) =
      end.checked_sub(1).and_then(|index| document.word(index))
    else {
      return false;
    };
    let mut index = end;
    for _ in 0..=MAX_POST_NOMINAL_WORDS {
      let Some(word) = document.word(index) else {
        return false;
      };
      let gap = document.between(previous.end, word.start);
      if gap.matches('\n').count() > MAX_CLUE_LINES
        || !gap
          .chars()
          .all(|ch| ch.is_whitespace() || matches!(ch, ',' | '.' | '('))
      {
        return false;
      }
      if self.personal_data.matches(document.texts_from(index)) {
        return true;
      }
      if !self.post_nominal_words.contains(&word.text.to_lowercase()) {
        return false;
      }
      previous = word;
      index = index.saturating_add(1);
    }
    false
  }

  /// Whether the words name a place: a street or municipality word or a
  /// postal code stands before them, or a house number after them.
  fn place_around(
    &self,
    document: &Document<'_>,
    words: &Range<usize>,
  ) -> bool {
    let Some(span) = document.span(words) else {
      return false;
    };
    if let Some(last) = words.start.checked_sub(1)
      && let Some(word) = document.word(last)
    {
      let gap = document.between(word.end, span.start);
      let gap = gap.strip_prefix('.').unwrap_or(gap);
      if gap.chars().all(char::is_whitespace)
        && (self.places.matches(document.texts_back_from(last))
          || ends_postal_code(document, last))
      {
        return true;
      }
    }
    document.word(words.end).is_some_and(|word| {
      let gap = document.between(span.end, word.start);
      !gap.is_empty()
        && gap.chars().all(|ch| ch.is_whitespace() && ch != '\n')
        && word
          .text
          .chars()
          .next()
          .is_some_and(|ch| ch.is_ascii_digit())
        && word.text.chars().filter(char::is_ascii_digit).count()
          <= MAX_HOUSE_NUMBER_DIGITS
    })
  }
}

/// `602 00` or `60200` ends at the word `last`.
/// Which runs are a name by themselves: found by their clues, or a name the
/// deny list knows.
fn sure_names(
  document: &Document<'_>,
  runs: &[Run],
  found: &[Option<Range<usize>>],
  deny_list_entities: &[PipelineEntity],
  is_title: impl Fn(&str) -> bool,
) -> Vec<bool> {
  let mut known = KnownSpans::new(deny_list_entities, is_title);
  runs
    .iter()
    .zip(found)
    .map(|(run, found)| {
      let known = document
        .span(&run.words)
        .is_some_and(|span| known.under(&span) == Known::Name);
      known || found.is_some()
    })
    .collect()
}

fn ends_postal_code(document: &Document<'_>, last: usize) -> bool {
  let digits = |index: usize| {
    document
      .word(index)
      .filter(|word| word.text.chars().all(|ch| ch.is_ascii_digit()))
      .map_or(0, |word| word.text.len())
  };
  digits(last) == 5
    || (digits(last) == 2
      && last
        .checked_sub(1)
        .is_some_and(|before| digits(before) == 3))
}

/// Whether the text between a label and a name lets the label announce it.
fn announces(gap: &str) -> bool {
  let filler = |ch: char| ch.is_whitespace() || matches!(ch, ':' | ',' | '/');
  let dots = gap.matches('.').count();
  gap.matches('\n').count() <= MAX_CLUE_LINES
    && gap
      .chars()
      .all(|ch| filler(ch) || matches!(ch, '.' | '…' | '_' | '-' | '–'))
    && (dots == 0 || dots >= 3 || gap.starts_with(". "))
}

fn introduce_words(
  words: &[&str],
  is_given: impl Fn(&&str) -> bool,
  introduced: &mut Introduced,
) {
  let (Some(first), Some(last)) = (words.first(), words.last()) else {
    return;
  };
  if words.len() < 2 {
    return;
  }
  let surname_leads = (is_given(last) && !is_given(first))
    || (is_all_upper(first) && !is_all_upper(last));
  let surname = if surname_leads { first } else { last };
  introduced.surnames.add(surname);
  for word in words {
    if word != surname {
      introduced.given_names.add(word);
    }
  }
}

fn person(
  document: &Document<'_>,
  words: &Range<usize>,
) -> Result<PipelineEntity> {
  let span = document.span(words).unwrap_or_default();
  Ok(PipelineEntity::detected(
    usize_to_u32(span.start, "name_corpus.start")?,
    usize_to_u32(span.end, "name_corpus.end")?,
    PERSON_LABEL,
    document.between(span.start, span.end),
    HIGH_CONFIDENCE_NAME_SCORE,
    DetectionSource::Regex,
  ))
}

const fn when(holds: bool, weight: i32) -> i32 {
  if holds { weight } else { 0 }
}

#[cfg(test)]
mod tests {
  #![allow(clippy::expect_used)]

  use proptest::prelude::*;

  use super::super::{
    NameCorpusData, PersonClueData, PersonClueWeights, PreparedNameCorpusData,
  };
  use super::{Families, MAX_ENDING_CHARS, family_prefix};

  const WEIGHTS: PersonClueWeights = PersonClueWeights {
    capitalized_pair: 2,
    first_name: 3,
    surname: 2,
    surname_ending: 1,
    title: 4,
    person_label: 3,
    party_label: 1,
    personal_data: 4,
    introduced: 6,
    listed: 4,
    common_word: -3,
    capitalized_neighbor: -3,
    sentence_start: -1,
    all_caps: -1,
    line_break: -1,
    place: -5,
    legal_form: -6,
  };

  fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(ToString::to_string).collect()
  }

  fn corpus(weights: &PersonClueWeights) -> PreparedNameCorpusData {
    PreparedNameCorpusData::new(NameCorpusData {
      first_names: strings(&["Pavel"]),
      surnames: strings(&["Kobza"]),
      title_tokens: strings(&["ing"]),
      person_clues: Some(PersonClueData {
        threshold: 5,
        weights: *weights,
        person_labels: strings(&["zaměstnanec", "kontaktní osobou"]),
        party_labels: strings(&["kupující"]),
        connectors: strings(&["je", "objednatele"]),
        personal_data: strings(&["nar", "bytem", "r. č"]),
        surname_endings: strings(&["ák"]),
        common_endings: strings(&["ství"]),
        common_words: strings(&["smlouva", "strana"]),
        places: strings(&["ulice", "obec"]),
        list_words: strings(&["a"]),
        post_nominals: strings(&["Ph.D.", "MBA"]),
        legal_forms: strings(&["s.r.o.", "státní podnik"]),
      }),
      ..NameCorpusData::default()
    })
  }

  fn names(weights: &PersonClueWeights, text: &str) -> Vec<String> {
    corpus(weights)
      .detect_supplemental(text, &[])
      .expect("detection succeeds")
      .into_iter()
      .map(|entity| entity.text)
      .collect()
  }

  /// Each case reaches the threshold with its clue and misses it without, so
  /// a miss in a document can be traced to one weight.
  #[test]
  fn each_supporting_clue_decides_a_name_on_its_own() {
    let without = |change: fn(&mut PersonClueWeights)| {
      let mut weights = WEIGHTS;
      change(&mut weights);
      weights
    };
    let cases: [(&str, PersonClueWeights); 7] = [
      ("dnes Zorislav Kobzík, nar. 1. 2. 1980", {
        without(|weights| weights.personal_data = 0)
      }),
      ("dnes Ing. Zorislav Kobzík přišel", without(|w| w.title = 0)),
      (
        "dnes Zorislav Kobzík, Ph.D. přišel",
        without(|w| w.title = 0),
      ),
      (
        "tedy zaměstnanec Zorislav Kobzík přišel",
        without(|w| w.person_label = 0),
      ),
      (
        "a kontaktní osobou objednatele je Zorislav Kobzík dnes",
        without(|w| w.person_label = 0),
      ),
      ("dnes Pavel Kobzík přišel", without(|w| w.first_name = 0)),
      (
        "tedy kupující Zorislav Kobza a dnes",
        without(|w| w.party_label = 0),
      ),
    ];
    for (text, weakened) in cases {
      assert_eq!(names(&WEIGHTS, text).len(), 1, "{text}");
      assert_eq!(names(&weakened, text), Vec::<String>::new(), "{text}");
    }
  }

  #[test]
  fn each_opposing_clue_can_overrule_a_name() {
    let without = |change: fn(&mut PersonClueWeights)| {
      let mut weights = WEIGHTS;
      change(&mut weights);
      weights
    };
    let cases: [(&str, PersonClueWeights); 5] = [
      (
        "dnes Pavel Kobzík s.r.o. dodá",
        without(|w| w.legal_form = 0),
      ),
      (
        "dnes Pavel Kobzík státní podnik dodá",
        without(|w| w.legal_form = 0),
      ),
      ("dnes ulice Pavel Kobzík vede", without(|w| w.place = 0)),
      ("dnes Pavel Kobzík 12 vede", without(|w| w.place = 0)),
      (
        "dnes Pavel Dodavatel a jiný dodavatel",
        without(|w| w.common_word = 0),
      ),
    ];
    for (text, weakened) in cases {
      assert_eq!(names(&WEIGHTS, text), Vec::<String>::new(), "{text}");
      assert_eq!(names(&weakened, text).len(), 1, "{text}");
    }
  }

  #[test]
  fn an_introduced_surname_is_found_again_in_every_case() {
    let text = "Smlouvu uzavřel zaměstnanec Zorislav Brumlák s podnikem. \
                Brumlák dodá zboží. Bez Brumláka to nejde, s Brumlákem ano.";

    assert_eq!(
      names(&WEIGHTS, text),
      ["Zorislav Brumlák", "Brumlák", "Brumláka", "Brumlákem"]
    );
    assert_eq!(
      names(
        &WEIGHTS,
        "zaměstnanec Zorislav Brumlák přišel\n\nBez Brumláka"
      ),
      ["Zorislav Brumlák", "Brumláka"]
    );
    assert_eq!(
      names(&WEIGHTS, "dnes Brumlák dodá zboží"),
      Vec::<String>::new()
    );
  }

  #[test]
  fn without_clue_data_no_name_is_inferred() {
    let corpus = PreparedNameCorpusData::new(NameCorpusData::default());
    let found = corpus
      .detect_supplemental("zaměstnanec Zorislav Brumlák, nar. 1. 2. 1980", &[])
      .expect("detection succeeds");

    assert_eq!(found, Vec::<super::PipelineEntity>::new());
  }

  proptest! {
    /// The stems stand for comparing the word with every written name.
    #[test]
    fn the_stems_find_what_a_letter_by_letter_comparison_finds(
      names in prop::collection::vec("(?:nov|čap)[aeková]{0,9}", 1..6),
      word in "(?:nov|čap)[aeková]{0,9}",
    ) {
      let mut families = Families::default();
      for name in &names {
        families.add(name);
      }
      let compared = names.iter().any(|name| {
        let shared = name
          .chars()
          .zip(word.chars())
          .take_while(|(left, right)| left == right)
          .count();
        family_prefix(name) == family_prefix(&word)
          && [name, &word]
            .iter()
            .all(|each| each.chars().count() <= shared.saturating_add(MAX_ENDING_CHARS))
      });
      let found = family_prefix(&word)
        .and_then(|prefix| families.0.get(prefix))
        .is_some_and(|family| family.differs_by_ending(&word));

      prop_assert_eq!(found, compared);
    }
  }

  /// Every run is scored a bounded number of times and every surname family
  /// is spelled out once, so work grows with the text, not with its square.
  #[test]
  fn long_name_lists_yield_each_name_once() {
    let line = "dnes zaměstnanec Zorislav Brumlák přišel.\n";

    assert_eq!(names(&WEIGHTS, &line.repeat(2_000)).len(), 2_000);
  }
}
