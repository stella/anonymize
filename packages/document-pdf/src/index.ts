import { createHash } from "node:crypto";

import {
  convert_external_detection_batch,
  type ExternalDetectionBatch,
  loadNativeAnonymizeBinding,
  type PreparedNativePipeline,
} from "@stll/anonymize";

import {
  decodePdfInspection,
  decodePdfRasterRewriteCertificate,
} from "./native-codec";
import {
  PDF_INSPECTION_ERROR_CODES,
  PDF_RASTER_ERROR_CODES,
  type PdfInspection,
  type PdfInspectionErrorCode,
  type PdfPageObservation,
  type PdfRasterAnonymizationResult,
  type PdfRasterErrorCode,
  type PdfRasterProvider,
  type PdfRasterRewrite,
  type PdfRasterRewriteResult,
  type PdfRect,
  type PdfUnreadAreaAction,
  type PdfUnreadPage,
} from "./types";

export const PDF_INSPECTION_CONTRACT_VERSION = 1 as const;
export const PDF_RASTER_CONTRACT_VERSION = 1 as const;
export const PDF_RASTER_MAX_PAGE_BYTES: number = 128 * 1024 * 1024;
export const PDF_RASTER_MAX_TOTAL_BYTES: number = 512 * 1024 * 1024;
export const PDF_RASTER_MAX_MANUAL_REGIONS = 1_000_000;
export const PDF_RASTER_MAX_OUTPUT_BYTES: number = 512 * 1024 * 1024;
export const PDF_RASTER_REQUEST_JSON_MAX_BYTES: number = 64 * 1024 * 1024;
export const PDF_DOCUMENT_MAX_BYTES: number = 64 * 1024 * 1024;
export const PDF_STREAM_DECOMPRESSED_MAX_BYTES: number = 32 * 1024 * 1024;
export const PDF_LOADED_PAYLOAD_MAX_BYTES: number = 128 * 1024 * 1024;
export const PDF_MAX_OBJECTS = 200_000;
export const PDF_MAX_OBJECT_NODES = 1_000_000;
export const PDF_MAX_OBJECT_DEPTH = 128;
export const PDF_MAX_PAGES = 10_000;
export const PDF_MAX_GLYPHS = 5_000_000;
export const PDF_MAX_PAGE_TEXT_UTF8_BYTES: number = 16 * 1024 * 1024;
export const PDF_MAX_OBSERVED_TEXT_UTF8_BYTES: number = 64 * 1024 * 1024;
export const PDF_OBSERVATIONS_JSON_MAX_BYTES: number = 64 * 1024 * 1024;
/** Renderer dimensions may differ by this many points due to numeric rounding. */
export const PDF_PAGE_DIMENSION_TOLERANCE_POINTS = 0.25;

export class PdfInspectionError extends Error {
  readonly code: PdfInspectionErrorCode;

  constructor(code: PdfInspectionErrorCode, message: string) {
    super(message);
    this.name = "PdfInspectionError";
    this.code = code;
  }
}

export class PdfRasterError extends Error {
  readonly code: PdfRasterErrorCode;

  constructor(code: PdfRasterErrorCode, message: string) {
    super(message);
    this.name = "PdfRasterError";
    this.code = code;
  }
}

const MAX_DESCRIBED_AREAS = 20;

/**
 * Name the unread areas for a person: `page 2: 72,640,180,655`, with the left,
 * bottom, right and top edge of each area in points.
 */
export const describeUnreadPages = (
  unreadPages: readonly PdfUnreadPage[],
): string => {
  let remaining = MAX_DESCRIBED_AREAS;
  const pages: string[] = [];
  for (const { areas, pageIndex } of unreadPages) {
    if (remaining === 0) break;
    const named = areas.slice(0, remaining);
    remaining -= named.length;
    const edges = named.map(({ bottom, left, right, top }) =>
      [left, bottom, right, top].map(Math.round).join(","),
    );
    pages.push(`page ${pageIndex + 1}: ${edges.join(" and ")}`);
  }
  const total = unreadPages.reduce((sum, { areas }) => sum + areas.length, 0);
  const omitted = total - MAX_DESCRIBED_AREAS;
  if (omitted > 0) pages.push(`and ${omitted} more`);
  return pages.join("; ");
};

const MAX_DESCRIBED_PAGES = 20;

/** Name the empty pages for a person, who has to look at the original. */
export const describeEmptyPages = (
  emptyPageIndexes: readonly number[],
): string => {
  const named = emptyPageIndexes
    .slice(0, MAX_DESCRIBED_PAGES)
    .map((pageIndex) => pageIndex + 1)
    .join(", ");
  if (emptyPageIndexes.length === 1) {
    return `page ${named} came out empty; compare it with the original`;
  }
  const omitted = emptyPageIndexes.length - MAX_DESCRIBED_PAGES;
  const others = omitted > 0 ? ` and ${omitted} more` : "";
  return `pages ${named}${others} came out empty; compare them with the original`;
};

const RGB_BYTES = 3;

/** All pixels are equal when the page equals itself moved by one pixel. */
const isOneColor = ({ buffer, byteLength, byteOffset }: Uint8Array): boolean =>
  Buffer.from(buffer, byteOffset + RGB_BYTES, byteLength - RGB_BYTES).equals(
    Buffer.from(buffer, byteOffset, byteLength - RGB_BYTES),
  );

/** The document was refused because parts of it were not read. */
export class PdfUnreadAreasError extends PdfRasterError {
  readonly unreadPages: readonly PdfUnreadPage[];

  constructor(unreadPages: readonly PdfUnreadPage[]) {
    super(
      PDF_RASTER_ERROR_CODES.unreadAreas,
      `unread-areas: the document was refused because OCR did not read all writing (left,bottom,right,top in points): ${describeUnreadPages(unreadPages)}`,
    );
    this.name = "PdfUnreadAreasError";
    this.unreadPages = unreadPages;
  }
}

const errorCode = (message: string): PdfInspectionErrorCode => {
  const code = Object.values(PDF_INSPECTION_ERROR_CODES).find((candidate) =>
    message.startsWith(`${candidate}:`),
  );
  return code ?? PDF_INSPECTION_ERROR_CODES.invalidDocument;
};

const rasterErrorCode = (message: string): PdfRasterErrorCode => {
  const code = Object.values(PDF_RASTER_ERROR_CODES).find((candidate) =>
    message.startsWith(`${candidate}:`),
  );
  return code ?? PDF_RASTER_ERROR_CODES.verificationFailed;
};

export type InspectPdfOptions = {
  pageObservations?: readonly PdfPageObservation[];
};

export const inspectPdf = (
  document: Uint8Array,
  options: InspectPdfOptions = {},
): PdfInspection => {
  const inspect = loadNativeAnonymizeBinding().inspectPdfJson;
  if (typeof inspect !== "function") {
    throw new PdfInspectionError(
      PDF_INSPECTION_ERROR_CODES.invalidDocument,
      "Native anonymize binding does not expose PDF inspection",
    );
  }
  try {
    const observations = options.pageObservations;
    return decodePdfInspection(
      inspect(
        document,
        observations === undefined ? undefined : JSON.stringify(observations),
      ),
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "PDF inspection failed";
    throw new PdfInspectionError(errorCode(message), message);
  }
};

export type RewritePdfRasterFromDetectionsOptions = {
  document: Uint8Array;
  request: PdfRasterRewrite;
  /** One opaque, row-packed RGB8 buffer per request page, in page order. */
  pagePixels: readonly Uint8Array[];
};

/**
 * Advanced rewrite-only surface. It verifies structure and destructive pixels but
 * does not run detection or certify that the result is PII-free.
 */
export const rewritePdfRasterFromDetections = ({
  document,
  request,
  pagePixels,
}: RewritePdfRasterFromDetectionsOptions): PdfRasterRewriteResult => {
  const rewrite =
    loadNativeAnonymizeBinding().rewritePdfRasterFromDetectionsJson;
  if (typeof rewrite !== "function") {
    throw new PdfRasterError(
      PDF_RASTER_ERROR_CODES.verificationFailed,
      "Native anonymize binding does not expose PDF raster rewriting",
    );
  }
  try {
    const result = rewrite(document, JSON.stringify(request), pagePixels);
    return {
      document: result.document,
      certificate: decodePdfRasterRewriteCertificate(result.certificateJson),
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "PDF raster rewrite failed";
    throw new PdfRasterError(rasterErrorCode(message), message);
  }
};

export type PdfRasterObservedPageInput = {
  observation: PdfPageObservation;
  widthPixels: number;
  heightPixels: number;
  pixels: Uint8Array;
  /** Optional digest-bound provider batch merged through stella caller semantics. */
  externalDetectionBatch?: ExternalDetectionBatch | string | undefined;
  /** User-reviewed regions in normalized displayed-page PDF points. */
  manualRegions?: readonly PdfRect[] | undefined;
  /** Writing the OCR engine did not read, as reported by the provider. */
  unreadAreas?: readonly PdfRect[] | undefined;
};

export type AnonymizePdfRasterOptions = {
  document: Uint8Array;
  pipeline: Pick<
    PreparedNativePipeline,
    "redactText" | "redactTextWithCallerDetections"
  >;
  provider: PdfRasterProvider;
  pages: readonly PdfRasterObservedPageInput[];
  fillRgb?: readonly [number, number, number] | undefined;
  /** Default: `redact`, which fills the areas like any other finding. */
  unreadAreas?: PdfUnreadAreaAction | undefined;
};

const sha256 = (value: Uint8Array): string =>
  createHash("sha256").update(value).digest("hex");

/** Run stella detection, merge optional external detections, then rewrite pixels. */
export const anonymizePdfRaster = ({
  document,
  pipeline,
  provider,
  pages,
  fillRgb = [0, 0, 0],
  unreadAreas = "redact",
}: AnonymizePdfRasterOptions): PdfRasterAnonymizationResult => {
  if (document.byteLength > PDF_DOCUMENT_MAX_BYTES) {
    throw new PdfRasterError(
      PDF_RASTER_ERROR_CODES.limitExceeded,
      "limit-exceeded: PDF source exceeds its byte limit",
    );
  }
  if (pages.length > PDF_MAX_PAGES) {
    throw new PdfRasterError(
      PDF_RASTER_ERROR_CODES.limitExceeded,
      "limit-exceeded: PDF raster page count exceeds its limit",
    );
  }
  let totalPixelBytes = 0;
  let totalObservedTextBytes = 0;
  let totalManualRegions = 0;
  const textEncoder = new TextEncoder();
  for (const page of pages) {
    const observation: unknown = page.observation;
    if (
      typeof observation !== "object" ||
      observation === null ||
      !("text" in observation) ||
      typeof observation.text !== "string"
    ) {
      throw new PdfRasterError(
        PDF_RASTER_ERROR_CODES.invalidContract,
        "invalid-contract: PDF raster observed text is invalid",
      );
    }
    const observedTextBytes = textEncoder.encode(
      page.observation.text,
    ).byteLength;
    if (observedTextBytes > PDF_MAX_PAGE_TEXT_UTF8_BYTES) {
      throw new PdfRasterError(
        PDF_RASTER_ERROR_CODES.limitExceeded,
        "limit-exceeded: PDF raster page text exceeds its byte limit",
      );
    }
    totalObservedTextBytes += observedTextBytes;
    if (totalObservedTextBytes > PDF_MAX_OBSERVED_TEXT_UTF8_BYTES) {
      throw new PdfRasterError(
        PDF_RASTER_ERROR_CODES.limitExceeded,
        "limit-exceeded: PDF raster observed text exceeds its aggregate byte limit",
      );
    }
    const { heightPixels, widthPixels } = page;
    if (
      !Number.isSafeInteger(widthPixels) ||
      !Number.isSafeInteger(heightPixels) ||
      widthPixels <= 0 ||
      heightPixels <= 0
    ) {
      throw new PdfRasterError(
        PDF_RASTER_ERROR_CODES.invalidContract,
        "invalid-contract: PDF raster pixel dimensions are invalid",
      );
    }
    const expected = widthPixels * heightPixels * 3;
    if (
      !Number.isSafeInteger(expected) ||
      expected > PDF_RASTER_MAX_PAGE_BYTES ||
      page.pixels.byteLength !== expected
    ) {
      throw new PdfRasterError(
        PDF_RASTER_ERROR_CODES.limitExceeded,
        "limit-exceeded: PDF raster page pixels exceed limits or have an invalid RGB8 length",
      );
    }
    totalPixelBytes += expected;
    if (
      !Number.isSafeInteger(totalPixelBytes) ||
      totalPixelBytes > PDF_RASTER_MAX_TOTAL_BYTES
    ) {
      throw new PdfRasterError(
        PDF_RASTER_ERROR_CODES.limitExceeded,
        "limit-exceeded: PDF raster pixels exceed their aggregate limit",
      );
    }
    totalManualRegions +=
      (page.manualRegions?.length ?? 0) + (page.unreadAreas?.length ?? 0);
    if (totalManualRegions > PDF_RASTER_MAX_MANUAL_REGIONS) {
      throw new PdfRasterError(
        PDF_RASTER_ERROR_CODES.limitExceeded,
        `limit-exceeded: PDF raster manual regions and unread areas exceed their aggregate limit of ${PDF_RASTER_MAX_MANUAL_REGIONS}; process fewer pages at a time`,
      );
    }
  }
  const unreadPages = pages.flatMap(
    ({ observation, unreadAreas: areas = [] }) =>
      areas.length === 0 ? [] : [{ areas, pageIndex: observation.pageIndex }],
  );
  if (unreadAreas === "refuse" && unreadPages.length > 0) {
    throw new PdfUnreadAreasError(unreadPages);
  }
  const binding = loadNativeAnonymizeBinding();
  let requestPages: PdfRasterRewrite["pages"];
  try {
    requestPages = pages.map((page) => {
      const external =
        page.externalDetectionBatch === undefined
          ? undefined
          : convert_external_detection_batch(
              new TextEncoder().encode(page.observation.text),
              page.externalDetectionBatch,
              { binding },
            );
      const result =
        external === undefined
          ? pipeline.redactText(page.observation.text)
          : pipeline.redactTextWithCallerDetections(page.observation.text, {
              detections: external,
            });
      return {
        observation: page.observation,
        widthPixels: page.widthPixels,
        heightPixels: page.heightPixels,
        pixelSha256: sha256(page.pixels),
        detections: result.resolvedEntities.map(({ start, end }) => ({
          start,
          end,
        })),
        manualRegions: [
          ...(page.manualRegions ?? []),
          ...(page.unreadAreas ?? []),
        ],
      };
    });
  } catch {
    throw new PdfRasterError(
      PDF_RASTER_ERROR_CODES.detectionFailed,
      "detection-failed: PDF raster detection failed",
    );
  }
  const rewritten = rewritePdfRasterFromDetections({
    document,
    request: {
      contractVersion: PDF_RASTER_CONTRACT_VERSION,
      sourceSha256: sha256(document),
      provider,
      fillRgb,
      pages: requestPages,
    },
    pagePixels: pages.map(({ pixels }) => pixels),
  });
  const emptyPageIndexes = pages.flatMap(({ observation, pixels }) =>
    isOneColor(pixels) ? [observation.pageIndex] : [],
  );
  return { ...rewritten, emptyPageIndexes, unreadPages };
};

export { PDF_INSPECTION_ERROR_CODES } from "./types";
export { PDF_RASTER_ERROR_CODES } from "./types";
export { PDF_RASTER_CERTIFICATE_CONTRACT_VERSION } from "./types";
export { PDF_UNREAD_AREA_ACTIONS } from "./types";
export {
  isPdfOcrLanguage,
  PDF_DARKLINE_VERSION,
  PDF_LOCAL_PROVIDER_ERROR_CODES,
  PDF_OCR_LANGUAGES,
  PdfLocalProviderError,
  renderPdfWithDarkline,
} from "./local-provider";
export type {
  LocalPdfRasterObservation,
  LocalPdfRasterPage,
  PdfLocalProviderErrorCode,
  PdfOcrLanguage,
  RenderPdfWithDarklineOptions,
} from "./local-provider";
export type {
  PdfGlyphObservation,
  PdfInspection,
  PdfInspectionErrorCode,
  PdfInspectionGap,
  PdfPageInspection,
  PdfPageObservation,
  PdfRect,
  PdfRiskInventory,
  PdfRasterAnonymizationResult,
  PdfRasterDetection,
  PdfRasterErrorCode,
  PdfRasterPage,
  PdfRasterProvider,
  PdfRasterRewrite,
  PdfRasterRewriteCertificate,
  PdfRasterRewriteResult,
  PdfUnreadAreaAction,
  PdfUnreadPage,
} from "./types";
