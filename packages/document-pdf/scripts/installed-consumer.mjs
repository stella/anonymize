// Runs in the folder that check-installed.mjs made, with the installed packages.
import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import {
  anonymizePdfRaster,
  inspectPdf,
  PdfInspectionError,
  PdfLocalProviderError,
  renderPdfWithDarkline,
} from "@stll/anonymize-pdf";
import { getDefaultNativePipeline } from "@stll/anonymize/native-node";

import {
  BLANK_PDFS,
  hostilePdfs,
  MADE_UP_WORDS,
  scanPage,
  STARTED_PICTURE_PDF,
  textPage,
} from "./made-up-pdfs.ts";

const PRIVATE_FOLDER = "stella-anonymize-pdf-";
const EXECUTABLE = 0o111;

const reader = join(
  "node_modules/@stll/anonymize-pdf/reader",
  `${process.platform}-${process.arch}`,
);
assert.ok(existsSync(reader), `${reader} is not installed`);
for (const name of readdirSync(reader)) {
  if (process.platform === "win32" || name === "SHA256") continue;
  assert.equal(statSync(join(reader, name)).mode & EXECUTABLE, EXECUTABLE);
}

/** @param {Uint8Array} document */
const makeSafe = async (document) => {
  const observed = await renderPdfWithDarkline({ document, ocrLanguage: "en" });
  return {
    observed,
    result: anonymizePdfRaster({
      document,
      pages: observed.pages,
      pipeline: getDefaultNativePipeline({ language: "en" }),
      provider: observed.provider,
    }),
  };
};

/** @param {{ observed: { pages: readonly { observation: { text: string } }[] }, result: { certificate: { detectionCount: number, structurePixelRewriteVerified: boolean }, document: Uint8Array } }} made */
const assertSafe = ({ observed, result }) => {
  assert.deepEqual(
    observed.pages[0]?.observation.text.split(/\s+/u),
    MADE_UP_WORDS,
  );
  assert.ok(result.certificate.detectionCount > 0);
  assert.ok(result.certificate.structurePixelRewriteVerified);
  assert.equal(Buffer.from(result.document).includes("Novak"), false);
  assert.equal(inspectPdf(result.document).risks.imageObjectCount, 1);
};

const text = await makeSafe(textPage());
assertSafe(text);
const [page] = text.observed.pages;
assert.ok(page !== undefined);
assertSafe(
  await makeSafe(
    scanPage({
      height: page.heightPixels,
      pixels: page.pixels,
      width: page.widthPixels,
    }),
  ),
);
console.log("A text page and a scanned page were made safe.");

const leftBefore = readdirSync(tmpdir()).filter((name) =>
  name.startsWith(PRIVATE_FOLDER),
);
for (const [name, document] of Object.entries(hostilePdfs())) {
  const started = performance.now();
  /** @param {string} outcome */
  const log = (outcome) =>
    console.log(
      `${name}: ${outcome} (${Math.round(performance.now() - started)} ms)`,
    );
  try {
    const observed = await renderPdfWithDarkline({
      document,
      ocrLanguage: "en",
      timeoutMs: 20_000,
    });
    const isStarted = name === STARTED_PICTURE_PDF;
    if (!isStarted) {
      assert.equal(BLANK_PDFS.has(name), true, `${name} was not refused`);
    }
    assert.deepEqual(
      observed.pages.map(({ observation }) => observation.text),
      [""],
    );
    const { emptyPageIndexes } = anonymizePdfRaster({
      document,
      pages: observed.pages,
      pipeline: getDefaultNativePipeline({ language: "en" }),
      provider: observed.provider,
    });
    assert.deepEqual(emptyPageIndexes, isStarted ? [] : [0]);
    log(isStarted ? "a page with one row" : "an empty page");
  } catch (error) {
    if (
      !(error instanceof PdfLocalProviderError) &&
      !(error instanceof PdfInspectionError)
    ) {
      throw error;
    }
    log(error.message.slice(0, 160));
  }
}
assert.deepEqual(
  readdirSync(tmpdir()).filter((name) => name.startsWith(PRIVATE_FOLDER)),
  leftBefore,
);
