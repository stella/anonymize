import { type ExecException, execFile } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { loadNativeAnonymizeBinding } from "@stll/anonymize";

import darkline from "../darkline.json";
import { decodePdfInspection } from "./native-codec";
import { installedReaderFiles, PDF_READER_SYSTEMS } from "./reader-files";
import { findStretchedWords, type PlacedWord } from "./stretched-words";
import type {
  PdfGlyphObservation,
  PdfPageObservation,
  PdfRasterProvider,
  PdfRect,
} from "./types";
import { findUnreadAreas } from "./unread-areas";
import type {
  PixelPoint,
  PixelRect,
  RgbImage,
  WordOutline,
} from "./unread-areas";

const LOCAL_PROVIDER_ID = "darkline-local";
const RENDERER_NAME = "darkline";
const OCR_NAME = "darkline PP-OCR";
const OCR_ENGINE = "paddle";
const OCR_DETECTOR = "PP-OCRv6_small_det";
const OCR_RECOGNIZER = "PP-OCRv6_small_rec";
const OCR_MODELS = `${OCR_DETECTOR}+${OCR_RECOGNIZER}`;
/** Without it a sideways scan is read as if it were upright. */
const OCR_ORIENTATION = "PP-LCNet_x1_0_doc_ori";
const OCR_MODEL_FILES = ["inference.onnx", "inference.yml"] as const;
const REPORT_SCHEMA = "stella.pdf-reader/1";
const PROCESS_OUTPUT_MAX_BYTES = 64 * 1024 * 1024;
const PDF_DOCUMENT_MAX_BYTES = 64 * 1024 * 1024;
const PDF_RASTER_MAX_PAGE_BYTES = 128 * 1024 * 1024;
const PDF_RASTER_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const PDF_MAX_PAGES = 10_000;
const PDF_MAX_GLYPHS = 5_000_000;
const PDF_MAX_OBSERVED_TEXT_UTF8_BYTES = 64 * 1024 * 1024;
const DEFAULT_DPI = 300;
const DEFAULT_TIMEOUT_MS = 120_000;
const MIN_DPI = 72;
const MAX_DPI = 600;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 300_000;
const POINTS_PER_INCH = 72;
const RGB_BYTES = 3;
const TEMP_PREFIX = "stella-anonymize-pdf-";
/** The only ambient variables a child process receives. */
const INHERITED_ENVIRONMENT = ["SystemRoot"] as const;

/**
 * Languages whose alphabet the recognizer's character list contains. It accepts
 * other tags without a warning and returns text in the wrong alphabet.
 */
export const PDF_OCR_LANGUAGES = [
  "bs",
  "ca",
  "cs",
  "da",
  "de",
  "en",
  "es",
  "et",
  "fi",
  "fr",
  "ga",
  "hr",
  "hu",
  "is",
  "it",
  "lt",
  "lv",
  "mt",
  "nb",
  "nl",
  "nn",
  "no",
  "pl",
  "pt",
  "ro",
  "sk",
  "sl",
  "sq",
  "sv",
  "tr",
] as const;

export type PdfOcrLanguage = (typeof PDF_OCR_LANGUAGES)[number];

export const isPdfOcrLanguage = (value: string): value is PdfOcrLanguage =>
  PDF_OCR_LANGUAGES.some((language) => language === value);

/** The darkline release whose libraries draw and read the pages. */
export const PDF_DARKLINE_VERSION: string = darkline.version;

export const PDF_LOCAL_PROVIDER_ERROR_CODES = {
  cleanupFailed: "cleanup-failed",
  executableFailed: "executable-failed",
  invalidOptions: "invalid-options",
  invalidOutput: "invalid-output",
  limitExceeded: "limit-exceeded",
  ocrModelsMissing: "ocr-models-missing",
  pageFailed: "page-failed",
  sourceRejected: "source-rejected",
  unsupportedVersion: "unsupported-version",
} as const;

export type PdfLocalProviderErrorCode =
  (typeof PDF_LOCAL_PROVIDER_ERROR_CODES)[keyof typeof PDF_LOCAL_PROVIDER_ERROR_CODES];

export class PdfLocalProviderError extends Error {
  readonly code: PdfLocalProviderErrorCode;

  constructor(code: PdfLocalProviderErrorCode, message: string) {
    super(message);
    this.name = "PdfLocalProviderError";
    this.code = code;
  }
}

export type RenderPdfWithDarklineOptions = {
  document: Uint8Array;
  /** The one language the document is read in, for example `cs`. */
  ocrLanguage: PdfOcrLanguage;
  dpi?: number | undefined;
  /** Another build of the PDF reader. Default: the one in this package. */
  readerPath?: string | undefined;
  /** Default: the models in this package. */
  ocrModelsDirectory?: string | undefined;
  /** For each page. Default: 120000. */
  timeoutMs?: number | undefined;
};

export type LocalPdfRasterPage = {
  observation: PdfPageObservation;
  /** Writing that OCR left out or read with little confidence. */
  unreadAreas: readonly PdfRect[];
  widthPixels: number;
  heightPixels: number;
  pixels: Uint8Array;
};

export type LocalPdfRasterObservation = {
  provider: PdfRasterProvider;
  pages: readonly LocalPdfRasterPage[];
};

type ResolvedLocalProviderOptions = {
  dpi: number;
  ocrLanguage: PdfOcrLanguage;
  ocrModelsDirectory: string;
  readerPath: string;
  timeoutMs: number;
};

const providerError = (
  code: PdfLocalProviderErrorCode,
  message: string,
): PdfLocalProviderError =>
  new PdfLocalProviderError(code, `${code}: ${message}`);

const readerNotStarted = (reason: string): PdfLocalProviderError =>
  providerError(
    PDF_LOCAL_PROVIDER_ERROR_CODES.executableFailed,
    `the PDF reader did not start (${reason}); it runs on ${Object.values(PDF_READER_SYSTEMS).join(", ")}; if this is one of them, install @stll/anonymize-pdf again`,
  );

const validateOptions = (
  options: RenderPdfWithDarklineOptions,
): ResolvedLocalProviderOptions => {
  const dpi = options.dpi ?? DEFAULT_DPI;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const installed = installedReaderFiles();
  const readerPath = options.readerPath ?? installed.readerPath;
  const ocrModelsDirectory =
    options.ocrModelsDirectory ?? installed.ocrModelsDirectory;
  if (
    !Number.isInteger(dpi) ||
    dpi < MIN_DPI ||
    dpi > MAX_DPI ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < MIN_TIMEOUT_MS ||
    timeoutMs > MAX_TIMEOUT_MS ||
    readerPath === "" ||
    /\p{Cc}/u.test(readerPath ?? "") ||
    !ocrModelsDirectory ||
    /\p{Cc}/u.test(ocrModelsDirectory)
  ) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOptions,
      "local PDF provider options are invalid",
    );
  }
  if (!isPdfOcrLanguage(options.ocrLanguage)) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOptions,
      `the OCR language must be one of ${PDF_OCR_LANGUAGES.join(", ")}`,
    );
  }
  if (readerPath === null) {
    throw readerNotStarted(
      `there is none for ${process.platform} on ${process.arch}`,
    );
  }
  return {
    dpi,
    ocrLanguage: options.ocrLanguage,
    ocrModelsDirectory: resolve(ocrModelsDirectory),
    // A name without a folder would otherwise be searched on PATH.
    readerPath: resolve(readerPath),
    timeoutMs,
  };
};

const assertOcrModels = async (directory: string): Promise<void> => {
  for (const model of [OCR_DETECTOR, OCR_RECOGNIZER, OCR_ORIENTATION]) {
    for (const file of OCR_MODEL_FILES) {
      const metadata = await stat(join(directory, model, file)).catch(
        () => null,
      );
      if (metadata?.isFile() === true && metadata.size > 0) continue;
      throw providerError(
        PDF_LOCAL_PROVIDER_ERROR_CODES.ocrModelsMissing,
        `the OCR model ${model} is missing from ${directory}; install @stll/anonymize-pdf again`,
      );
    }
  }
};

type RunReaderOptions = {
  readerPath: string;
  args: readonly string[];
  pageNumber: number;
  privateHome: string;
  timeoutMs: number;
};

/** The reader's own error text is left out: it can quote the document. */
const failureReason = (error: ExecException, timeoutMs: number): string => {
  if (typeof error.code === "string") return error.code;
  if (error.killed === true) return `took longer than ${timeoutMs} ms`;
  if (typeof error.signal === "string") return `stopped by ${error.signal}`;
  return `exit code ${error.code ?? "unknown"}`;
};

/** What the system answers when it cannot start a program. */
const NOT_STARTED: ReadonlySet<string> = new Set([
  "EACCES",
  "ENOENT",
  "ENOEXEC",
  "EPERM",
  "UNKNOWN",
]);

/**
 * Every folder for logs, caches and temporary files points into the private
 * directory that is removed with the page images.
 */
const childEnvironment = (privateHome: string): NodeJS.ProcessEnv => {
  const environment: NodeJS.ProcessEnv = {
    APPDATA: privateHome,
    HOME: privateHome,
    LOCALAPPDATA: privateHome,
    TEMP: privateHome,
    TMP: privateHome,
    TMPDIR: privateHome,
    USERPROFILE: privateHome,
  };
  for (const name of INHERITED_ENVIRONMENT) {
    const value = process.env[name];
    if (value !== undefined) environment[name] = value;
  }
  return environment;
};

const runReader = ({
  readerPath,
  args,
  pageNumber,
  privateHome,
  timeoutMs,
}: RunReaderOptions): Promise<Buffer> =>
  new Promise((resolveOutput, reject) => {
    execFile(
      readerPath,
      args,
      {
        cwd: privateHome,
        encoding: "buffer",
        env: childEnvironment(privateHome),
        killSignal: "SIGKILL",
        maxBuffer: PROCESS_OUTPUT_MAX_BYTES,
        timeout: timeoutMs,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error === null) {
          resolveOutput(stdout);
          return;
        }
        const reason = failureReason(error, timeoutMs);
        reject(
          NOT_STARTED.has(reason)
            ? readerNotStarted(reason)
            : providerError(
                PDF_LOCAL_PROVIDER_ERROR_CODES.pageFailed,
                `page ${pageNumber} could not be drawn and read (${reason})`,
              ),
        );
      },
    );
  });

const invalidOutput = (message: string): PdfLocalProviderError =>
  providerError(PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOutput, message);

const decodeUtf8 = (value: Uint8Array, context: string): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(value);
  } catch {
    throw invalidOutput(`local PDF ${context} is not valid UTF-8`);
  }
};

type InspectedPageGeometry = {
  heightPoints: number;
  widthPoints: number;
};

const inspectPageGeometry = (
  document: Uint8Array,
): readonly InspectedPageGeometry[] => {
  if (document.byteLength > PDF_DOCUMENT_MAX_BYTES) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.limitExceeded,
      "PDF source exceeds its byte limit",
    );
  }
  const inspect = loadNativeAnonymizeBinding().inspectPdfJson;
  if (typeof inspect !== "function") {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.sourceRejected,
      "native PDF inspection is unavailable",
    );
  }
  try {
    const inspection = decodePdfInspection(inspect(document));
    if (
      inspection.encrypted ||
      inspection.pageCount < 1 ||
      inspection.pageCount > PDF_MAX_PAGES
    ) {
      throw new Error("source rejected");
    }
    return inspection.pages.map(({ heightPoints, widthPoints }) => ({
      heightPoints,
      widthPoints,
    }));
  } catch {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.sourceRejected,
      "PDF source is unsupported by the local raster provider",
    );
  }
};

type PixelSize = { height: number; width: number };

/**
 * A page scanned at 100 DPI is 595.44 points wide, which is 2481 pixels at 300
 * DPI but 2481.0000000000005 in floating point. Only a real fraction rounds up.
 */
const wholePixels = (points: number, dpi: number): number =>
  Math.ceil((points * dpi) / POINTS_PER_INCH - 1e-6);

const projectedPixelSize = (
  { heightPoints, widthPoints }: InspectedPageGeometry,
  dpi: number,
): PixelSize => ({
  height: wholePixels(heightPoints, dpi),
  width: wholePixels(widthPoints, dpi),
});

const assertProjectedRasterLimits = (
  pages: readonly InspectedPageGeometry[],
  dpi: number,
): void => {
  let totalBytes = 0;
  for (const page of pages) {
    const { height: heightPixels, width: widthPixels } = projectedPixelSize(
      page,
      dpi,
    );
    const pageBytes = widthPixels * heightPixels * RGB_BYTES;
    totalBytes += pageBytes;
    if (
      !Number.isSafeInteger(widthPixels) ||
      !Number.isSafeInteger(heightPixels) ||
      widthPixels <= 0 ||
      heightPixels <= 0 ||
      !Number.isSafeInteger(pageBytes) ||
      pageBytes > PDF_RASTER_MAX_PAGE_BYTES ||
      !Number.isSafeInteger(totalBytes) ||
      totalBytes > PDF_RASTER_MAX_TOTAL_BYTES
    ) {
      throw providerError(
        PDF_LOCAL_PROVIDER_ERROR_CODES.limitExceeded,
        "PDF page geometry exceeds the selected DPI raster limits",
      );
    }
  }
};

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (json: string): unknown => {
  try {
    const value: unknown = JSON.parse(json);
    return value;
  } catch {
    throw invalidOutput("the PDF reader emitted an unreadable report");
  }
};

const parseReport = (output: Uint8Array, pageNumber: number): JsonRecord => {
  const report = parseJson(decodeUtf8(output, "report"));
  if (!isRecord(report) || report["schema"] !== REPORT_SCHEMA) {
    throw invalidOutput("the PDF reader emitted an unsupported report");
  }
  if (
    report["darkline"] !== PDF_DARKLINE_VERSION ||
    report["engine"] !== `${OCR_ENGINE}:${OCR_MODELS}`
  ) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.unsupportedVersion,
      "the PDF reader belongs to another version of @stll/anonymize-pdf",
    );
  }
  if (report["page"] !== pageNumber) {
    throw invalidOutput("the PDF reader read another page");
  }
  return report;
};

const listFrom = (value: unknown): readonly unknown[] => {
  if (!Array.isArray(value)) {
    throw invalidOutput("the PDF reader emitted an invalid report list");
  }
  return value;
};

const recordFrom = (value: unknown): JsonRecord => {
  if (!isRecord(value)) {
    throw invalidOutput("the PDF reader emitted an invalid report list");
  }
  return value;
};

const textFrom = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim() || /\p{Cc}/u.test(value)) {
    throw invalidOutput("the PDF reader emitted invalid OCR text");
  }
  return value;
};

const finiteFrom = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalidOutput("the PDF reader emitted invalid geometry");
  }
  return value;
};

/**
 * The two axes round up separately, so a complete render may exceed the
 * projection by one pixel. Any other size is a different page or resolution.
 */
const renderedPixelSize = (
  report: JsonRecord,
  projected: PixelSize,
): PixelSize => {
  const height = finiteFrom(report["height"]);
  const width = finiteFrom(report["width"]);
  const isProjected = (actual: number, expected: number): boolean =>
    actual === expected || actual === expected + 1;
  if (
    !isProjected(height, projected.height) ||
    !isProjected(width, projected.width)
  ) {
    throw invalidOutput("the PDF reader drew unexpected page dimensions");
  }
  if (height * width * RGB_BYTES > PDF_RASTER_MAX_PAGE_BYTES) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.limitExceeded,
      "rendered page pixels exceed their byte limit",
    );
  }
  return { height, width };
};

const readRenderedPage = async (
  path: string,
  { height, width }: PixelSize,
): Promise<RgbImage> => {
  const metadata = await lstat(path).catch(() => null);
  if (
    metadata?.isFile() !== true ||
    metadata.size !== width * height * RGB_BYTES
  ) {
    throw invalidOutput("the PDF reader did not write the complete page");
  }
  const pixels = await readFile(path);
  if (pixels.byteLength !== metadata.size) {
    throw invalidOutput("the PDF reader did not write the complete page");
  }
  return { height, pixels, width };
};

/**
 * OCR trims a word box to the pixel rows that hold enough ink, which cuts
 * off a lone accent, comma or descender. These margins, in box heights, cover
 * the largest overshoot measured across fonts and sizes: 0.37 above the box,
 * 0.22 below it and two pixels at its sides.
 */
const WORD_MARGIN = { above: 0.45, below: 0.3, side: 0.1 } as const;

/**
 * OCR leaves out words it recognizes with a confidence below 0.5. Most of
 * the words from there up to this limit are wrong, or are no words at all.
 */
const MIN_WORD_CONFIDENCE = 0.8;

/**
 * Signatures are often read as `WWWWW` or `WMWWWWW`, with a high confidence.
 * Other repeated letters are print: `AAAA` in an account number, or `ooo` for
 * the zeros of an amount.
 */
const PEN_STROKES = /^(?=.*W)[WM]{4,}$/u;

const isReadFromStrokes = (text: string): boolean =>
  PEN_STROKES.test(text.replaceAll(/[\p{P}\p{S}]/gu, ""));

const pointFrom = (value: unknown): PixelPoint => {
  if (!Array.isArray(value) || value.length !== 2) {
    throw invalidOutput("the PDF reader emitted invalid geometry");
  }
  return { x: finiteFrom(value[0]), y: finiteFrom(value[1]) };
};

const outlineFrom = (value: unknown): WordOutline => {
  if (!Array.isArray(value) || value.length !== 4) {
    throw invalidOutput("the PDF reader emitted invalid geometry");
  }
  return [
    pointFrom(value[0]),
    pointFrom(value[1]),
    pointFrom(value[2]),
    pointFrom(value[3]),
  ];
};

const confidenceFrom = (value: unknown): number => {
  const confidence = finiteFrom(value);
  if (confidence < 0 || confidence > 1) {
    throw invalidOutput("the PDF reader emitted an invalid confidence");
  }
  return confidence;
};

const cornersWithMargin = ([
  topLeft,
  topRight,
  bottomRight,
  bottomLeft,
]: WordOutline): readonly PixelPoint[] => {
  const down = { x: bottomLeft.x - topLeft.x, y: bottomLeft.y - topLeft.y };
  const along = { x: topRight.x - topLeft.x, y: topRight.y - topLeft.y };
  const width = Math.hypot(along.x, along.y);
  const sideScale =
    width === 0 ? 0 : (Math.hypot(down.x, down.y) / width) * WORD_MARGIN.side;
  const moved = (
    corner: PixelPoint,
    side: number,
    vertical: number,
  ): PixelPoint => ({
    x: corner.x + along.x * side + down.x * vertical,
    y: corner.y + along.y * side + down.y * vertical,
  });
  return [
    moved(topLeft, -sideScale, -WORD_MARGIN.above),
    moved(topRight, sideScale, -WORD_MARGIN.above),
    moved(bottomRight, sideScale, WORD_MARGIN.below),
    moved(bottomLeft, -sideScale, WORD_MARGIN.below),
  ];
};

type PageSize = { height: number; width: number };

/** Both sources measure down from the top edge, the page up from the bottom. */
const pageRect = (
  { bottom, left, right, top }: PixelRect,
  from: PageSize,
  { heightPoints, widthPoints }: InspectedPageGeometry,
): PdfRect => {
  const scaleX = widthPoints / from.width;
  const scaleY = heightPoints / from.height;
  return {
    left: Math.max(0, left * scaleX),
    bottom: Math.max(0, heightPoints - bottom * scaleY),
    right: Math.min(widthPoints, right * scaleX),
    top: Math.min(heightPoints, heightPoints - top * scaleY),
  };
};

const wordBounds = (
  outline: WordOutline,
  drawnPage: PageSize,
  pageGeometry: InspectedPageGeometry,
): PdfRect => {
  const corners = cornersWithMargin(outline);
  const horizontal = corners.map(({ x }) => x);
  const vertical = corners.map(({ y }) => y);
  const bounds = pageRect(
    {
      left: Math.min(...horizontal),
      top: Math.min(...vertical),
      right: Math.max(...horizontal),
      bottom: Math.max(...vertical),
    },
    drawnPage,
    pageGeometry,
  );
  // Written so that an edge that is not a number is refused too.
  if (!(bounds.left < bounds.right) || !(bounds.bottom < bounds.top)) {
    throw invalidOutput("the PDF reader emitted out-of-page OCR geometry");
  }
  return bounds;
};

type ParseTextOptions = {
  report: JsonRecord;
  /** The drawn page in points, which its whole pixels round up. */
  drawnPage: PageSize;
  pageGeometry: InspectedPageGeometry;
  pageIndex: number;
};

type RecognizedPage = {
  observation: PdfPageObservation;
  /** Outlines of all reported words, in points of the drawn page. */
  outlines: readonly WordOutline[];
  /** Words that are likely wrong, or whose outline hides an unread word. */
  doubtful: readonly PdfRect[];
};

const parseText = ({
  report,
  drawnPage,
  pageGeometry,
  pageIndex,
}: ParseTextOptions): RecognizedPage => {
  const glyphs: PdfGlyphObservation[] = [];
  const placedLines: PlacedWord[][] = [];
  const doubtful = new Set<PlacedWord>();
  let text = "";
  for (const line of listFrom(report["lines"])) {
    const placed: PlacedWord[] = [];
    placedLines.push(placed);
    for (const word of listFrom(line).map(recordFrom)) {
      const wordText = textFrom(word["text"]);
      if (placed.length > 0) text += " ";
      else if (text) text += "\n";
      const start = text.length;
      text += wordText;
      const placedWord = {
        outline: outlineFrom(word["quad"]),
        text: wordText,
      };
      placed.push(placedWord);
      if (
        confidenceFrom(word["confidence"]) < MIN_WORD_CONFIDENCE ||
        isReadFromStrokes(wordText)
      ) {
        doubtful.add(placedWord);
      }
      glyphs.push({
        start,
        end: text.length,
        bounds: wordBounds(placedWord.outline, drawnPage, pageGeometry),
        source: "ocr",
      });
    }
  }
  if (report["wordCount"] !== glyphs.length) {
    throw invalidOutput("the PDF reader emitted an incomplete word list");
  }
  for (const word of findStretchedWords(placedLines)) doubtful.add(word);
  return {
    doubtful: Array.from(doubtful, ({ outline }) =>
      wordBounds(outline, drawnPage, pageGeometry),
    ),
    observation: {
      pageIndex,
      widthPoints: pageGeometry.widthPoints,
      heightPoints: pageGeometry.heightPoints,
      text,
      glyphs,
      rendered: true,
      textLayer: "absent",
      ocr: "complete",
      imageCount: 0,
    },
    outlines: placedLines.flat().map(({ outline }) => outline),
  };
};

const safeCleanup = async (directory: string): Promise<void> => {
  if (!basename(directory).startsWith(TEMP_PREFIX)) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.cleanupFailed,
      "local PDF temporary directory could not be verified",
    );
  }
  try {
    const metadata = await lstat(directory);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
      throw providerError(
        PDF_LOCAL_PROVIDER_ERROR_CODES.cleanupFailed,
        "local PDF temporary directory could not be verified",
      );
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    if (error instanceof PdfLocalProviderError) throw error;
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.cleanupFailed,
      "local PDF temporary directory could not be inspected",
    );
  }
  try {
    await rm(directory, { force: true, recursive: true });
  } catch {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.cleanupFailed,
      "local PDF temporary files could not be removed",
    );
  }
};

const removePageFile = async (path: string): Promise<void> => {
  try {
    await rm(path, { force: true });
  } catch {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.cleanupFailed,
      "local PDF page raster could not be removed",
    );
  }
};

type ObservePageOptions = {
  directory: string;
  options: ResolvedLocalProviderOptions;
  pageGeometry: InspectedPageGeometry;
  pageIndex: number;
  privateHome: string;
  sourcePath: string;
};

const observePage = async ({
  directory,
  options: { dpi, ocrLanguage, ocrModelsDirectory, readerPath, timeoutMs },
  pageGeometry,
  pageIndex,
  privateHome,
  sourcePath,
}: ObservePageOptions): Promise<LocalPdfRasterPage> => {
  const pageNumber = pageIndex + 1;
  const pixelPath = join(directory, `page-${pageNumber}.rgb`);
  try {
    const projected = projectedPixelSize(pageGeometry, dpi);
    const longSide =
      projected.width >= projected.height
        ? `--width=${projected.width}`
        : `--height=${projected.height}`;
    const report = parseReport(
      await runReader({
        readerPath,
        args: [
          `--source=${sourcePath}`,
          `--page=${pageNumber}`,
          longSide,
          `--dpi=${dpi}`,
          `--models=${ocrModelsDirectory}`,
          `--language=${ocrLanguage}`,
          `--output=${pixelPath}`,
        ],
        pageNumber,
        privateHome,
        timeoutMs,
      }),
      pageNumber,
    );
    const image = await readRenderedPage(
      pixelPath,
      renderedPixelSize(report, projected),
    );
    const { doubtful, observation, outlines } = parseText({
      report,
      drawnPage: {
        height: (image.height * POINTS_PER_INCH) / dpi,
        width: (image.width * POINTS_PER_INCH) / dpi,
      },
      pageGeometry,
      pageIndex,
    });
    const toPixels = ({ x, y }: PixelPoint): PixelPoint => ({
      x: (x * dpi) / POINTS_PER_INCH,
      y: (y * dpi) / POINTS_PER_INCH,
    });
    const leftOut = findUnreadAreas({
      dpi,
      image,
      words: outlines.map(([topLeft, topRight, bottomRight, bottomLeft]) => [
        toPixels(topLeft),
        toPixels(topRight),
        toPixels(bottomRight),
        toPixels(bottomLeft),
      ]),
    });
    return {
      observation,
      unreadAreas: [
        ...doubtful,
        ...leftOut.map((area) => pageRect(area, image, pageGeometry)),
      ],
      widthPixels: image.width,
      heightPixels: image.height,
      pixels: image.pixels,
    };
  } finally {
    await removePageFile(pixelPath);
  }
};

/**
 * Draw every page and recognize the text in those same pixels, each page in its
 * own process. No page is skipped because it has a text layer: that layer may
 * not cover everything visible on its page.
 */
export const renderPdfWithDarkline = async (
  options: RenderPdfWithDarklineOptions,
): Promise<LocalPdfRasterObservation> => {
  const resolved = validateOptions(options);
  const pageGeometry = inspectPageGeometry(options.document);
  assertProjectedRasterLimits(pageGeometry, resolved.dpi);
  await assertOcrModels(resolved.ocrModelsDirectory);
  const directory = await mkdtemp(join(resolve(tmpdir()), TEMP_PREFIX));
  try {
    const privateHome = join(directory, "home");
    await mkdir(privateHome, { mode: 0o700 });
    const sourcePath = join(directory, "source.pdf");
    await writeFile(sourcePath, options.document, { flag: "wx", mode: 0o600 });
    const pages: LocalPdfRasterPage[] = [];
    let pixelBytes = 0;
    let glyphCount = 0;
    let textBytes = 0;
    for (const [pageIndex, geometry] of pageGeometry.entries()) {
      const page = await observePage({
        directory,
        options: resolved,
        pageGeometry: geometry,
        pageIndex,
        privateHome,
        sourcePath,
      });
      pixelBytes += page.pixels.byteLength;
      glyphCount += page.observation.glyphs.length;
      textBytes += Buffer.byteLength(page.observation.text, "utf8");
      if (
        pixelBytes > PDF_RASTER_MAX_TOTAL_BYTES ||
        glyphCount > PDF_MAX_GLYPHS ||
        textBytes > PDF_MAX_OBSERVED_TEXT_UTF8_BYTES
      ) {
        throw providerError(
          PDF_LOCAL_PROVIDER_ERROR_CODES.limitExceeded,
          "local PDF observations exceed their aggregate limits",
        );
      }
      pages.push(page);
    }
    return {
      provider: {
        providerId: LOCAL_PROVIDER_ID,
        rendererName: RENDERER_NAME,
        rendererVersion: PDF_DARKLINE_VERSION,
        ocrName: OCR_NAME,
        ocrVersion: OCR_MODELS,
        ocrLanguage: resolved.ocrLanguage,
      },
      pages,
    };
  } finally {
    await safeCleanup(directory);
  }
};
