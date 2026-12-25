import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  anonymizePdfRaster,
  describeEmptyPages,
  inspectPdf,
  PDF_MAX_OBSERVED_TEXT_UTF8_BYTES,
  PDF_MAX_PAGE_TEXT_UTF8_BYTES,
  PDF_RASTER_CERTIFICATE_CONTRACT_VERSION,
  PDF_RASTER_ERROR_CODES,
  PDF_RASTER_MAX_MANUAL_REGIONS,
  PdfRasterError,
} from "../index";
import type { PdfPageObservation } from "../types";
import { publishedPixels } from "./published-pixels";

const source = readFileSync(
  join(
    import.meta.dir,
    "../../../../crates/anonymize-pdf-core/tests/fixtures/minimal-text.pdf",
  ),
);
const pixels = new Uint8Array(17 * 22 * 3).fill(255);
const observation: PdfPageObservation = {
  pageIndex: 0,
  widthPoints: 612,
  heightPoints: 792,
  text: "Alice",
  glyphs: [
    {
      start: 0,
      end: 5,
      bounds: { left: 72, bottom: 396, right: 216, top: 540 },
      source: "ocr",
    },
  ],
  rendered: true,
  textLayer: "absent",
  ocr: "complete",
  imageCount: 0,
};
const provider = {
  providerId: "synthetic-node-test",
  rendererName: "synthetic-renderer",
  rendererVersion: "1.0.0",
  ocrName: "synthetic-ocr",
  ocrVersion: "1.0.0",
  ocrLanguage: "eng",
};

const detectorResult = (start?: number, end?: number) => ({
  resolvedEntities:
    start === undefined || end === undefined
      ? []
      : [
          {
            start,
            end,
            label: "PERSON",
            text: "Alice",
            score: 1,
            source: "test",
          },
        ],
  redaction: {
    redactedText: "[PERSON]",
    redactionMap: new Map<string, string>(),
    operatorMap: new Map(),
    entityCount: start === undefined ? 0 : 1,
  },
});
const pipeline = (start = 0, end = 5) => ({
  redactText: () => detectorResult(start, end),
  redactTextWithCallerDetections: () => detectorResult(start, end),
});

describe("PDF destructive raster anonymization", () => {
  test("detects text and creates a verified fresh image-only PDF", () => {
    const result = anonymizePdfRaster({
      document: source,
      pipeline: pipeline(),
      provider,
      pages: [{ observation, widthPixels: 17, heightPixels: 22, pixels }],
    });
    expect(result.certificate).toMatchObject({
      contractVersion: PDF_RASTER_CERTIFICATE_CONTRACT_VERSION,
      pageCount: 1,
      detectionCount: 1,
      manualRegionCount: 0,
      mappedRegionCount: 1,
      structurePixelRewriteVerified: true,
      piiCleanGuaranteed: false,
    });
    expect(Buffer.from(result.document).includes("Public fixture")).toBeFalse();
    expect(inspectPdf(result.document).risks).toMatchObject({
      annotationCount: 0,
      embeddedFileCount: 0,
      imageObjectCount: 1,
      metadataStreamCount: 0,
      signatureCount: 0,
    });
  });

  test("destructively fills reviewed manual regions without detector matches", () => {
    const emptyPipeline = {
      redactText: () => detectorResult(),
      redactTextWithCallerDetections: () => detectorResult(),
    };
    const plain = anonymizePdfRaster({
      document: source,
      pipeline: emptyPipeline,
      provider,
      pages: [{ observation, widthPixels: 17, heightPixels: 22, pixels }],
    });
    const redacted = anonymizePdfRaster({
      document: source,
      pipeline: emptyPipeline,
      provider,
      pages: [
        {
          observation,
          widthPixels: 17,
          heightPixels: 22,
          pixels,
          manualRegions: [{ left: 72, bottom: 396, right: 216, top: 540 }],
        },
      ],
    });

    expect(redacted.certificate).toMatchObject({
      detectionCount: 0,
      manualRegionCount: 1,
      mappedRegionCount: 1,
    });
    expect(redacted.certificate.outputSha256).not.toBe(
      plain.certificate.outputSha256,
    );
  });

  test("lists the pages whose pixels all have one color", () => {
    const page = (value: number, changedByte?: number) => {
      const bytes = new Uint8Array(17 * 22 * 3).fill(value);
      if (changedByte !== undefined) bytes[changedByte] = value - 1;
      return bytes;
    };
    const emptyPageIndexes = (pagePixels: Uint8Array) =>
      anonymizePdfRaster({
        document: source,
        pipeline: {
          redactText: () => detectorResult(),
          redactTextWithCallerDetections: () => detectorResult(),
        },
        provider,
        pages: [
          {
            observation: { ...observation, glyphs: [], text: "" },
            widthPixels: 17,
            heightPixels: 22,
            pixels: pagePixels,
          },
        ],
      }).emptyPageIndexes;
    expect(emptyPageIndexes(page(255))).toEqual([0]);
    expect(emptyPageIndexes(page(0))).toEqual([0]);
    for (const changedByte of [0, 500, 17 * 22 * 3 - 1]) {
      expect(emptyPageIndexes(page(255, changedByte))).toEqual([]);
    }
    expect(describeEmptyPages([2])).toBe(
      "page 3 came out empty; compare it with the original",
    );
    expect(describeEmptyPages(Array.from({ length: 22 }, (_, i) => i))).toBe(
      "pages 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20 and 2 more came out empty; compare them with the original",
    );
  });

  test("fills every one of many unread areas", () => {
    const [widthPixels, heightPixels] = [612, 792];
    const page = {
      observation: { ...observation, glyphs: [], text: "" },
      widthPixels,
      heightPixels,
      pixels: new Uint8Array(widthPixels * heightPixels * 3).fill(255),
    };
    const areas = Array.from({ length: 30_000 }, (_, index) => {
      const left = (index % 200) * 3;
      const bottom = Math.floor(index / 200) * 5;
      return { left, bottom, right: left + 1, top: bottom + 1 };
    });
    const result = anonymizePdfRaster({
      document: source,
      pipeline: {
        redactText: () => detectorResult(),
        redactTextWithCallerDetections: () => detectorResult(),
      },
      provider,
      pages: [{ ...page, unreadAreas: areas }],
    });
    expect(result.unreadPages).toEqual([{ areas, pageIndex: 0 }]);
    expect(result.certificate).toMatchObject({
      manualRegionCount: areas.length,
      mappedRegionCount: areas.length,
    });
    const after = publishedPixels(result.document);
    const visible = areas.filter(
      ({ left, top }) => after[((792 - top) * widthPixels + left) * 3] !== 0,
    );
    expect(visible).toEqual([]);
  });

  test.each(["redact", "refuse"] as const)(
    "publishes nothing above the limit of unread areas: %s",
    (unreadAreas) => {
      const area = { left: 72, bottom: 396, right: 216, top: 540 };
      let detections = 0;
      const detect = () => {
        detections += 1;
        return detectorResult();
      };
      const rewrite = () =>
        anonymizePdfRaster({
          document: source,
          pipeline: {
            redactText: detect,
            redactTextWithCallerDetections: detect,
          },
          provider,
          pages: [
            {
              observation,
              widthPixels: 17,
              heightPixels: 22,
              pixels,
              manualRegions: [area],
              unreadAreas: Array.from(
                { length: PDF_RASTER_MAX_MANUAL_REGIONS },
                () => area,
              ),
            },
          ],
          unreadAreas,
        });
      expect(rewrite).toThrow(PdfRasterError);
      expect(rewrite).toThrow(
        `${PDF_RASTER_ERROR_CODES.limitExceeded}: PDF raster manual regions and unread areas exceed their aggregate limit of 1000000; process fewer pages at a time`,
      );
      expect(detections).toBe(0);
    },
  );

  test("fails closed when a selected span lacks complete glyph geometry", () => {
    expect(() =>
      anonymizePdfRaster({
        document: source,
        pipeline: pipeline(0, 6),
        provider,
        pages: [{ observation, widthPixels: 17, heightPixels: 22, pixels }],
      }),
    ).toThrow(PdfRasterError);
  });

  test("never claims that an empty detector result proves the PDF PII-free", () => {
    const emptyPipeline = {
      redactText: () => detectorResult(),
      redactTextWithCallerDetections: () => detectorResult(),
    };
    const result = anonymizePdfRaster({
      document: source,
      pipeline: emptyPipeline,
      provider,
      pages: [{ observation, widthPixels: 17, heightPixels: 22, pixels }],
    });
    expect(result.certificate).toMatchObject({
      detectionCount: 0,
      manualRegionCount: 0,
      mappedRegionCount: 0,
      structurePixelRewriteVerified: true,
      piiCleanGuaranteed: false,
    });
  });

  test("reports detector failures with a stable non-leaking code", () => {
    const failingPipeline = {
      redactText: () => {
        throw new Error("sensitive provider detail");
      },
      redactTextWithCallerDetections: () => detectorResult(),
    };

    try {
      anonymizePdfRaster({
        document: source,
        pipeline: failingPipeline,
        provider,
        pages: [{ observation, widthPixels: 17, heightPixels: 22, pixels }],
      });
      throw new Error("expected detector failure");
    } catch (error) {
      expect(error).toBeInstanceOf(PdfRasterError);
      expect((error as PdfRasterError).code).toBe("detection-failed");
      expect((error as Error).message).toBe(
        "detection-failed: PDF raster detection failed",
      );
    }
  });

  test("rejects invalid pixel buffers before invoking detection", () => {
    let calls = 0;
    const countingPipeline = {
      redactText: () => {
        calls += 1;
        return detectorResult();
      },
      redactTextWithCallerDetections: () => detectorResult(),
    };

    expect(() =>
      anonymizePdfRaster({
        document: source,
        pipeline: countingPipeline,
        provider,
        pages: [
          {
            observation,
            widthPixels: 17,
            heightPixels: 22,
            pixels: pixels.subarray(1),
          },
        ],
      }),
    ).toThrow(PdfRasterError);
    expect(calls).toBe(0);
  });

  test("rejects oversized observed text before invoking detection", () => {
    let calls = 0;
    const recordDetectionCall = () => {
      calls += 1;
      return detectorResult();
    };
    const countingPipeline = {
      redactText: recordDetectionCall,
      redactTextWithCallerDetections: recordDetectionCall,
    };
    const oversizedObservation = {
      ...observation,
      text: "a".repeat(PDF_MAX_PAGE_TEXT_UTF8_BYTES + 1),
    };

    try {
      anonymizePdfRaster({
        document: source,
        pipeline: countingPipeline,
        provider,
        pages: [
          {
            observation: oversizedObservation,
            widthPixels: 17,
            heightPixels: 22,
            pixels,
          },
        ],
      });
      throw new Error("expected observed-text limit failure");
    } catch (error) {
      if (!(error instanceof PdfRasterError)) throw error;
      expect(error.code).toBe("limit-exceeded");
    }
    expect(calls).toBe(0);
  });

  test("rejects aggregate observed text limits before invoking detection", () => {
    let calls = 0;
    const recordDetectionCall = () => {
      calls += 1;
      return detectorResult();
    };
    const countingPipeline = {
      redactText: recordDetectionCall,
      redactTextWithCallerDetections: recordDetectionCall,
    };
    const pageText = "a".repeat(PDF_MAX_PAGE_TEXT_UTF8_BYTES);
    const pageCount =
      PDF_MAX_OBSERVED_TEXT_UTF8_BYTES / PDF_MAX_PAGE_TEXT_UTF8_BYTES;
    const pages = Array.from({ length: pageCount + 1 }, (_, pageIndex) => ({
      observation: {
        ...observation,
        pageIndex,
        text: pageIndex === pageCount ? "a" : pageText,
      },
      widthPixels: 17,
      heightPixels: 22,
      pixels,
    }));

    try {
      anonymizePdfRaster({
        document: source,
        pipeline: countingPipeline,
        provider,
        pages,
      });
      throw new Error("expected aggregate observed-text limit failure");
    } catch (error) {
      if (!(error instanceof PdfRasterError)) throw error;
      expect(error.code).toBe("limit-exceeded");
    }
    expect(calls).toBe(0);
  });
});
