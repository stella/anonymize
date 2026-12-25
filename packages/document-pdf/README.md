# `@stll/anonymize-pdf`

Bounded PDF inspection and destructive raster anonymization contracts.

Inspection results inventory
structures that can retain sensitive data, including forms, annotations,
attachments, metadata, JavaScript, XFA, optional content, signatures, and image
objects. A black rectangle drawn over a PDF page is not redaction because the
original text or image can remain underneath it.

Incremental revisions and non-whitespace bytes after the final `%%EOF` marker
are reported as retained document bytes and prevent full coverage. The current
object graph is inspected; superseded revision contents are not claimed as
parsed or safe.

```ts
import { readFile } from "node:fs/promises";

import { inspectPdf } from "@stll/anonymize-pdf";

const inspection = inspectPdf(await readFile("contract.pdf"));
console.log(inspection.risks);
console.log(inspection.coverage);
```

Without page observations from a renderer/OCR adapter, coverage is explicitly
`partial` with `page-content-not-observed`. The optional observation contract
uses UTF-16 text offsets and PDF points. Page dimensions must match the
effective CropBox/MediaBox intersection after page rotation and UserUnit scaling
(within 0.25 points for renderer rounding). A `complete` text layer must map
every observed UTF-16 code unit to glyph geometry. It is the seam for a later
PDFium-backed renderer and destructive raster workflow; callers must not
describe inspection alone as anonymization.

Glyph bounds use a normalized displayed-page coordinate space in PDF points:
the effective visible page's bottom-left is `(0, 0)`, and CropBox translation,
page rotation, and UserUnit scaling have already been applied.

Coverage is only `full` when every page was rendered, its text layer was
completely observed, and OCR completely covered the rendered page pixels. That
includes vector outlines, not only PDF image objects.

lopdf enforces the decompression ceiling per object or cross-reference stream
during parsing. The inspector additionally bounds aggregate loaded string,
name, dictionary-key, and stream payload after parsing. That aggregate check is
not a guarantee that the parser allocated no intermediate memory before the
check; callers must also enforce the input-byte limit and process isolation
appropriate for untrusted files.

## Destructive raster anonymization

`anonymizePdfRaster` accepts pages produced by an explicit renderer/OCR
provider and creates a brand-new image-only PDF. It requires a prepared stella
pipeline, runs native detection over each page's observed text, merges an
optional digest-bound `ExternalDetectionBatch`, applies optional user-reviewed
`manualRegions` expressed in displayed-page PDF points, and fails if any selected
non-whitespace UTF-16 span is not completely mapped to observed glyph geometry.
Provider metadata must identify one explicit OCR language; mixed or implicit
language selection is not part of the contract.
It requires one opaque, row-packed RGB8 buffer for every source page, SHA-256
binds the source and each page, requires complete rendering and OCR assertions,
destructively fills the mapped pixels, and verifies both the newly written PDF
graph and its decompressed image pixels. Encrypted inputs are rejected.

Manual regions are validated against the observed page and mapped outward to
pixels before filling, so partially covered edge pixels cannot retain content.
The output never reuses source PDF objects, streams, text layers, metadata,
forms, annotations, attachments, actions, signatures, optional content, or
incremental revisions. A solid rectangle in this output is destructive: the
original pixels are absent rather than hidden underneath it. The tradeoff is
intentional loss of searchability, accessibility, links, forms, signatures,
and other interactive behavior.

### Rendering and OCR on this computer

This package contains a small program that draws the pages and reads their text,
and the OCR models it needs. Nothing else has to be installed, nothing is
downloaded when it runs, and no document leaves the computer. The program is
built from the libraries of [darkline](https://github.com/anomalyco/darkline) in
the version in `darkline.json`, and the models are the FP16 variants of PP-OCRv6
small and PP-LCNet that `models.json` names with their SHA-256.
[THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt) has the licences of all
libraries, fonts and models in it.

It runs on:

| System  | Processor            | Note                                      |
| ------- | -------------------- | ----------------------------------------- |
| macOS   | Apple silicon, Intel |                                           |
| Linux   | x64, ARM64           | with glibc; Alpine Linux is not supported |
| Windows | x64                  |                                           |

Every page is read in its own process, one after the other. That process works
in a private temporary folder, gets a minimal environment, and ends after
`timeoutMs` or when it needs more than 4 GiB of memory. A page that cannot be
drawn and read completely stops the whole document: no output is written, and the
error says why.

| Error                 | Meaning                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `page-failed`         | A page is damaged, took too long or needed too much memory. The message names the page.  |
| `executable-failed`   | There is no program for this system, or it did not start. The message names the systems. |
| `ocr-models-missing`  | A model is missing from the package. Install the package again.                          |
| `unsupported-version` | The program belongs to another version of this package. Install the package again.       |

`readerPath` and `ocrModelsDirectory` name another build of the program or
another folder with the same models, for example for a system without a program.
A program on `PATH` is never used.

```ts
import { anonymizePdfRaster, renderPdfWithDarkline } from "@stll/anonymize-pdf";

const observed = await renderPdfWithDarkline({
  document,
  ocrLanguage: "en",
});
const result = anonymizePdfRaster({
  document,
  pipeline,
  provider: observed.provider,
  pages: observed.pages,
});
```

- Every page is recognized, including pages with a text layer: that layer may not
  cover everything visible on its page.
- OCR reads the rendered pixels that are published, not the source page, so
  annotations and form values drawn on the page are observed too.
- `PDF_OCR_LANGUAGES` lists the accepted languages: those whose alphabet the
  recognizer can output. Other languages are refused.
- Writing that OCR does not read is listed in `unreadAreas` of each page;
  see [Writing that was not read](#writing-that-was-not-read).
- Word boxes are widened to cover accents and descenders, which can clip the
  neighbouring lines of tightly set text.

### Writing that was not read

OCR leaves out words that it recognizes with a confidence below 0.5, and it does
not say so. Such a word cannot be detected. The adapter therefore reports
four kinds of areas in `unreadAreas`, in displayed-page PDF points:

- Writing in the rendered pixels that no recognized word covers. This includes
  handwriting, signatures, stamps, logos and photographs, because the adapter
  cannot tell whether they identify somebody. A page that is mostly a picture or
  handwriting, with hardly any recognized word, is one area.
- Words with a confidence below 0.8. Most of them are read wrongly.
- Capital words of four letters or more that are only `W` and `M`, with at least
  one `W`; punctuation does not count. OCR often reads a signature as `WWWWW`
  or `WMWWWW`, with a high confidence.
- Words that take up much more room than their letters need. OCR can drop an
  unreadable word in the middle of a line and join the words on both sides into
  one, for example `contoX054` for `conto IT60 X054`.

Text that was read in the last three kinds still goes through detection.

`anonymizePdfRaster` never leaves these areas visible. Its `unreadAreas` option
says what happens to them:

| Value              | Effect                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `redact` (default) | The areas are filled like any other finding. The rest of the document stays usable.        |
| `refuse`           | `PdfUnreadAreasError` (`unread-areas`) is thrown before detection. It contains every area. |

`unreadPages` in the result lists every page that has such areas, with their
bounds. `describeUnreadPages` puts them into one line of text for a person, which
names the first 20 areas and the number of the others. An empty list means that none were found. The certificate counts the
areas in `manualRegionCount`.

`emptyPageIndexes` lists every page whose pixels all have one color. Such a page
may be blank in the source, or hold a picture that could not be decoded, so
compare it with the original. `describeEmptyPages` says so in one line of text.
These pages do not cause a refusal.

No area is dropped. A call with more than 1,000,000 areas and manual regions
fails with `limit-exceeded` and returns no document.

```ts
const { document: output, unreadPages } = anonymizePdfRaster({
  document,
  pipeline,
  provider: observed.provider,
  pages: observed.pages,
  unreadAreas: "redact",
});
```

The check has limits. Review the output when a missed word matters:

- It can miss single characters, mostly right beside a read word, very small or
  very pale print on a grainy scan, and a short unread word between two long ones.
- A word that is read wrongly with a high confidence is not reported.
- Low resolution weakens it most. On 6 made-up test pages scanned like a fax, at
  100 DPI, it reported 10 of 21 unread words; on 104 pages scanned at 150 to 300
  DPI, 194 of 206. Scan at 300 DPI when you can.
- Handwriting, a stamp, a signature or a drawing that is read as words with a high
  confidence is not reported. Detection still sees those words.
- A plain shape with straight edges and without writing in it is not reported.
- A photograph on a tinted background that also holds recognized words, as on an
  identity card, may be filled only in part.
- A shaded banner with a small title is filled as one picture when it also holds a
  logo or other writing that was not read.
- A picture that cannot be decoded is left out. Only a page that is then
  empty is reported, in `emptyPageIndexes`.
- A picture whose data ends early is drawn as far as the data goes. The rest of
  it stays white and is not reported.
- An area is a rectangle. It can also cover words next to it that were read,
  mostly in tables with narrow rows.

`inspectPdf` and `rewritePdfRasterFromDetections` do not receive `unreadAreas`.
Callers that use them directly must handle the areas themselves, for example by
adding them to `manualRegions`.

A provider's `complete` OCR assertion means every rendered page was submitted
to that OCR engine; it is not a claim that OCR or PII detection has perfect
recall. OCR word boxes are conservatively redacted as whole regions when a
selected span overlaps them. The returned certificate always says
`piiCleanGuaranteed: false`:
verification proves a fresh image-only structure and the requested destructive
pixel rewrite, not perfect OCR or detector recall. Browser rendering is not
part of this surface. Raster anonymization is a Node and Python
document-profile capability; PDF inspection remains available through the
byte-oriented core runtimes. The local renderer and OCR are separately named
as the Node-only `document.pdf.observe-raster-local` capability.

Raster certificates use `PDF_RASTER_CERTIFICATE_CONTRACT_VERSION` (2), including
the required `manualRegionCount` field. The decoder rejects version 1 certificates;
consumers storing certificates must dispatch by their version. Raster requests
(`PDF_RASTER_CONTRACT_VERSION`) and inspections remain at version 1.

`rewritePdfRasterFromDetections` is the advanced rewrite-only seam for trusted
adapters that already ran detection. Detection spans must be strictly ordered
and non-overlapping. Its name and certificate deliberately do not imply
detection or PII cleanliness.
