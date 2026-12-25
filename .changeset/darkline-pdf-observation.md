---
"@stll/anonymize-cli": major
"@stll/anonymize-mcp": major
"@stll/anonymize-pdf": major
---

Render and recognize PDF pages with a program and OCR models that are part of `@stll/anonymize-pdf`, instead of an installed Poppler and Tesseract. Nothing else has to be installed, and nothing is downloaded when it runs.

`@stll/anonymize-pdf`:

- `renderPdfWithDarkline` replaces `renderPdfWithPopplerTesseract`, and the type `RenderPdfWithDarklineOptions` replaces `RenderPdfWithPopplerTesseractOptions`.
- The options `pdftoppmPath` and `tesseractPath` are gone. The optional `readerPath` and `ocrModelsDirectory` name another build of the program and another folder with the models.
- The program runs on macOS, on Linux with glibc (both on x64 and ARM64) and on Windows (x64). Each page is read in its own process with a time limit and a memory limit.
- `ocrLanguage` is a two-letter code from `PDF_OCR_LANGUAGES` (type `PdfOcrLanguage`), for example `cs` instead of `ces`. Other languages are refused.
- `PDF_DARKLINE_VERSION` is the version of the darkline libraries in the program.
- `PDF_LOCAL_PROVIDER_ERROR_CODES` has the new codes `ocr-models-missing`, `page-failed` and `unsupported-version`, and `PDF_RASTER_ERROR_CODES` has the new code `unread-areas`.
- The provider in the result is `darkline-local`, with the renderer `darkline` and the OCR `darkline PP-OCR`.
- The adapter reports areas with writing that OCR did not read. `LocalPdfRasterPage` has the new required field `unreadAreas`.
- `anonymizePdfRaster` fills these areas and lists them in `unreadPages` of its result, now of the type `PdfRasterAnonymizationResult`. With `unreadAreas: "refuse"` it throws `PdfUnreadAreasError` instead. `describeUnreadPages` names the first 20 areas in text.
- `emptyPageIndexes` in the result lists the pages whose pixels all have one color, and `describeEmptyPages` names them in text.

`@stll/anonymize-cli`:

- `--pdftoppm` and `--tesseract` are gone. The optional `--pdf-reader <path>` and `--ocr-models <dir>` replace the included program and models, and `--ocr-language` takes a two-letter code.
- `--unread-areas <redact|refuse>` says what happens to writing that was not read. A warning names the first 20 filled areas, also with `--quiet`, and `--json` has all of them in `unreadPages`.
- A warning names pages that came out empty, also with `--quiet`, and `--json` has them in `emptyPageIndexes`.

`@stll/anonymize-mcp`:

- `--pdftoppm` and `--tesseract` are gone. The optional `--pdf-reader <path>` and `--ocr-models <dir>` replace the included program and models. In `LocalPdfProviderConfiguration`, `readerPath` and `ocrModelsDirectory` replace `pdftoppmPath` and `tesseractPath`.
- `anonymize_pdf_file` takes a two-letter `ocrLanguage` and the new option `unreadAreas`. It returns all filled areas in `unreadPages` and a `warning` that names the first 20. Pages that came out empty are in `emptyPageIndexes` and in the `warning`.
