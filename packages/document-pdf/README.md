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

### Install darkline and the OCR models

The adapter needs two things on the computer: the `darkline` program and its OCR
models. It never downloads either of them.

It accepts exactly darkline 1.5.11, the version in `darkline.json`. Another
version may read the same page differently, and text it misses would stay in the
output. The steps below keep this version in its own folder, away from a
darkline desktop app that updates itself.

**1. Download darkline.** Pick the file for your computer from the
[release page](https://github.com/anomalyco/darkline/releases/tag/v1.5.11):

| Computer           | File                                      | Tried with this package |
| ------------------ | ----------------------------------------- | ----------------------- |
| Mac, Apple silicon | `darkline-1.5.11-darwin-arm64.tar.gz`     | Yes                     |
| Mac, Intel         | `darkline-1.5.11-darwin-x64.tar.gz`       | No                      |
| Linux, x64         | `darkline-1.5.11-linux-x64-musl.tar.gz`   | Yes                     |
| Linux, ARM64       | `darkline-1.5.11-linux-arm64-musl.tar.gz` | Yes                     |
| Windows, x64       | `darkline-1.5.11-windows-x64.exe`         | No                      |

On macOS or Linux, set `FILE` to that name and run:

```sh
FILE=darkline-1.5.11-darwin-arm64.tar.gz
mkdir -p ~/darkline-1.5.11 && cd ~/darkline-1.5.11
curl -fLO https://github.com/anomalyco/darkline/releases/download/v1.5.11/$FILE
curl -fLO https://github.com/anomalyco/darkline/releases/download/v1.5.11/SHA256SUMS
grep " $FILE$" SHA256SUMS | shasum -a 256 --check
tar -xzf $FILE
./darkline --version
```

The check must print `OK`, and the last line must print `darkline 1.5.11`. If
your Linux has no `shasum`, use `sha256sum --check` instead.

On Windows, run this in PowerShell. It must print `True`, then
`darkline 1.5.11`:

```powershell
$File = "darkline-1.5.11-windows-x64.exe"
$Release = "https://github.com/anomalyco/darkline/releases/download/v1.5.11"
New-Item -ItemType Directory -Force "$HOME\darkline-1.5.11" | Set-Location
Invoke-WebRequest -UseBasicParsing "$Release/$File" -OutFile darkline.exe
Invoke-WebRequest -UseBasicParsing "$Release/SHA256SUMS" -OutFile SHA256SUMS
(Select-String -Pattern " $([regex]::Escape($File))$" SHA256SUMS).Line.StartsWith((Get-FileHash darkline.exe).Hash.ToLower())
.\darkline.exe --version
```

**2. Download the OCR models,** about 51 MB. The publisher's script checks every
file against its SHA-256 and puts them in `~/.cache/reader-ocr/models`:

```sh
curl -fsSL https://raw.githubusercontent.com/anomalyco/darkline/3360cfbe61c7937c3c0ff44a260b689c84911cb3/crates/ocr/scripts/fetch-models.sh | sh
```

On Windows, run it in Git Bash, which is part of Git for Windows.

**3. Say where darkline is.** Pass the full path of the program in that folder,
for example `/opt/darkline-1.5.11/darkline`, as `darklinePath`, or as
`--darkline` to the CLI and the MCP server. Without it, `darkline` on `PATH` is
used. Pass `ocrModelsDirectory` or `--ocr-models` only when the models are in
another folder.

If something is missing, no output is written and the error says what to do:

| Error                 | Meaning                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `executable-failed`   | darkline was not found or did not start. The message links to the release page.                   |
| `unsupported-version` | Another darkline version is installed. The message names it and links to the right one.           |
| `ocr-models-missing`  | A model is missing. The message contains the download command from step 2, for the folder in use. |
| `page-failed`         | darkline crashed, stopped or took too long on one page. The message names the page.               |

### Local darkline adapter

The package does not bundle renderer/OCR binaries or silently select a language.
Its optional Node adapter invokes a locally installed
[darkline](https://github.com/anomalyco/darkline) directly (without a shell),
sequentially, in a private temporary directory with bounded output and
timeouts. The child process receives a minimal environment, and its home folder
is that same temporary directory. The adapter renders and removes one page at a
time so document-wide limits are enforced without first materializing every
page raster.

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

- Every page is recognized, including pages with a text layer. darkline does not
  report whether a text layer covers everything visible on its page.
- OCR reads the rendered pixels that are published, not the source page, so
  annotations and form values drawn on the page are observed too.
- `PDF_OCR_LANGUAGES` lists the accepted languages: those whose alphabet the
  recognizer can output. Other languages are refused.
- Writing that darkline does not read is listed in `unreadAreas` of each page;
  see [Writing that was not read](#writing-that-was-not-read).
- Word boxes are widened to cover accents and descenders, which can clip the
  neighbouring lines of tightly set text.

### Writing that was not read

darkline leaves out words that it recognizes with a confidence below 0.5, and it
does not say so. Such a word cannot be detected. The adapter therefore reports
four kinds of areas in `unreadAreas`, in displayed-page PDF points:

- Writing in the rendered pixels that no recognized word covers. This includes
  handwriting, signatures, stamps, logos and photographs, because the adapter
  cannot tell whether they identify somebody. A page that is mostly a picture or
  handwriting, with hardly any recognized word, is one area.
- Words with a confidence below 0.8. Most of them are read wrongly.
- Capital words of four letters or more that are only `W` and `M`, with at least
  one `W`; punctuation does not count. darkline often reads a signature as `WWWWW`
  or `WMWWWW`, with a high confidence.
- Words that take up much more room than their letters need. darkline can drop an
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
  100 DPI, it reported 9 of 21 unread words; on 104 pages scanned at 150 to 300
  DPI, 191 of 201. Scan at 300 DPI when you can.
- Handwriting, a stamp, a signature or a drawing that is read as words with a high
  confidence is not reported. Detection still sees those words.
- A plain shape with straight edges and without writing in it is not reported.
- A photograph on a tinted background that also holds recognized words, as on an
  identity card, may be filled only in part.
- A shaded banner with a small title is filled as one picture when it also holds a
  logo or other writing that was not read.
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
byte-oriented core runtimes. The darkline adapter is separately named
as the Node-only `document.pdf.observe-raster-local` capability.

Raster certificates use `PDF_RASTER_CERTIFICATE_CONTRACT_VERSION` (2), including
the required `manualRegionCount` field. The decoder rejects version 1 certificates;
consumers storing certificates must dispatch by their version. Raster requests
(`PDF_RASTER_CONTRACT_VERSION`) and inspections remain at version 1.

`rewritePdfRasterFromDetections` is the advanced rewrite-only seam for trusted
adapters that already ran detection. Detection spans must be strictly ordered
and non-overlapping. Its name and certificate deliberately do not imply
detection or PII cleanliness.
