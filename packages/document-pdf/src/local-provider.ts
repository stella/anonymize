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
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { loadNativeAnonymizeBinding } from "@stll/anonymize";

import darkline from "../darkline.json";
import { decodePdfInspection } from "./native-codec";
import { decodeOpaquePng } from "./png-codec";
import type { OpaqueRgbImage } from "./png-codec";
import { findStretchedWords, type PlacedWord } from "./stretched-words";
import type {
  PdfGlyphObservation,
  PdfPageObservation,
  PdfRasterProvider,
  PdfRect,
} from "./types";
import { findUnreadAreas } from "./unread-areas";
import type { PixelPoint, PixelRect, WordOutline } from "./unread-areas";

const LOCAL_PROVIDER_ID = "darkline-local";
const RENDERER_NAME = "darkline";
const OCR_NAME = "darkline PP-OCR";
const OCR_ENGINE = "paddle";
const OCR_DETECTOR = "PP-OCRv6_small_det";
const OCR_RECOGNIZER = "PP-OCRv6_small_rec";
const OCR_MODELS = `${OCR_DETECTOR}+${OCR_RECOGNIZER}`;
/** Without it darkline reads a sideways scan as if it were upright. */
const OCR_ORIENTATION = "PP-LCNet_x1_0_doc_ori";
const OCR_MODEL_FILES = ["inference.onnx", "inference.yml"] as const;
const RENDER_SCHEMA = "reader.render/1";
const OCR_SCHEMA = "reader.ocr/1";
const PROCESS_OUTPUT_MAX_BYTES = 64 * 1024 * 1024;
const PDF_DOCUMENT_MAX_BYTES = 64 * 1024 * 1024;
const PDF_RASTER_MAX_PAGE_BYTES = 128 * 1024 * 1024;
const PDF_RASTER_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
/** RGBA adds one byte to every RGB pixel; stored PNG data adds little more. */
const RENDERED_FILE_MAX_BYTES =
  (PDF_RASTER_MAX_PAGE_BYTES / 3) * 4 + 1024 * 1024;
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
/** Page sizes are reported to two decimals. */
const PAGE_SIZE_TOLERANCE_POINTS = 0.02;
const TEMP_PREFIX = "stella-anonymize-pdf-";
/** The only ambient variables a child process receives. */
const INHERITED_ENVIRONMENT = ["PATH", "PATHEXT", "SystemRoot"] as const;

/**
 * Languages whose alphabet the recognizer's character list contains. darkline
 * accepts other tags without a warning and returns text in the wrong alphabet.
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

/**
 * The one darkline release this adapter accepts. Another release may read the
 * same page differently, and text it misses would stay in the output.
 */
export const PDF_DARKLINE_VERSION: string = darkline.version;
const DARKLINE_RELEASE_URL = `https://github.com/anomalyco/darkline/releases/tag/v${darkline.version}`;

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
  /** Default: `darkline` on PATH. */
  darklinePath?: string | undefined;
  /** Default: `~/.cache/reader-ocr/models`. */
  ocrModelsDirectory?: string | undefined;
  timeoutMs?: number | undefined;
};

export type LocalPdfRasterPage = {
  observation: PdfPageObservation;
  /** Writing darkline left out or read with little confidence. */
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
  darklinePath: string;
  dpi: number;
  ocrLanguage: PdfOcrLanguage;
  ocrModelsDirectory: string;
  timeoutMs: number;
};

const providerError = (
  code: PdfLocalProviderErrorCode,
  message: string,
): PdfLocalProviderError =>
  new PdfLocalProviderError(code, `${code}: ${message}`);

const validateOptions = (
  options: RenderPdfWithDarklineOptions,
): ResolvedLocalProviderOptions => {
  const dpi = options.dpi ?? DEFAULT_DPI;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const darklinePath = options.darklinePath ?? "darkline";
  const ocrModelsDirectory =
    options.ocrModelsDirectory ??
    join(homedir(), ".cache", "reader-ocr", "models");
  if (
    !Number.isInteger(dpi) ||
    dpi < MIN_DPI ||
    dpi > MAX_DPI ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < MIN_TIMEOUT_MS ||
    timeoutMs > MAX_TIMEOUT_MS ||
    !darklinePath ||
    /\p{Cc}/u.test(darklinePath) ||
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
  return {
    darklinePath,
    dpi,
    ocrLanguage: options.ocrLanguage,
    ocrModelsDirectory: resolve(ocrModelsDirectory),
    timeoutMs,
  };
};

const ocrModelsCommand = (directory: string): string => {
  const script = `https://raw.githubusercontent.com/anomalyco/darkline/${darkline.revision}/crates/ocr/scripts/fetch-models.sh`;
  const quoted = `'${directory.replaceAll("'", String.raw`'\''`)}'`;
  return `curl -fsSL ${script} | READER_OCR_MODELS=${quoted} sh`;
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
        `the OCR model ${model} is not installed; download the models with this command (on Windows, in Git Bash): ${ocrModelsCommand(directory)}`,
      );
    }
  }
};

type RunDarklineOptions = {
  executable: string;
  args: readonly string[];
  privateHome: string;
  timeoutMs: number;
  /** What to report when the process does not finish successfully. */
  failure: (reason: string) => PdfLocalProviderError;
};

/** darkline's own error text is left out: it can name files. */
const failureReason = (error: ExecException, timeoutMs: number): string => {
  if (typeof error.code === "string") return error.code;
  if (error.killed === true) return `took longer than ${timeoutMs} ms`;
  if (typeof error.signal === "string") return `stopped by ${error.signal}`;
  return `exit code ${error.code ?? "unknown"}`;
};

/**
 * darkline writes logs and caches below the home folder, so every such folder
 * points into the private directory that is removed with the page images.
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

const runDarkline = ({
  executable,
  args,
  privateHome,
  timeoutMs,
  failure,
}: RunDarklineOptions): Promise<Buffer> =>
  new Promise((resolveOutput, reject) => {
    execFile(
      executable,
      args,
      {
        encoding: "buffer",
        env: childEnvironment(privateHome),
        killSignal: "SIGKILL",
        maxBuffer: PROCESS_OUTPUT_MAX_BYTES,
        timeout: timeoutMs,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error !== null) {
          reject(failure(failureReason(error, timeoutMs)));
          return;
        }
        resolveOutput(stdout);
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

const parseVersion = (output: Uint8Array): string => {
  const [name, version, ...rest] = decodeUtf8(output, "version probe")
    .trim()
    .split(" ");
  if (name !== "darkline" || version === undefined || rest.length > 0) {
    throw invalidOutput("the configured executable is not darkline");
  }
  if (version !== PDF_DARKLINE_VERSION) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.unsupportedVersion,
      `darkline ${version} is installed, but only version ${PDF_DARKLINE_VERSION} is accepted; install it from ${DARKLINE_RELEASE_URL}`,
    );
  }
  return version;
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
    const pageBytes = widthPixels * heightPixels * 3;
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
    throw invalidOutput("darkline emitted an unreadable report");
  }
};

const parseReport = (
  output: Uint8Array,
  schema: typeof OCR_SCHEMA | typeof RENDER_SCHEMA,
): JsonRecord => {
  const report = parseJson(decodeUtf8(output, "report"));
  if (!isRecord(report) || report["schema"] !== schema) {
    throw invalidOutput("darkline emitted an unsupported report");
  }
  return report;
};

const recordsFrom = (value: unknown): readonly JsonRecord[] => {
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw invalidOutput("darkline emitted an invalid report list");
  }
  return value;
};

const textFrom = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim() || /\p{Cc}/u.test(value)) {
    throw invalidOutput("darkline emitted invalid OCR text");
  }
  return value;
};

const finiteFrom = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalidOutput("darkline emitted invalid geometry");
  }
  return value;
};

/**
 * The two axes round up separately, so a complete render may exceed the
 * projection by one pixel. Any other size is a different page or resolution.
 */
const renderedPixelSize = (
  output: Uint8Array,
  pageNumber: number,
  projected: PixelSize,
): PixelSize => {
  const [page, ...others] = recordsFrom(
    parseReport(output, RENDER_SCHEMA)["outputs"],
  );
  if (
    page === undefined ||
    others.length > 0 ||
    page["page"] !== pageNumber ||
    page["truncated"] !== false
  ) {
    throw invalidOutput("darkline did not render the complete requested page");
  }
  const height = finiteFrom(page["height"]);
  const width = finiteFrom(page["width"]);
  const isProjected = (actual: number, expected: number): boolean =>
    actual === expected || actual === expected + 1;
  if (
    !isProjected(height, projected.height) ||
    !isProjected(width, projected.width)
  ) {
    throw invalidOutput("darkline rendered unexpected page dimensions");
  }
  if (height * width * 3 > PDF_RASTER_MAX_PAGE_BYTES) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.limitExceeded,
      "rendered page pixels exceed their byte limit",
    );
  }
  return { height, width };
};

const readRenderedPage = async (
  path: string,
  size: PixelSize,
): Promise<OpaqueRgbImage> => {
  const metadata = await lstat(path).catch(() => null);
  if (metadata === null || !metadata.isFile()) {
    throw invalidOutput("rendered page output must be a regular file");
  }
  if (metadata.size > RENDERED_FILE_MAX_BYTES) {
    throw providerError(
      PDF_LOCAL_PROVIDER_ERROR_CODES.limitExceeded,
      "rendered page output exceeds its byte limit",
    );
  }
  const image = decodeOpaquePng(await readFile(path), size);
  if (image === null) {
    throw invalidOutput("darkline must emit complete opaque RGBA8 PNG pages");
  }
  return image;
};

type PixelPage = {
  document: Uint8Array;
  widthPoints: number;
  heightPoints: number;
};

/**
 * Wrap the exact pixels that are later published as a one-page PDF. darkline
 * leaves annotations and form values out when it recognizes a source page but
 * draws them when it renders one, so OCR of the source would miss visible text.
 */
const wrapPixels = (image: OpaqueRgbImage, dpi: number): PixelPage => {
  const widthPoints = (image.width * POINTS_PER_INCH) / dpi;
  const heightPoints = (image.height * POINTS_PER_INCH) / dpi;
  const width = widthPoints.toFixed(6);
  const height = heightPoints.toFixed(6);
  const drawing = `q ${width} 0 0 ${height} 0 0 cm /I Do Q`;
  const chunks: Uint8Array[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [];
  let length = 9;
  const append = (chunk: Uint8Array): void => {
    chunks.push(chunk);
    length += chunk.byteLength;
  };
  const appendObject = (dictionary: string, stream?: Uint8Array): void => {
    offsets.push(length);
    append(Buffer.from(`${offsets.length} 0 obj\n${dictionary}\n`, "latin1"));
    if (stream !== undefined) {
      append(Buffer.from("stream\n", "latin1"));
      append(stream);
      append(Buffer.from("\nendstream\n", "latin1"));
    }
    append(Buffer.from("endobj\n", "latin1"));
  };
  appendObject("<< /Type /Catalog /Pages 2 0 R >>");
  appendObject("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  appendObject(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /I 5 0 R >> >> /Contents 4 0 R >>`,
  );
  appendObject(
    `<< /Length ${drawing.length} >>`,
    Buffer.from(drawing, "latin1"),
  );
  appendObject(
    `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${image.pixels.byteLength} >>`,
    image.pixels,
  );
  const entries = offsets.map(
    (offset) => `${String(offset).padStart(10, "0")} 00000 n \n`,
  );
  const size = offsets.length + 1;
  append(
    Buffer.from(
      `xref\n0 ${size}\n0000000000 65535 f \n${entries.join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`,
      "latin1",
    ),
  );
  return {
    document: Buffer.concat(chunks),
    heightPoints,
    widthPoints,
  };
};

/**
 * darkline trims a word box to the pixel rows that hold enough ink, which cuts
 * off a lone accent, comma or descender. These margins, in box heights, cover
 * the largest overshoot measured across fonts and sizes: 0.37 above the box,
 * 0.22 below it and two pixels at its sides.
 */
const WORD_MARGIN = { above: 0.45, below: 0.3, side: 0.1 } as const;

/**
 * darkline leaves out words it recognizes with a confidence below 0.5. Most of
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
    throw invalidOutput("darkline emitted invalid geometry");
  }
  return { x: finiteFrom(value[0]), y: finiteFrom(value[1]) };
};

const outlineFrom = (value: unknown): WordOutline => {
  if (!Array.isArray(value) || value.length !== 4) {
    throw invalidOutput("darkline emitted invalid geometry");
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
    throw invalidOutput("darkline emitted an invalid confidence");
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
  pixelPage: PixelPage,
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
    { height: pixelPage.heightPoints, width: pixelPage.widthPoints },
    pageGeometry,
  );
  if (bounds.left >= bounds.right || bounds.bottom >= bounds.top) {
    throw invalidOutput("darkline emitted out-of-page OCR geometry");
  }
  return bounds;
};

type ParseOcrOptions = {
  output: Uint8Array;
  pageGeometry: InspectedPageGeometry;
  pageIndex: number;
  pixelPage: PixelPage;
};

type RecognizedPage = {
  observation: PdfPageObservation;
  /** Outlines of all reported words, in points of the pixel page. */
  outlines: readonly WordOutline[];
  /** Words that are likely wrong, or whose outline hides an unread word. */
  doubtful: readonly PdfRect[];
};

const parseOcr = ({
  output,
  pageGeometry,
  pageIndex,
  pixelPage,
}: ParseOcrOptions): RecognizedPage => {
  const report = parseReport(output, OCR_SCHEMA);
  const isPageSize = (value: unknown, expected: number): boolean =>
    Math.abs(finiteFrom(value) - expected) <= PAGE_SIZE_TOLERANCE_POINTS;
  if (
    report["page"] !== 1 ||
    report["engine"] !== `${OCR_ENGINE}:${OCR_MODELS}` ||
    !isPageSize(report["width"], pixelPage.widthPoints) ||
    !isPageSize(report["height"], pixelPage.heightPoints) ||
    !recordsFrom(report["regions"]).some(
      (region) => region["whole_page"] === true,
    )
  ) {
    throw invalidOutput("darkline did not recognize the complete page");
  }
  const glyphs: PdfGlyphObservation[] = [];
  const placedLines: PlacedWord[][] = [];
  const doubtful = new Set<PlacedWord>();
  let text = "";
  for (const line of recordsFrom(report["lines"])) {
    const lineText = textFrom(line["text"]);
    if (text) text += "\n";
    const lineStart = text.length;
    text += lineText;
    const placed: PlacedWord[] = [];
    placedLines.push(placed);
    let cursor = 0;
    for (const word of recordsFrom(line["words"])) {
      const wordText = textFrom(word["text"]);
      const start = lineText.indexOf(wordText, cursor);
      if (start === -1 || lineText.slice(cursor, start).trim()) {
        throw invalidOutput("darkline emitted words that do not match a line");
      }
      cursor = start + wordText.length;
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
        start: lineStart + start,
        end: lineStart + cursor,
        bounds: wordBounds(placedWord.outline, pixelPage, pageGeometry),
        source: "ocr",
      });
    }
    if (lineText.slice(cursor).trim()) {
      throw invalidOutput("darkline emitted line text without geometry");
    }
  }
  if (report["word_count"] !== glyphs.length) {
    throw invalidOutput("darkline emitted an incomplete word list");
  }
  for (const word of findStretchedWords(placedLines)) doubtful.add(word);
  return {
    doubtful: Array.from(doubtful, ({ outline }) =>
      wordBounds(outline, pixelPage, pageGeometry),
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
  options: { darklinePath, dpi, ocrLanguage, ocrModelsDirectory, timeoutMs },
  pageGeometry,
  pageIndex,
  privateHome,
  sourcePath,
}: ObservePageOptions): Promise<LocalPdfRasterPage> => {
  const pageNumber = pageIndex + 1;
  const renderedPath = join(directory, `page-${pageNumber}.png`);
  const pixelPath = join(directory, `page-${pageNumber}.pdf`);
  try {
    const projected = projectedPixelSize(pageGeometry, dpi);
    // darkline's own DPI option ignores UserUnit; a target size does not.
    const longSide =
      projected.width >= projected.height
        ? `--width=${projected.width}`
        : `--height=${projected.height}`;
    const rendered = await runDarkline({
      executable: darklinePath,
      args: [
        "--json",
        "render",
        sourcePath,
        `--pages=${pageNumber}`,
        longSide,
        "--background=white",
        "--format=png",
        `--output=${renderedPath}`,
      ],
      privateHome,
      timeoutMs,
      failure: (reason) =>
        providerError(
          PDF_LOCAL_PROVIDER_ERROR_CODES.pageFailed,
          `darkline could not render page ${pageNumber} (${reason})`,
        ),
    });
    const image = await readRenderedPage(
      renderedPath,
      renderedPixelSize(rendered, pageNumber, projected),
    );
    const pixelPage = wrapPixels(image, dpi);
    await writeFile(pixelPath, pixelPage.document, { flag: "wx", mode: 0o600 });
    const recognized = await runDarkline({
      executable: darklinePath,
      args: [
        "--json",
        "ocr",
        pixelPath,
        "--force",
        "--no-cache",
        `--engine=${OCR_ENGINE}`,
        `--models=${ocrModelsDirectory}`,
        `--lang=${ocrLanguage}`,
        `--dpi=${dpi}`,
      ],
      privateHome,
      timeoutMs,
      failure: (reason) =>
        providerError(
          PDF_LOCAL_PROVIDER_ERROR_CODES.pageFailed,
          `darkline could not recognize the text of page ${pageNumber} (${reason})`,
        ),
    });
    const { doubtful, observation, outlines } = parseOcr({
      output: recognized,
      pageGeometry,
      pageIndex,
      pixelPage,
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
    await removePageFile(renderedPath);
    await removePageFile(pixelPath);
  }
};

/**
 * Render every page with an installed darkline and recognize the text in those
 * same pixels. No page is skipped because it has a text layer: darkline does
 * not report whether a text layer covers everything visible on its page.
 */
export const renderPdfWithDarkline = async (
  options: RenderPdfWithDarklineOptions,
): Promise<LocalPdfRasterObservation> => {
  const resolved = validateOptions(options);
  const pageGeometry = inspectPageGeometry(options.document);
  assertProjectedRasterLimits(pageGeometry, resolved.dpi);
  await assertOcrModels(resolved.ocrModelsDirectory);
  // Absolute, so that no path below it can look like an option to darkline.
  const directory = await mkdtemp(join(resolve(tmpdir()), TEMP_PREFIX));
  try {
    const privateHome = join(directory, "home");
    await mkdir(privateHome, { mode: 0o700 });
    const version = parseVersion(
      await runDarkline({
        executable: resolved.darklinePath,
        args: ["--version"],
        privateHome,
        timeoutMs: resolved.timeoutMs,
        failure: (reason) =>
          providerError(
            PDF_LOCAL_PROVIDER_ERROR_CODES.executableFailed,
            `darkline did not start (${reason}); install version ${PDF_DARKLINE_VERSION} from ${DARKLINE_RELEASE_URL} and put it on PATH or pass its path`,
          ),
      }),
    );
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
        rendererVersion: version,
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
