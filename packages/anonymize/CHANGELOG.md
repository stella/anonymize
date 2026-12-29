# Changelog

## 5.0.2

### Patch Changes

- [#742](https://github.com/stella/anonymize/pull/742) [`51bbb4d`](https://github.com/stella/anonymize/commit/51bbb4d23efc31529b22f941b834ba6262d63e06) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Refresh the Rust dependencies, including `stella-docx-kernel` 0.59.

## 5.0.1

No changes in this release.

## 5.0.0

### Patch Changes

- [#726](https://github.com/stella/anonymize/pull/726) [`8ddc2c4`](https://github.com/stella/anonymize/commit/8ddc2c41c5a930900cd9a96e4853cbae3a72d759) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Match long words next to a cue whole.

## 4.2.2

### Patch Changes

- [#724](https://github.com/stella/anonymize/pull/724) [`a41cb78`](https://github.com/stella/anonymize/commit/a41cb78f3dae9a25fd0aae3f49ce1f530a4a6ca8) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Read more Czech and Slovak layouts of addresses, lists of people, data box numbers and e-mail addresses with a stray space. In every language, two readings of one address are joined into a single span that ends with its sentence, and IBANs of every length, bank identifier codes with the IBAN or behind their label, and phone numbers with an international prefix are found.

- [#724](https://github.com/stella/anonymize/pull/724) [`a41cb78`](https://github.com/stella/anonymize/commit/a41cb78f3dae9a25fd0aae3f49ce1f530a4a6ca8) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Find Czech and Slovak public bodies, schools, and cultural and care institutions in every case form, with their town and legal status. In every language, an acronym defined right behind an organization is followed, whatever its letters.

- [#724](https://github.com/stella/anonymize/pull/724) [`a41cb78`](https://github.com/stella/anonymize/commit/a41cb78f3dae9a25fd0aae3f49ce1f530a4a6ca8) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Read more Czech and Slovak layouts of file, contract, cadastral, parcel and company numbers, and leave the numbers of standards readable.

## 4.2.1

No changes in this release.

## 4.2.0

### Minor Changes

- [#720](https://github.com/stella/anonymize/pull/720) [`ee633d2`](https://github.com/stella/anonymize/commit/ee633d2192cfe68292f5de30449ee2d2e96c7567) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Name Czech and Slovak file numbers (`sp. zn.`, `č. j.`, `číslo spisu`) "case number", as in the other languages. A filter on "registration number" no longer returns them; register entries keep that name. Every identifier label now outranks an address around it and ends one, and case numbers that differ only in spacing or separators share a placeholder.

- [#720](https://github.com/stella/anonymize/pull/720) [`ee633d2`](https://github.com/stella/anonymize/commit/ee633d2192cfe68292f5de30449ee2d2e96c7567) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add the entity label "reference number" for Czech and Slovak contract, order, invoice, project and payment numbers. A filter on "registration number" no longer returns them.

### Patch Changes

- [#716](https://github.com/stella/anonymize/pull/716) [`526c5bd`](https://github.com/stella/anonymize/commit/526c5bdf5146c10959ad6ce80292ecbf8dda85dc) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Preserve standalone numbered § references following a sentence-final numbered address.

- [#720](https://github.com/stella/anonymize/pull/720) [`ee633d2`](https://github.com/stella/anonymize/commit/ee633d2192cfe68292f5de30449ee2d2e96c7567) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Recognize more Czech and Slovak names from their context and follow a surname through its case forms.

- [#720](https://github.com/stella/anonymize/pull/720) [`ee633d2`](https://github.com/stella/anonymize/commit/ee633d2192cfe68292f5de30449ee2d2e96c7567) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Reduce the size of the native and browser binaries.

- [#720](https://github.com/stella/anonymize/pull/720) [`ee633d2`](https://github.com/stella/anonymize/commit/ee633d2192cfe68292f5de30449ee2d2e96c7567) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Improve detection in Czech and Slovak: labels in more spellings and case forms, identifiers recognized by their check digits, street and house number layouts, amounts and dates.

  In every language, labels match in every spacing, dates may continue on the next line, a currency may follow the number directly (`50EUR`), an amount may end at a slash or a closing quote, vehicle identification numbers are recognized, and personal numbers with valid check digits stay detected behind `No.` or `Nr.`.

  Prepared packages built by earlier versions must be rebuilt.

- [#715](https://github.com/stella/anonymize/pull/715) [`6c658ca`](https://github.com/stella/anonymize/commit/6c658caf5b8e5f2226b2150760c2faa9d27d3704) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Preserve the following clause when a birth-date cue and a full native date match start at the same position.

- [#720](https://github.com/stella/anonymize/pull/720) [`ee633d2`](https://github.com/stella/anonymize/commit/ee633d2192cfe68292f5de30449ee2d2e96c7567) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Speed up detection of legal forms, addresses and placeholders, most of all in long documents.

- [#714](https://github.com/stella/anonymize/pull/714) [`a7c0afb`](https://github.com/stella/anonymize/commit/a7c0afb8e97475e85764ec971e22561111b760b8) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Recognize multi-part personal names following Italian counsel abbreviations, including titles after an apostrophe.

- [#712](https://github.com/stella/anonymize/pull/712) [`ee47b37`](https://github.com/stella/anonymize/commit/ee47b37fda170d12aa0e4fdf8378e4741b7df18e) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Recognize checksum-valid Italian personal tax codes in unlabelled text, including omocodia variants and grouped forms.

- [#717](https://github.com/stella/anonymize/pull/717) [`5db6631`](https://github.com/stella/anonymize/commit/5db663175faa24723b40a177c8def9dee193c86c) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Recognize Polish identity documents, court references and cadastral identifiers while preserving adjacent punctuation and prose.

- [#720](https://github.com/stella/anonymize/pull/720) [`ee633d2`](https://github.com/stella/anonymize/commit/ee633d2192cfe68292f5de30449ee2d2e96c7567) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Find a legal form, organization suffix or witness phrase that starts with a non-ASCII letter also after an earlier occurrence inside a longer word.

## 4.1.2

### Patch Changes

- [#709](https://github.com/stella/anonymize/pull/709) [`28b19c1`](https://github.com/stella/anonymize/commit/28b19c17c91ae6bfeb5969d0321a4b9a2264e071) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Restore independent numbered placeholders in one scan in the Rust and Python APIs while preserving replacement order for custom keys and cascading values.

## 4.1.1

### Patch Changes

- [#700](https://github.com/stella/anonymize/pull/700) [`38c1285`](https://github.com/stella/anonymize/commit/38c12858118a6a4fdddeb3ec5c6b1ef5b57b5335) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Build the native and WebAssembly engines with Rust 1.100.1 and refresh the N-API build tooling.

- [#693](https://github.com/stella/anonymize/pull/693) [`84a4916`](https://github.com/stella/anonymize/commit/84a49169faf8b2b8f238575bb84af1f228518d3a) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Emit JavaScript and declarations with Bun while preserving the native loaders, browser assets and lazy dictionary imports.

- [#703](https://github.com/stella/anonymize/pull/703) [`8b2409e`](https://github.com/stella/anonymize/commit/8b2409e05cb2a33c0646f1c133aa2975a1a3030b) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Plan DOCX replacements in document order and allocate output text only for affected runs.

- [#706](https://github.com/stella/anonymize/pull/706) [`3465811`](https://github.com/stella/anonymize/commit/34658112e16e685da71e6c3454001dc85ecf3891) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Restore original text literally in the JavaScript and WebAssembly SDKs and resolve independent numbered placeholders in a single pass.

- [#708](https://github.com/stella/anonymize/pull/708) [`fdc6d41`](https://github.com/stella/anonymize/commit/fdc6d4180bda39852c06bfb1e2aaf237d7f8141b) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Refresh identifier validation and text matching in the native and WebAssembly engines. Compress the bundled native and Python search packages with LZ4. Rebuild saved prepared packages with the updated engines.

- [#699](https://github.com/stella/anonymize/pull/699) [`d67c3d8`](https://github.com/stella/anonymize/commit/d67c3d8de7907395ed32a0dae346a02897e806a5) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Refresh native binding, serialization and Unicode segmentation dependencies.

## 4.1.0

### Patch Changes

- [#675](https://github.com/stella/anonymize/pull/675) [`284c4ed`](https://github.com/stella/anonymize/commit/284c4ed59b5c7ea7722b8cadab75d894d5df9864) Thanks [@dependabot](https://github.com/apps/dependabot)! - Refresh JavaScript runtime and tooling dependencies.

- [#674](https://github.com/stella/anonymize/pull/674) [`ee6ef71`](https://github.com/stella/anonymize/commit/ee6ef71fbef9e93eb854a969d7dae47627669224) Thanks [@dependabot](https://github.com/apps/dependabot)! - Refresh Rust dependencies in Cargo.lock.

- [#677](https://github.com/stella/anonymize/pull/677) [`07912f1`](https://github.com/stella/anonymize/commit/07912f17fbb010d748c7534757094d7288075b24) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect values written with full-width ASCII characters and common invisible formatting characters. Report and redact the original source spans.

- [#661](https://github.com/stella/anonymize/pull/661) [`bf49c98`](https://github.com/stella/anonymize/commit/bf49c98d332ee3ef3df65c8a49faf5ac60ea86ee) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Raise the Rust crates' minimum supported Rust version to 1.100, use the standard `trim_prefix` and `trim_suffix` string helpers, and reject unused Cargo dependencies at build time.

- [#658](https://github.com/stella/anonymize/pull/658) [`b8ccfa2`](https://github.com/stella/anonymize/commit/b8ccfa2c56dd38c3ca2c0c6088953cc68af84bcb) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Build the native and WebAssembly runtimes with Rust 1.100.0.

- [#676](https://github.com/stella/anonymize/pull/676) [`13eef47`](https://github.com/stella/anonymize/commit/13eef47804c387c5fe7e164722361357348596ff) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Match spaced, hyphenated, and unspaced Czech and Slovak vehicle registration plates (including electric, district, diplomatic, and Slovak personalized plates) without capturing trailing prose or years.

- [#677](https://github.com/stella/anonymize/pull/677) [`07912f1`](https://github.com/stella/anonymize/commit/07912f17fbb010d748c7534757094d7288075b24) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Preserve the complete value when a trigger match wins over an overlapping structured regular expression.
  Redact uncovered suffixes of overlapping replacement spans.

## 4.0.0

### Patch Changes

- [#648](https://github.com/stella/anonymize/pull/648) [`faad2a2`](https://github.com/stella/anonymize/commit/faad2a202c57ba1002d05757c727ff9733f682e3) Thanks [@ItsEmilyJpg](https://github.com/ItsEmilyJpg)! - Keep the street of an address that follows prose or another address when it is written before the house number or before a comma, and when a tab, a non-breaking space or a line break follows that comma.

- [#625](https://github.com/stella/anonymize/pull/625) [`15d188a`](https://github.com/stella/anonymize/commit/15d188aef5059624845aed5ab64f1da21f9e5631) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Update native matching, document processing, compression, binding, and MCP dependencies.

- [#645](https://github.com/stella/anonymize/pull/645) [`f0a7fa7`](https://github.com/stella/anonymize/commit/f0a7fa72f8db4f99c77494bae67523494b2e3531) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Update text search to 2.0 (literal matches are selected globally across engine routes, with pattern index breaking equal-span ties), the PDF parser to lopdf 0.47, fancy-regex to 0.20, and the native binding, DOCX and MCP dependencies. The prepared text-search artifact format changed: prepared pipeline packages persisted with an earlier release fail to load and must be prepared again with this release. Empty literal patterns are skipped instead of failing the whole search index.

- [#645](https://github.com/stella/anonymize/pull/645) [`f0a7fa7`](https://github.com/stella/anonymize/commit/f0a7fa72f8db4f99c77494bae67523494b2e3531) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Validate rewrite plan values at untyped boundaries while preserving the existing replacement and location checks.

  Preserve underlying native file errors and validate dynamically loaded filesystem bytes before preparing WASM pipeline packages.

  Infer dictionary loader types, preserve CLI error causes, and validate PDF cleanup failures without unsafe exception annotations.

- [#592](https://github.com/stella/anonymize/pull/592) [`c3d40e1`](https://github.com/stella/anonymize/commit/c3d40e1d13ddea6586cd43491c694da648187d57) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Share Linux libc detection between the native SDK and build tooling, treating empty glibc version markers as musl.

- [#591](https://github.com/stella/anonymize/pull/591) [`80f90b3`](https://github.com/stella/anonymize/commit/80f90b3ebc4f0848cc3356a57e1d032719a8be09) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Validate native and WebAssembly JSON response shapes before exposing typed SDK values.

- [#583](https://github.com/stella/anonymize/pull/583) [`470a2ae`](https://github.com/stella/anonymize/commit/470a2ae238c0ab2b0db3b90285eddd2bc672d865) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Build native and WebAssembly runtimes with Rust 1.99.0 and update adapter and PDF iteration for its stable lint rules.

## 3.0.7

No changes in this release.

## 3.0.6

### Patch Changes

- [#543](https://github.com/stella/anonymize/pull/543) [`24d2121`](https://github.com/stella/anonymize/commit/24d2121be384e6b005fae3f7b154b0745355dd17) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Compound surnames joined by a non-breaking hyphen, an en dash or a backtick
  apostrophe are redacted in full, as are legal-form organization names
  spelled with an iteration mark (`佐々木`), ending in a combining mark, or
  mixing scripts inside delimiters (`<<Tarsk紫苑 GmbH>>`).

## 3.0.5

### Patch Changes

- [#540](https://github.com/stella/anonymize/pull/540) [`41eae7b`](https://github.com/stella/anonymize/commit/41eae7b35f1647fab24d0eb6e426b3931bddfe9e) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Redaction spans keep to their entity. In scripts written without spaces
  (Japanese, Chinese, Korean, Thai, Lao, Khmer, Myanmar) a span stays on the
  matched characters instead of growing over the surrounding run, and every
  span starts and ends on a grapheme cluster boundary, so no combining mark is
  split off. A name or legal-form organization inside delimiters (`<<…>>`,
  `«…»`, `„…“`, `「…」`, `（…）`, quotes) leaves the closing delimiter in place,
  and person and legal-form name scans stop where Latin-script text meets an
  unspaced script.

## 3.0.4

### Patch Changes

- [#538](https://github.com/stella/anonymize/pull/538) [`da874cc`](https://github.com/stella/anonymize/commit/da874cce51e57fe2532785f1997bcd3557a89757) Thanks [@jan-kubica](https://github.com/jan-kubica)! - A gazetteer spelling given under several labels now takes the first of them
  that the pipeline searches for (its `labels`, then the labels hotword rules
  reclassify into them; the alphabetically first without a label filter), so the
  label no longer depends on entry order and a kept label always wins.
  Spellings that differ only in case or diacritics count as one for this.

  Exact gazetteer hits and custom deny-list hits are now redacted whatever the
  pipeline's `threshold`; typo hits keep it. Names glued to Hangul Jamo,
  halfwidth Katakana, and the other blocks of scripts written without spaces now
  match like names glued to CJK ideographs.

  A spelling that a kept `person` label names keeps matching surname first
  (`Smith, John`) when it is reported under another label. Gazetteer data gains a
  `person_forms` field, so the prepared package schema moves to 16 and prepared
  packages need rebuilding.

- [#535](https://github.com/stella/anonymize/pull/535) [`9e0ec02`](https://github.com/stella/anonymize/commit/9e0ec02b9b84e882382baf8c8a9c42782f5e2991) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Inside template placeholders `<<…>>`, `{{…}}` and `[[…]]`, a name glued to
  digits (`[[Zeta2024]]`, `[[McDonald2024]]`, `[[Jan van Dijk2024]]`) is now
  matched when it is spelled as its gazetteer entry spells it, as a supported
  inflected form of it (`[[McDonalda2024]]`), or in the same capitalization.
  Entries in scripts without letter case (`[[محمد2024]]`, `{{東京2024}}`) match
  on their own spelling. A field spelled otherwise (`<<token:zeta9>>`,
  `{{acme_01}}`) is still not matched.

- [#537](https://github.com/stella/anonymize/pull/537) [`82b5bb8`](https://github.com/stella/anonymize/commit/82b5bb8f1066fc249346454ea7aa3b871f6007d9) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Inside template placeholders, a gazetteer entry written in Georgian
  (`[[თბილისი2024]]`) now matches on its own spelling when digits are glued to
  it, like entries in other scripts without letter case.

## 3.0.3

### Patch Changes

- [#531](https://github.com/stella/anonymize/pull/531) [`722af38`](https://github.com/stella/anonymize/commit/722af38ff0f24acd0f828a794d52d35de938ca96) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Improve gazetteer name matching for short names and template placeholders.

  - A five-letter entry spelled as a proper noun (`Orbis`, `ORBIS`) now also
    matches a one-letter substitution typo (`Orbys`) on a whole token in the
    same case that does not open a sentence. Lowercase words (`orbit`) and
    shorter entries still match only exactly.
  - Inside template placeholders `<<…>>`, `{{…}}` and `[[…]]`, a name glued
    to digits or joined to a numbered field (`<<token:zeta9>>`) is not
    matched; a plain name inside them (`[[Jan Novák]]`) still is.
  - A gazetteer entry that is also a common word (`Mark`, `Will`, `Grant`) is
    always redacted where it stands as its own token, for every label.

## 3.0.2

### Patch Changes

- [#526](https://github.com/stella/anonymize/pull/526) [`82d7e81`](https://github.com/stella/anonymize/commit/82d7e81afa83628045e2cd799d0d4aa4c4c561b7) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Improve gazetteer name matching.

  - Match entries as whole words, folded for letter case and diacritics in both
    directions, and surname-first person names (`Dvořáková, Marie`). When Czech
    or Slovak is in the content-language scope (or no scope is set), Czech and
    Slovak case forms and feminine and possessive surname forms match too.
  - Keep leading and trailing punctuation of an entry (`C++`, `@alice`) part of
    its match.
  - Match a company entry with or without its legal form, in any spacing or
    comma variant (`s.r.o.`, `s. r. o.`, `spol. s r.o.`, `a. s.`).
  - Accept fuzzy matches only on token boundaries, with an edit distance scaled
    to the entry's length; entries shorter than six letters and entries with
    digits match only exactly.
  - Never match inside identifier-shaped tokens such as hashes, UUID parts,
    base64 runs, or markers, while names next to numbers, years, or words
    (`Acme/2024`, `novak2@acme.cz`, `Novak_smlouva_2024.pdf`) still match.
  - Extend a match only over a following legal form.

  Prepared packages carry a new gazetteer field; rebuild persisted packages.

## 3.0.1

### Patch Changes

- [#507](https://github.com/stella/anonymize/pull/507) [`50d8643`](https://github.com/stella/anonymize/commit/50d8643004d32b2f3fbc146128f8b0e918447342) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Preserve UTF-8 byte offsets when coreference resolution re-merges entities whose display whitespace was normalized.

## 3.0.0

### Patch Changes

- [#498](https://github.com/stella/anonymize/pull/498) [`ae4f209`](https://github.com/stella/anonymize/commit/ae4f20977da5952ede8fae272330845ba8b149c2) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Require Bun 1.4.1 or newer for the native runtime.

## 2.9.1

### Patch Changes

- [#481](https://github.com/stella/anonymize/pull/481) [`76819ab`](https://github.com/stella/anonymize/commit/76819abeeee1a124370334930b909bbd7c86df89) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Classify all-caps lines once per line, index deny-list surname evidence per
  document, and bound redaction and restoration text at shared core boundaries.

- [#494](https://github.com/stella/anonymize/pull/494) [`090640c`](https://github.com/stella/anonymize/commit/090640ce37b3ced858f62c5a4b3a5b20dbe61da2) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect multi-scalar names from uncased scripts in reviewed person-value fields.

- [#480](https://github.com/stella/anonymize/pull/480) [`4508a68`](https://github.com/stella/anonymize/commit/4508a685c2c98aa0ff8b5a4d80c9d440d895ec46) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Close seven detection gaps that let a value survive redaction.

  - Treat a dash as a compound edge only when a word character sits on its far
    side. A closed-up attribution ("—John Smith") was read as a hyphen compound,
    which discarded the given name for lacking a name-bearing partner and left the
    surname as an unsupported single token.
  - Accept language-scoped unit designators without the abbreviating dot. The
    vocabulary carries only "apt.", "ste." and friends, and the lookup was exact,
    so "Apt 5" did not register as a unit component and the address span ended at
    the preceding city.
  - Keep legal-form organizations on all-caps lines. The boilerplate veto reads
    line shape, so a party named in an all-caps clause was dropped once 20 letters
    sat outside it; a legal-form suffix now outweighs that prose heuristic while
    numbered and long headings remain rejected.
  - Strip a leading person-value label before the person name. A configured label
    at offset 0 ("Name: Jane Roe") left no prefix to check, so the whole trigger
    match was discarded; non-person fields remain barriers.
  - Scope US state abbreviations to the resolved country set. An empty or
    region-only deny-list scope loaded the matching cities while yielding no state
    list, which removed the STATE ZIP address-tail evidence.
  - Keep both halves of an address that a barrier entity splits. A case number,
    date, or person between the street and the city divides the seed cluster,
    which is what keeps that entity out of the address span; each half was then
    judged alone, and a street with no city beside it fell below the two-kind
    evidence floor and was dropped. Paragraph, prose, and distance barriers still
    separate unrelated evidence.
  - Redact URL-shaped tokens that fail to parse. `new URL()` throws on shapes such
    as `https://internal.corp:port/path`; the replacer returned those verbatim and
    reported no redaction.

## 2.9.0

### Minor Changes

- [#479](https://github.com/stella/anonymize/pull/479) [`21cc2c5`](https://github.com/stella/anonymize/commit/21cc2c594e68b7a6a22f9c82330fea8dd6f28b8f) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add the cross-runtime `createPipeline` API with exact single-language,
  multi-language, and all-language selection.

## 2.8.3

### Patch Changes

- [#472](https://github.com/stella/anonymize/pull/472) [`6adf841`](https://github.com/stella/anonymize/commit/6adf841c8e90be759f9a0ea63f97d49e9da2d935) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Preserve validated session, document, and tool-result types across internal runtime boundaries.

## 2.8.2

### Patch Changes

- [#470](https://github.com/stella/anonymize/pull/470) [`de387c5`](https://github.com/stella/anonymize/commit/de387c598d97eca428f510a64ebe6aaa8d398db9) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Improve contextual identifier and legal-form detection, and avoid unnecessary written-email scans.

## 2.8.1

### Patch Changes

- [#462](https://github.com/stella/anonymize/pull/462) [`1dc18b9`](https://github.com/stella/anonymize/commit/1dc18b973f9389483f479f6dcacf052189af56d4) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Embed the matching native sidecar in Bun standalone executables and export pipeline contexts from the native package.

- [#463](https://github.com/stella/anonymize/pull/463) [`e0edb97`](https://github.com/stella/anonymize/commit/e0edb973712214e149e9515a1c643185b5c07837) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Ship the canonical Apache-2.0 license and NOTICE in every runtime package, and
  require the corrected `@stll/anonymize-data` 0.0.10 release.

## 2.8.0

### Minor Changes

- [#461](https://github.com/stella/anonymize/pull/461) [`aa921dc`](https://github.com/stella/anonymize/commit/aa921dcbc29c97d30b8bee8ea1904c4baf89949a) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect bounded defined-term aliases and language-scoped legal-notice person fields,
  and improve resolver and multilingual address-boundary scaling.

### Patch Changes

- [#457](https://github.com/stella/anonymize/pull/457) [`40a3bff`](https://github.com/stella/anonymize/commit/40a3bff127df2016b7a05cd16949ef2bd127b542) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Publish reversible CLI key files with owner-only permissions on Linux and fail
  closed on platforms where filesystem ACLs cannot be verified.

- [#460](https://github.com/stella/anonymize/pull/460) [`c634939`](https://github.com/stella/anonymize/commit/c6349393e77438f99a18e81c8c27de3a329b3316) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Require Bun 1.4 or newer, use its native N-API binding, and stop installing the
  browser WASM runtime with Node.js and Bun packages.

## 2.7.8

### Patch Changes

- [#455](https://github.com/stella/anonymize/pull/455) [`b184ff7`](https://github.com/stella/anonymize/commit/b184ff77269a3831af4537713f33f2f1a0c97156) Thanks [@jan-kubica](https://github.com/jan-kubica)! - A list separator directly before an and-connector closes a legal-form organization name (`…Priya Ramanathan, and Northwind Capital Partners LLC` yields `Northwind Capital Partners LLC`).

## 2.7.7

### Patch Changes

- [#453](https://github.com/stella/anonymize/pull/453) [`7813b99`](https://github.com/stella/anonymize/commit/7813b9928aeec0cf79f8da0acabad39388264919) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Monetary amounts: detect attached lowercase magnitude shorthand (`$25m`, `£500k`, `$25mm`), the English `B` and `MM` abbreviations (`$1.5B`, `$25 MM`), abbreviated magnitudes followed by a period before the currency (`12,5 Mio. Euro`), dash-joined ranges (`USD 10-15 million`), and free-standing written-out English amounts (`twenty-five million dollars`, `a million dollars`). Amount-prefix triggers such as `in the amount of`, `ve výši`, and `in Höhe von` now stop after the amount instead of extending to the next comma or sentence end.

  Organizations: with an English-only language scope the legal-form name walk no longer bridges prose between two capitalized words (`Northwind Ventures LLC invested in Acme Holdings Ltd.` is two organizations, not one), and grouped numbers (`45,000,000`) are never absorbed as the head of an organization name.

## 2.7.6

## 2.7.5

### Patch Changes

- [#444](https://github.com/stella/anonymize/pull/444) [`c0b4bcf`](https://github.com/stella/anonymize/commit/c0b4bcf140f4edb15797d1928d727dc5ce3a2b3f) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect checksum-valid ICAO TD1/TD3 machine-readable zones and payment card track records.

## 2.7.4

### Patch Changes

- [#442](https://github.com/stella/anonymize/pull/442) [`179ddf7`](https://github.com/stella/anonymize/commit/179ddf783fd927d4396171bc1db5d03c63df19be) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Reduce the first-call cost of shipped pipelines by parallelizing lazy regex initialization.

## 2.7.3

### Patch Changes

- [#434](https://github.com/stella/anonymize/pull/434) [`8d4526e`](https://github.com/stella/anonymize/commit/8d4526e1c2bc0a485b713cb107683755a128ce05) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Use one runtime-neutral session plan state machine across the Node, Python, and
  browser bindings.

## 2.7.2

### Patch Changes

- [#430](https://github.com/stella/anonymize/pull/430) [`158416a`](https://github.com/stella/anonymize/commit/158416a22f787f157e02976548c0dbbfef2b66b4) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Use the shared namespace-aware WordprocessingML scanner for bounded DOCX
  extraction while preserving structural locations, contexts, and UTF-16 offsets.

## 2.7.1

### Patch Changes

- [#427](https://github.com/stella/anonymize/pull/427) [`a4ac8c5`](https://github.com/stella/anonymize/commit/a4ac8c57d606c55a79951147772e4fafb39071f9) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Require `@stll/anonymize-data` 0.0.9, which moves the city API to a `./cities`
  subpath. The city loader map holds one literal `import()` per covered country,
  so bundling anything from the data package root emitted all 237 city chunks
  (~815 KiB) even for a consumer that only loaded name dictionaries.

- [#428](https://github.com/stella/anonymize/pull/428) [`32da9d3`](https://github.com/stella/anonymize/commit/32da9d38100aef12f9eb7fb105644dd7731376cb) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Stop an address span absorbing the sentence that precedes it. A city name that is also an ordinary word (`Send`, `Post`) seeded an address, and the seed cluster bridged the prose between it and a nearby street word, so `Send it to 14 Rue de la Paix.` produced the whole sentence as one address. Two ordinary words between two address seeds now end the cluster, but only while the cluster has not yet reached a street word: once it has, everything up to the destination is street-name material, so lowercase names and non-English connectives (`10 rue de la paix et de la liberté, Paris`) still join. Standalone street spans also bound their left edge the way they already bound the right: the walk only crosses street-name words and only when it reaches the house number that opens the address. House numbers now accept a unit letter (`221B Baker Street`).

## 2.7.0

### Minor Changes

- [#424](https://github.com/stella/anonymize/pull/424) [`6e0d1e1`](https://github.com/stella/anonymize/commit/6e0d1e16f678af15f61d708eee0a2465ff8199fd) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add opt-in standalone street detection. `PipelineConfig.standaloneStreetDetection` defaults to `"off"`; `"houseNumberAnchored"` accepts a street-type word with a house number directly beside it in either order (`14 Rue de la Paix`, `Hauptstraße 5`, `123 Main Street`) with no known-city anchor. A bare street name with no number never fires, the mode only recognizes the street types of the pipeline's selected languages, and it carries that vocabulary so compound names (`Hauptstraße`) the whole-word street-type automaton cannot see are matched by their tail.

  `addressSeedData` gains one optional field, so the prepared-package schema version moves from 7 to 8: a package built by an earlier version is now rejected rather than decoded against an incompatible layout, and persisted `.stlanonpkg` artifacts must be rebuilt. The frozen assemble oracle digests are regenerated for the same reason; no other assembled field changes.

### Patch Changes

- [#424](https://github.com/stella/anonymize/pull/424) [`6e0d1e1`](https://github.com/stella/anonymize/commit/6e0d1e16f678af15f61d708eee0a2465ff8199fd) Thanks [@jan-kubica](https://github.com/jan-kubica)! - End an address span at the city that completes its destination. Right-expansion kept walking past the city to the next unrelated boundary, so a return address absorbed the prose after it ("14 Rue de la Paix, Paris, and Meridian Capital", "..., Paris last year" now both end at "Paris"). A postal code following the city is itself an address seed, so it still joins the span.

- [#423](https://github.com/stella/anonymize/pull/423) [`def8bc9`](https://github.com/stella/anonymize/commit/def8bc901a659426df257079f987ccc2f75ef4b4) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Require `@stll/anonymize-data` 0.0.8, whose city dictionaries load through
  literal `import()` specifiers. The previous computed specifier was invisible
  to bundlers, so bundled consumers silently received empty city lists and
  under-redacted places.

## 2.6.3

### Patch Changes

- [#403](https://github.com/stella/anonymize/pull/403) [`d3363c3`](https://github.com/stella/anonymize/commit/d3363c3e7d4a09a922778b0189866e1d745638aa) Thanks [@cursor](https://github.com/apps/cursor)! - Reject section-marker addresses and numbered page footers misclassified as organizations.

- [#417](https://github.com/stella/anonymize/pull/417) [`90b3834`](https://github.com/stella/anonymize/commit/90b3834436c92925ab717ee827d681036e0420ab) Thanks [@cursor](https://github.com/apps/cursor)! - Drop two EDGAR employment-agreement false positives: person spans ending in
  configured defined-term heads such as `Job Description`, and city-list address
  hits ending in a language-scoped non-address head such as `Independence Day`.

- [#404](https://github.com/stella/anonymize/pull/404) [`68672ea`](https://github.com/stella/anonymize/commit/68672eacc8bc6dc89c285ec5a3fe360336b65296) Thanks [@cursor](https://github.com/apps/cursor)! - Keep soft-wrapped EDGAR person surnames and title-case issuer names intact, and reclassify soft-wrapped US city headwords that were labeled as people.

- [#416](https://github.com/stella/anonymize/pull/416) [`b561bac`](https://github.com/stella/anonymize/commit/b561bac2edc4e9e0205e1958fc826e42d7183d6b) Thanks [@cursor](https://github.com/apps/cursor)! - Detect title-led person names whose surname is written in uppercase even when
  that surname is absent from dictionary evidence (for example
  `Ing. Firstname SURNAME` and hyphenated trading forms like `SURNAME-VL`).

## 2.6.2

### Patch Changes

- [#418](https://github.com/stella/anonymize/pull/418) [`d77a69b`](https://github.com/stella/anonymize/commit/d77a69b5d4b97105cff3fe1fde1d00201dda8102) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add a lazy, shared NFC document-rule view with safe original-offset mapping.

## 2.6.1

### Patch Changes

- [#414](https://github.com/stella/anonymize/pull/414) [`deb2d7c`](https://github.com/stella/anonymize/commit/deb2d7c3c2dd346589478fd8191bea088a1563b7) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Make incremental document-rule analysis update only edited blocks and affected neighborhoods.

## 2.6.0

## 2.5.0

### Minor Changes

- [#398](https://github.com/stella/anonymize/pull/398) [`2414231`](https://github.com/stella/anonymize/commit/2414231ba7f016787c10ca66fd6b40b71a10d251) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add an agent-native CLI/MCP surface and Bun runtime support.

  - Structured tool-error envelope `{error:{code,message,hint,retryable}}` across the
    MCP, a distinct CLI exit code per code, budgeted `initialize` instructions, and a
    local, offline `send_feedback` tool / `anonymize feedback` command that sanitizes
    the text and returns a prefilled GitHub issue URL the human submits (no network
    call). anonymize has no destructive tools, so there is no confirm gate.
  - Run the native pipeline under Bun via the `@stll/anonymize-wasm` binding, exposed
    through `@stll/anonymize/native-runtime` (`preloadNativeBinding`): the NAPI addon
    calls `uv_get_osfhandle`, which Bun does not implement, so under Bun the wasm
    binding is installed as the loader backend. A no-op on Node.

### Patch Changes

- [#399](https://github.com/stella/anonymize/pull/399) [`83d58ef`](https://github.com/stella/anonymize/commit/83d58efecb0e8f0ef9161bc7568d8c397b5072ab) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep the complete native pipeline near-linear on dense documents by routing
  detector dependencies, spatial entity lookups, hotword windows, and resolution
  analysis through shared indexed runtime contracts.

## 2.4.2

### Patch Changes

- [#372](https://github.com/stella/anonymize/pull/372) [`e019d1d`](https://github.com/stella/anonymize/commit/e019d1dee10a76660fd7cf041dfffe165acc1c24) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Stop address expansion at contextual delivery or notice phrases after an address. Conjunctions remain per-language grammar and only become boundaries when composed with a same-language address-exit follower, preserving address components such as `Suite A and B`.

- [#367](https://github.com/stella/anonymize/pull/367) [`458db0a`](https://github.com/stella/anonymize/commit/458db0a9c9b4eaa778af93be4e453c8057365f24) Thanks [@cursor](https://github.com/apps/cursor)! - Reject birth-number detections that contain no digits, and trim trailing letterhead bullets from entity values.

- [#386](https://github.com/stella/anonymize/pull/386) [`8bb15b6`](https://github.com/stella/anonymize/commit/8bb15b632af0c045fdfd87559e9a330fa802cad1) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Consume complete space-separated clinical identifiers and accept localized quotation marks as identifier boundaries.

- [#384](https://github.com/stella/anonymize/pull/384) [`9ed1c05`](https://github.com/stella/anonymize/commit/9ed1c05d6cfb06ef66d7a6be4ed7935a4fa87fca) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect labeled medical-record, patient, and health-card identifiers in every supported content language. Consume complete bounded alphanumeric identifier values and reject partial-token redactions.

- [#383](https://github.com/stella/anonymize/pull/383) [`3073898`](https://github.com/stella/anonymize/commit/3073898db52a5b178efac30cffc37875f3b81b13) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect EDGAR notice-block counsel names whose unambiguous given names were missing from the scoped English first-name corpus.

- [#391](https://github.com/stella/anonymize/pull/391) [`9821929`](https://github.com/stella/anonymize/commit/982192969e618a49ea5989ce6961ce68d33e89f2) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Recognize English legal-notice exit phrases after addresses without applying that grammar to other language scopes.

- [#396](https://github.com/stella/anonymize/pull/396) [`e1ca10d`](https://github.com/stella/anonymize/commit/e1ca10d4260fb4911fedfa921d0cc96687803449) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Require the independently versioned data package that contains the language
  and clinical data shipped with this release.

- [#393](https://github.com/stella/anonymize/pull/393) [`ae46b72`](https://github.com/stella/anonymize/commit/ae46b720c37dd7b5c84fbe419971ff3b7df8db0e) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep legal-form detection responsive in large documents by indexing suffixes
  used to separate organization lists instead of exhaustively rescanning them.

- [#377](https://github.com/stella/anonymize/pull/377) [`aaff4d7`](https://github.com/stella/anonymize/commit/aaff4d7e369eb3b76f420a648f53a7a698011d11) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect person names in structured contract-party fields while rejecting role titles and organization values.

- [#390](https://github.com/stella/anonymize/pull/390) [`a66cd04`](https://github.com/stella/anonymize/commit/a66cd04e2fd0af5ab6c54cac0bbf6efd03edc492) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Move the last two hardcoded false-positive vocabularies into per-language data: building unit designators (`unit-designators.json`) and in-name connective words (`in-name-connectors.json`). Both are now threaded through the prepared config's false-positive filters instead of inline Rust consts. Behavior-neutral (same word sets). The `check:vocab` gate now also skips Rust `#[cfg(test)]` modules so test fixtures do not trip it, and its allowlist no longer carries any migration debt.

- [#388](https://github.com/stella/anonymize/pull/388) [`d937fd6`](https://github.com/stella/anonymize/commit/d937fd67b08a3ee73e4af7e67c656c95edeb6af4) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Remove redundant hardcoded sentence-verb and address-stop seeds. First-name stopword exclusions now come only from the effective language-scoped name corpus, preventing one language's names from changing another language's deny-list behavior.

- [#381](https://github.com/stella/anonymize/pull/381) [`b8adef9`](https://github.com/stella/anonymize/commit/b8adef93d03260f736f5e642bacbfbcf7842fd3b) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect organization names containing non-ASCII characters before short legal forms such as AG, SA, and SE while keeping short-form ambiguity scoped to the configured content language.

- [#392](https://github.com/stella/anonymize/pull/392) [`cced835`](https://github.com/stella/anonymize/commit/cced8358593a4381d7323a26ad7bad99547b69af) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add sourced English first-name coverage for Kai and Sam.

## 2.4.1

### Patch Changes

- [#360](https://github.com/stella/anonymize/pull/360) [`6469935`](https://github.com/stella/anonymize/commit/64699354e210eed7eadaa2650d06fd195942c5c6) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep state-backed and state-less ZIP+4 context lookups responsive on large
  documents by querying only context seeds inside the bounded text window.

- [#351](https://github.com/stella/anonymize/pull/351) [`20071a8`](https://github.com/stella/anonymize/commit/20071a8a8d0841cb1c7bf1a7dd41f183966f0ab3) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect explicitly labelled U.S. Social Security numbers in English text while rejecting impossible values, mixed separators, and non-ASCII digits.

- [#358](https://github.com/stella/anonymize/pull/358) [`bf1eda3`](https://github.com/stella/anonymize/commit/bf1eda396973bc04986c75cb6b5ec63214e24799) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep address-seed clustering responsive on large legal documents by indexing
  non-address entity barriers instead of rescanning every entity between seeds.

- [#355](https://github.com/stella/anonymize/pull/355) [`3e95d22`](https://github.com/stella/anonymize/commit/3e95d22a8768539b539fdbb39df6e1e5d4d8e88f) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep address-context redaction responsive on large legal documents by bounding
  header scans and limiting proximity checks to nearby entities.

- [#361](https://github.com/stella/anonymize/pull/361) [`4f5140f`](https://github.com/stella/anonymize/commit/4f5140fbaddbb69aafa68dec98bd06c4b2b7a45e) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep partial-word and adjacent-span boundary resolution responsive for large
  candidate sets by indexing cross-label positions instead of rescanning every
  span.

- [#358](https://github.com/stella/anonymize/pull/358) [`bf1eda3`](https://github.com/stella/anonymize/commit/bf1eda396973bc04986c75cb6b5ec63214e24799) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep postal-code address seeding responsive on large legal documents by
  bounding UTF-16 proximity checks and indexing existing seed coverage.

- [#361](https://github.com/stella/anonymize/pull/361) [`4f5140f`](https://github.com/stella/anonymize/commit/4f5140fbaddbb69aafa68dec98bd06c4b2b7a45e) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Keep overlap resolution scalable when documents contain many disjoint detections.

## 2.4.0

### Minor Changes

- [#338](https://github.com/stella/anonymize/pull/338) [`3923dbe`](https://github.com/stella/anonymize/commit/3923dbe6d0b1fe202e1a3a23a54166aee5885d64) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add a bounded, cross-runtime PDF structure and coverage inspection contract.
  Inventory forms, annotations, attachments, metadata, JavaScript, XFA, optional
  content, signatures, and image objects without claiming that inspection or an
  opaque rectangle overlay anonymizes a PDF.

- [#331](https://github.com/stella/anonymize/pull/331) [`97cdfff`](https://github.com/stella/anonymize/commit/97cdfff8cf42851e2f7d5d1b866cfadfaaa5dbc0) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add provider-neutral, digest-bound ExternalDetectionBatch v1 conversion across
  all core runtime bindings, including Node.js, Python, and browser/WASI.

- [#342](https://github.com/stella/anonymize/pull/342) [`41f440c`](https://github.com/stella/anonymize/commit/41f440c19ab7b8cebe59f4cbb2c2dcda47b4dd67) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Add a fail-closed, provider-neutral PDF raster anonymization contract with
  exact Node and Python document-profile parity. The surface emits a verified,
  fresh image-only PDF and never retains source PDF objects or hidden content.

### Patch Changes

- [#350](https://github.com/stella/anonymize/pull/350) [`a8ffd9b`](https://github.com/stella/anonymize/commit/a8ffd9be1ad3115ae0f405d5eb0880589377a98a) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Require language-scoped form-field labels and legal role heads so all-caps surnames remain redacted, configured legal-document labels stay outside person entities, and one language's party vocabulary cannot suppress another language's entities.

- [#328](https://github.com/stella/anonymize/pull/328) [`6b547a1`](https://github.com/stella/anonymize/commit/6b547a1e675ba5219d3a97de7d2a6b5213ebad7c) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Improve email and phone recall with bounded international and NANP validation.

- [#343](https://github.com/stella/anonymize/pull/343) [`ac27bc1`](https://github.com/stella/anonymize/commit/ac27bc1b620d847daadcd8559919258867c7e8bb) Thanks [@cursor](https://github.com/apps/cursor)! - Detect soft-wrapped law-firm names with a jurisdiction marker before LLP.

- [#341](https://github.com/stella/anonymize/pull/341) [`ed699d9`](https://github.com/stella/anonymize/commit/ed699d932ce40c5ca5749b6235146b713eba78b6) Thanks [@cursor](https://github.com/apps/cursor)! - Reject form-field-shaped person trigger values so trailing role titles do not emit the next labelled field (for example IČO:/EIN:) as a person.

- [#326](https://github.com/stella/anonymize/pull/326) [`db7c4d1`](https://github.com/stella/anonymize/commit/db7c4d1908750585e4e294e380cb826a36b48375) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Preserve country ISO-code and variant metadata across prepared-config assembly
  and package roundtrips, and enforce exact fail-closed TypeScript/Rust config
  parity.

- [#348](https://github.com/stella/anonymize/pull/348) [`984c7bb`](https://github.com/stella/anonymize/commit/984c7bb6b8d2c8ec7855af67b104bd8c2e4b0b38) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Harden external detection batches with bounded sparse offset conversion,
  strict provider metadata, and exact Node, Python, WASI, and browser parity.

## 2.3.0

### Minor Changes

- [#325](https://github.com/stella/anonymize/pull/325) [`6ae6b7b`](https://github.com/stella/anonymize/commit/6ae6b7bf6107d221e2d00e6ab9bddd464637920d) Thanks [@berticeek](https://github.com/berticeek)! - Detect more identifier types across languages: international court case numbers (ECLI, UK neutral citations, US docket numbers), additional German phone formats and tax IDs, Hungarian personal numbers, SWIFT/BIC codes, and US ZIP codes, plus keyword triggers for passport numbers, company-registration numbers, and Czech land-parcel and reference numbers.

- [#306](https://github.com/stella/anonymize/pull/306) [`dab5a5d`](https://github.com/stella/anonymize/commit/dab5a5d0b2855e0684ceac8d0d70e5ebc5ac234f) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Publish versioned runtime parity profiles and public capability surfaces in the capability manifest, with CI gates for Node.js, Python, WASM, and DOCX adapters. Add bounded DOCX extraction, rewrite, transactional anonymization, and restoration to the Python binding.

### Patch Changes

- [#321](https://github.com/stella/anonymize/pull/321) [`1d5a1d0`](https://github.com/stella/anonymize/commit/1d5a1d0e8f4d9d89be949e1074cd3e407ccc5c41) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect day-month dates without a year while rejecting invalid calendar days
  and keeping lowercase month ambiguities scoped to their language vocabulary.

- [#318](https://github.com/stella/anonymize/pull/318) [`f74669b`](https://github.com/stella/anonymize/commit/f74669ba7ca7611d22baaafd71251e8bb39c734b) Thanks [@cursor](https://github.com/apps/cursor)! - Keep Attn notice-block people intact when given names are missing from the scoped English corpus and when middle-initial counsel names overlap US city tokens.

- [#303](https://github.com/stella/anonymize/pull/303) [`d8d415b`](https://github.com/stella/anonymize/commit/d8d415b73081aac38ca5d3b190a237e372d3a557) Thanks [@cursor](https://github.com/apps/cursor)! - Keep dotted middle initials inside EDGAR person spans for honorific notice names, deny-list given+surname extension, and dual `/s/` signatures on one line.

- [#323](https://github.com/stella/anonymize/pull/323) [`9683503`](https://github.com/stella/anonymize/commit/96835036dd4c47d246d4237d9e7476c9d58b9e2a) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Detect named courts, agencies, ministries, offices, law firms, and other institutional organizations without requiring a corporate legal-form suffix.

- [#302](https://github.com/stella/anonymize/pull/302) [`b4d8986`](https://github.com/stella/anonymize/commit/b4d89868988c467d20e6d5f5a860235e04464a95) Thanks [@cursor](https://github.com/apps/cursor)! - Classify person-shaped values after organization-labelled party-role triggers from the shared vocabulary as people, while keeping institutions and legal-form companies as organizations.

- [#317](https://github.com/stella/anonymize/pull/317) [`4016556`](https://github.com/stella/anonymize/commit/4016556b0d63d3e534722ac2e8e8eb1023a6cd1a) Thanks [@cursor](https://github.com/apps/cursor)! - Stop person spans at signature-stamp phrases and colon-tied form-field labels. The vocabulary is language-keyed data in `signature-detection.json` and is applied once, in the resolution boundary pass, instead of per detector.

- [#312](https://github.com/stella/anonymize/pull/312) [`2b205ad`](https://github.com/stella/anonymize/commit/2b205adcc78721340aa233fb9d259c614a908e2c) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Route Node and Python DOCX extraction through one bounded Rust core, with archive-wide fail-fast budgets and fail-closed package inventory.

- [#314](https://github.com/stella/anonymize/pull/314) [`315b963`](https://github.com/stella/anonymize/commit/315b963107fd6da567d14beac69b85f0575e9a0a) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Route DOCX restoration planning through the shared Rust core while preserving stable Node and Python error categories.

- [#313](https://github.com/stella/anonymize/pull/313) [`431611c`](https://github.com/stella/anonymize/commit/431611c978e8c8ac425357af1a42d4534e46f7c7) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Route Node and Python DOCX rewriting through the shared bounded Rust core while preserving stable adapter contracts.

## 2.2.0

### Minor Changes

- [#295](https://github.com/stella/anonymize/pull/295) [`956d098`](https://github.com/stella/anonymize/commit/956d0989dcd51fd7a45c36076813392112a6bfb6) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Migrate the prepared-package payload codec from the unmaintained `bincode` (RUSTSEC-2025-0141) to `postcard`, and bump every `.stlanonpkg` format version. Packages built by earlier releases are rejected with the typed "unsupported version" error; rebuild persisted packages with `stella-anonymize-build-native-package` or `prepareNativePipelinePackage` after upgrading. The bundled default packages are rebuilt automatically at release time, so callers using `getDefaultNativePipeline` are unaffected.

- [#293](https://github.com/stella/anonymize/pull/293) [`32807bb`](https://github.com/stella/anonymize/commit/32807bb416854e5dce169e2f2cacd9237ed5f4ce) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Remove the deprecated `PipelineConfig.enableNer` field. The native pipeline never implemented NER and always rejected `true`; typed callers that still pass `enableNer: false` should delete the line. Untyped callers that pass `enableNer: true` keep failing fast through `assertNativePipelineSupported`. Configs serialized with the old field (existing prepared packages) continue to load; the stale key is ignored.

### Patch Changes

- [#296](https://github.com/stella/anonymize/pull/296) [`eeef356`](https://github.com/stella/anonymize/commit/eeef356715307cda6c0c5e425c5fc9f3e0a317bb) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Bound regex backtracking in trigger matching. Configuration-supplied
  `match-pattern` trigger patterns are now built through a single wrapper that
  prefers the linear-time `regex` engine and only falls back to `fancy_regex`
  (with an explicit backtrack limit) for patterns that genuinely need lookaround
  or backreferences. A pathological pattern/input pair now fails with a typed
  error instead of consuming unbounded CPU, closing a ReDoS vector; ordinary
  patterns match identically.

- [#292](https://github.com/stella/anonymize/pull/292) [`39f4deb`](https://github.com/stella/anonymize/commit/39f4deb5f6011d8953585ff3656c53058dc13f73) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Remove unused runtime dependencies (`@huggingface/tokenizers`, `@stll/stdnum`, `@stll/text-search`) left over from the removed TypeScript detection pipeline. ID validation, search, and tokenization live in the Rust core; these packages were no longer imported anywhere but still installed for every consumer.

- [#301](https://github.com/stella/anonymize/pull/301) [`9f53741`](https://github.com/stella/anonymize/commit/9f53741e4ca9d847097fa342fecb2693b6e3a091) Thanks [@cursor](https://github.com/apps/cursor)! - Detect dictionary-backed and Czech feminine surnames written in uppercase,
  including in compacted native packages.

- [#300](https://github.com/stella/anonymize/pull/300) [`d6a8fd9`](https://github.com/stella/anonymize/commit/d6a8fd9fa2d096423afbcd7e0f558bfee17840bb) Thanks [@cursor](https://github.com/apps/cursor)! - Improve EDGAR contract person recall and precision: reject person-name fragments inside hyphen compounds such as the "Frank" in "Dodd-Frank" (while keeping hyphenated place names), stop attaching generational Roman numerals as city districts after a personal-name prefix, reject street-containing statute titles as addresses, and add English name-corpus entries for common notice-block contacts.

- [#291](https://github.com/stella/anonymize/pull/291) [`33c533a`](https://github.com/stella/anonymize/commit/33c533a60a4937213e557aec05c37d11f4d78731) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Improve English person recall for counsel names in notice blocks, reject allow-listed single-token person triggers such as "Shares", and soft-wrap jurisdiction phrases across a single line break.

- [#288](https://github.com/stella/anonymize/pull/288) [`b90de58`](https://github.com/stella/anonymize/commit/b90de58df6d09cec68d72ce810b2dd07fe5a5694) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Bound the previously unbounded default-pipeline and shared prepared-package
  caches with LRU eviction, and normalize the default-pipeline cache key so
  locale aliases that resolve to the same bundled package no longer each retain a
  distinct entry. Prevents attacker/user-varyable language tags, custom deny
  lists, regexes, or gazetteer data from growing process memory without limit.

- [#288](https://github.com/stella/anonymize/pull/288) [`b90de58`](https://github.com/stella/anonymize/commit/b90de58df6d09cec68d72ce810b2dd07fe5a5694) Thanks [@jan-kubica](https://github.com/jan-kubica)! - Fix PII false-negative regressions and hardening in the Rust detection core.
  Overlap resolution is now width-aware so caller-supplied and custom detections
  are not silently overridden by smaller built-in spans (and a narrow custom span
  no longer evicts the wider built-in it sits inside), with a symmetric guard that
  keeps a country nested in an address from clobbering the address. Legal-form
  detection recovers organizations after dotted abbreviations and across
  connectors and keeps digit-led names. Trigger detection adds missing name
  particles, stops mis-capping line-delimited and long comma-terminated values,
  accepts dot-space phone separators, and treats slash dates as non-phone padding.
  Name and deny-list handling stops discarding global-corpus names, allow-listed
  single-word organization aliases, and lowercase street addresses, and stops a
  cross-language stopword collision from suppressing a real single-token name.
  Raw native package payloads are size-checked before digest verification and
  decoding.

## 2.1.0

### Minor Changes

- [#285](https://github.com/stella/anonymize/pull/285) [`a427007`](https://github.com/stella/anonymize/commit/a427007925e7f1cf6c74e1796cd4e622affd0250) Thanks [@berticeek](https://github.com/berticeek)! - Add Python bindings for `deanonymise()`

## Unreleased

## 2.0.2 (2026-07-16)

### Features

- Publish a versioned capability manifest and accept validated caller-supplied
  detections through the shared resolution and redaction pipeline across Node,
  browser WASM, and Python, with audit-safe provenance diagnostics.
- Add `keep` and configurable Unicode-grapheme-safe `mask` operators across all
  runtimes.
- Add stable cross-document redaction sessions with lifecycle controls,
  deterministic placeholders, restoration, and bounded authenticated encrypted
  archives across Rust, Node, browser WASM, and Python.
- Publish `@stll/anonymize-docx` with bounded structure-aware extraction,
  formatting-preserving rewrites, session-backed restoration, scriptable
  anonymization, explicit coverage policies, and aggregate audit-safe summaries.
- Add encrypted DOCX anonymize and restore CLI workflows with atomic no-clobber
  outputs and serialized session continuation.

### Fixes

- Preserve placeholder namespaces during DOCX restoration and reject unsupported
  or incomplete restoration coverage instead of silently skipping content.
- Keep benchmark detector assets reproducible without the removed vulnerable
  runtime dependency tree.

## 2.0.1 (2026-07-07)

### Features

- Export the config-driven pipeline surface from `@stll/anonymize-wasm`: `prepareNativePipelineConfig`, `createNativePipelineFromConfig`, `prepareNativePipelinePackage`, `assertNativePipelineSupported`, `getNativePipelineCompatibility`, `createPipelineContext`, and the `PipelineConfig` / `Dictionaries` / `GazetteerEntry` types. Browsers can now assemble prepared packages from a `PipelineConfig` at runtime instead of only loading prebuilt packages.

## 2.0.0 (2026-07-07)

### Breaking changes

- The TypeScript detection pipeline is replaced by a Rust core (`stella-anonymize-core`) exposed through napi (Node), WebAssembly (browser), and Python bindings. `runPipeline`, `preparePipelineSearch`, and the old config-in/entities-out surface are removed; detection and redaction now happen in one combined call on a prepared pipeline (`PreparedNativePipeline.redactText`), which returns resolved entities together with the redaction result.
- `PipelineContext` no longer carries coreference or placeholder-counter state across calls; batch related passes into a single redact call for consistent placeholder numbering.
- `RedactionResult` gains a required `operatorMap` field (placeholder → operator).
- Browsers load prepared `.stlanonpkg` packages; scoped per-language packages (`en`, `cs`, `de`) ship with the npm tarballs and `getDefaultNativePipeline({ language })` selects them.

### Features

- Prebuilt Python wheels (`stella-anonymize-core`) published to PyPI for Linux (x64/arm64), macOS (x64/arm64), and Windows, bundling the native pipeline packages.
- Native platform sidecar packages for Node (darwin-arm64/x64, linux-x64/arm64-gnu, win32-x64-msvc) installed via `optionalDependencies`.
- CLI: directory batch mode and selective revert from a redaction key.
- Deterministic, offline redaction: same document, same output, in every runtime.

## 1.4.9 (2026-06-11)

### Features

- Windows x64 support: require `@stll/text-search` >=1.0.6, whose native engines now ship `win32-x64-msvc` bindings. `@stll/anonymize` loads natively on Windows.

## 1.4.1 (2026-05-15)

### Fixes

- Capture legal-form organization names with internal commas, single-letter party names, dotted firm initials, ampersands, and comma-separated suffixes.
- Keep structural schedule/article/exhibit labels and ordinary sentence-final words out of legal-form organization matches.
- Move financial magnitude and share-quantity lexicons into language data while avoiding ambiguous global suffix false positives.
- Document the runtime package more clearly for install and browser usage.
- Keep the data package peer dependency aligned with the published data surface.

## 0.0.1 (2026-03-22)

### Features

- Multi-layer PII detection pipeline
- Regex detector (IBAN, email, phone, dates, IDs)
- Trigger phrase detector (10 languages)
- Legal form detector (20+ countries)
- Name corpus with Czech/Slovak declension
- GLiNER zero-shot NER integration
- Aho-Corasick + fuzzy deny-list gazetteer
- Coreference resolution (defined-term tracking)
- Confidence boosting and false positive filtering
- Replace and redact operators
- De-anonymization support
