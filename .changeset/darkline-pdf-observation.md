---
"@stll/anonymize-cli": major
"@stll/anonymize-mcp": major
"@stll/anonymize-pdf": major
---

Render and recognize PDF pages with a locally installed darkline 1.5.11 instead of Poppler and Tesseract.

`@stll/anonymize-pdf`:

- `renderPdfWithDarkline` replaces `renderPdfWithPopplerTesseract`, and the type `RenderPdfWithDarklineOptions` replaces `RenderPdfWithPopplerTesseractOptions`.
- The options `darklinePath` and `ocrModelsDirectory` replace `pdftoppmPath` and `tesseractPath`.
- `ocrLanguage` is a two-letter code from `PDF_OCR_LANGUAGES` (type `PdfOcrLanguage`), for example `cs` instead of `ces`. Other languages are refused.
- Only the darkline version in `PDF_DARKLINE_VERSION` is accepted. The OCR models are a separate download. When they are missing, the error contains the command that installs them.
- `PDF_LOCAL_PROVIDER_ERROR_CODES` has the new codes `ocr-models-missing`, `page-failed` and `unsupported-version`, and `PDF_RASTER_ERROR_CODES` has the new code `unread-areas`.
- The provider in the result is `darkline-local`, with the renderer `darkline` and the OCR `darkline PP-OCR`.
- The adapter reports areas with writing that OCR did not read. `LocalPdfRasterPage` has the new required field `unreadAreas`.
- `anonymizePdfRaster` fills these areas and lists them in `unreadPages` of its result, now of the type `PdfRasterAnonymizationResult`. With `unreadAreas: "refuse"` it throws `PdfUnreadAreasError` instead. `describeUnreadPages` names the first 20 areas in text.

`@stll/anonymize-cli`:

- `--darkline <path>` and `--ocr-models <dir>` replace `--pdftoppm` and `--tesseract`, and `--ocr-language` takes a two-letter code.
- `--unread-areas <redact|refuse>` says what happens to writing that was not read. A warning names the first 20 filled areas, also with `--quiet`, and `--json` has all of them in `unreadPages`.

`@stll/anonymize-mcp`:

- `--darkline <path>` and `--ocr-models <dir>` replace `--pdftoppm` and `--tesseract`. In `LocalPdfProviderConfiguration`, `darklinePath` and `ocrModelsDirectory` replace `pdftoppmPath` and `tesseractPath`.
- `anonymize_pdf_file` takes a two-letter `ocrLanguage` and the new option `unreadAreas`. It returns all filled areas in `unreadPages` and a `warning` that names the first 20.
