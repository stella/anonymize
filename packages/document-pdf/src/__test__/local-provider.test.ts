import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";

import darkline from "../../darkline.json";
import {
  anonymizePdfRaster,
  inspectPdf,
  PDF_LOCAL_PROVIDER_ERROR_CODES,
  PDF_OCR_LANGUAGES,
  PDF_RASTER_ERROR_CODES,
  PdfUnreadAreasError,
  renderPdfWithDarkline,
} from "../index";
import {
  type FakeDarklineBehavior,
  installFakeDarkline,
} from "./fake-darkline";
import { publishedPixels } from "./published-pixels";

const rejectionOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected promise to reject");
};

const source = readFileSync(
  join(
    import.meta.dir,
    "../../../../crates/anonymize-pdf-core/tests/fixtures/minimal-text.pdf",
  ),
);

const pdfWithPageSize = (
  width: number,
  height: number,
  pageCount = 1,
): Uint8Array => {
  const contents = pageCount + 3;
  const pages = Array.from(
    { length: pageCount },
    () =>
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources <<>> /Contents ${contents} 0 R >>`,
  );
  const kids = pages.map((_, index) => `${index + 3} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`,
    ...pages,
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n`;
  document += "0000000000 65535 f \n";
  for (const offset of offsets.slice(1)) {
    document += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(document, "ascii");
};

let fakeDirectory = "";
let installed = 0;

beforeAll(async () => {
  fakeDirectory = await mkdtemp(join(tmpdir(), "stella pdf provider test-"));
});

afterAll(async () => {
  if (fakeDirectory) await rm(fakeDirectory, { force: true, recursive: true });
});

const install = (behavior?: FakeDarklineBehavior) => {
  installed += 1;
  return installFakeDarkline(fakeDirectory, String(installed), behavior);
};

type FakeCall = {
  args: readonly string[];
  environment: Readonly<Record<string, string>>;
  pixelSha256?: string;
};

const isFakeCall = (value: unknown): value is FakeCall =>
  typeof value === "object" &&
  value !== null &&
  "args" in value &&
  Array.isArray(value.args) &&
  "environment" in value &&
  typeof value.environment === "object";

const callsFrom = async (path: string): Promise<readonly FakeCall[]> =>
  (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((entry) => {
      const call: unknown = JSON.parse(entry);
      if (!isFakeCall(call)) throw new Error("unexpected fake darkline call");
      return call;
    });

const renderWith = async (behavior: FakeDarklineBehavior) => {
  const { darklinePath, ocrModelsDirectory } = await install(behavior);
  return renderPdfWithDarkline({
    document: source,
    dpi: 72,
    ocrLanguage: "en",
    darklinePath,
    ocrModelsDirectory,
  });
};

const ALICE = { text: "Alice", left: 72, top: 80, width: 36, height: 12 };
const BOB = { text: "Bob", left: 112, top: 80, width: 24, height: 12 };

const detectorResult = {
  resolvedEntities: [
    {
      start: 0,
      end: 5,
      label: "PERSON",
      text: "Alice Bob",
      score: 1,
      source: "test",
    },
  ],
  redaction: {
    redactedText: "[PERSON]",
    redactionMap: new Map<string, string>(),
    operatorMap: new Map(),
    entityCount: 1,
  },
};

const nothingFound = {
  redactText: () => ({ ...detectorResult, resolvedEntities: [] }),
  redactTextWithCallerDetections: () => ({
    ...detectorResult,
    resolvedEntities: [],
  }),
};

describe("local darkline PDF provider", () => {
  test("renders and OCRs sequentially into the destructive rewrite contract", async () => {
    const rendered = await renderWith({ lines: [[ALICE, BOB]] });
    expect(rendered.pages[0]?.observation.glyphs).toMatchObject([
      { start: 0, end: 5 },
      { start: 6, end: 9 },
    ]);

    expect(rendered.provider).toEqual({
      providerId: "darkline-local",
      rendererName: "darkline",
      rendererVersion: darkline.version,
      ocrName: "darkline PP-OCR",
      ocrVersion: "PP-OCRv6_small_det+PP-OCRv6_small_rec",
      ocrLanguage: "en",
    });
    expect(rendered.pages).toHaveLength(1);
    expect(rendered.pages[0]?.observation).toMatchObject({
      pageIndex: 0,
      widthPoints: 612,
      heightPoints: 792,
      text: "Alice Bob",
      rendered: true,
      textLayer: "absent",
      ocr: "complete",
    });

    const result = anonymizePdfRaster({
      document: source,
      pipeline: {
        redactText: () => detectorResult,
        redactTextWithCallerDetections: () => detectorResult,
      },
      provider: rendered.provider,
      pages: rendered.pages,
    });

    expect(result.certificate).toMatchObject({
      detectionCount: 1,
      structurePixelRewriteVerified: true,
      piiCleanGuaranteed: false,
      provider: { ocrLanguage: "en" },
    });
    expect(inspectPdf(result.document).risks).toMatchObject({
      annotationCount: 0,
      embeddedFileCount: 0,
      metadataStreamCount: 0,
    });
  });

  test("separates recognized lines and accepts a blank page", async () => {
    const lines = await renderWith({ lines: [[ALICE], [BOB]] });
    expect(lines.pages[0]?.observation.text).toBe("Alice\nBob");
    expect(lines.pages[0]?.observation.glyphs).toMatchObject([
      { start: 0, end: 5 },
      { start: 6, end: 9 },
    ]);

    const blank = await renderWith({ lines: [] });
    expect(blank.pages[0]?.observation).toMatchObject({
      text: "",
      glyphs: [],
      ocr: "complete",
    });
  });

  test("fills a word that darkline left out of its report", async () => {
    const rendered = await renderWith({ ink: [BOB], lines: [[ALICE]] });
    expect(rendered.pages[0]?.observation.text).toBe("Alice");
    const [area, ...others] = rendered.pages[0]?.unreadAreas ?? [];
    expect(others).toEqual([]);
    if (area === undefined) throw new Error("expected one unread area");
    expect(area.left).toBeWithin(100, 113);
    expect(area.right).toBeWithin(136, 150);
    expect(area.top).toBeWithin(792 - 80, 792 - 68);
    expect(area.bottom).toBeWithin(792 - 104, 792 - 91);

    const result = anonymizePdfRaster({
      document: source,
      pipeline: nothingFound,
      provider: rendered.provider,
      pages: rendered.pages,
    });
    expect(result.unreadPages).toEqual([{ areas: [area], pageIndex: 0 }]);
    expect(result.certificate).toMatchObject({
      detectionCount: 0,
      manualRegionCount: 1,
    });
    const before = rendered.pages[0]?.pixels ?? new Uint8Array();
    const after = publishedPixels(result.document);
    expect(after).toHaveLength(before.length);
    const isWhite = (pixels: Uint8Array, x: number, y: number): boolean =>
      pixels[(y * 612 + x) * 3] === 255;
    for (let y = BOB.top; y < BOB.top + BOB.height; y += 1) {
      for (let x = BOB.left; x < BOB.left + BOB.width; x += 1) {
        expect(isWhite(after, x, y)).toBeFalse();
      }
    }
    expect(isWhite(after, ALICE.left, ALICE.top)).toBeTrue();
  });

  test("reports a joined word whose outline hides an unread word", async () => {
    const word = { height: 12, top: 80 };
    const joined = { ...word, text: "ofLeeds", left: 148, width: 108 };
    const rendered = await renderWith({
      lines: [
        [
          { ...word, text: "Alice", left: 72, width: 25 },
          { ...word, text: "Atherton", left: 101, width: 43 },
          joined,
        ],
      ],
    });
    const page = rendered.pages[0];
    expect(page?.observation.text).toBe("Alice Atherton ofLeeds");
    expect(page?.unreadAreas).toHaveLength(1);
    expect(page?.unreadAreas[0]?.left).toBeWithin(138, 149);
    expect(page?.unreadAreas[0]?.right).toBeWithin(255, 268);
  });

  test("keeps a doubtful word for detection and reports its area", async () => {
    const rendered = await renderWith({
      lines: [[ALICE, { ...BOB, confidence: 0.79 }]],
    });
    const page = rendered.pages[0];
    expect(page?.observation.text).toBe("Alice Bob");
    expect(page?.unreadAreas).toHaveLength(1);
    expect(page?.unreadAreas).toEqual(
      page?.observation.glyphs.slice(1).map(({ bounds }) => bounds),
    );

    const certain = await renderWith({
      lines: [[ALICE, { ...BOB, confidence: 0.8 }]],
    });
    expect(certain.pages[0]?.unreadAreas).toEqual([]);
  });

  const strokes = ["WWWW", "(WWWWW)", "WMWWWWW", "MMMW", "WMMM."];
  const printed = [
    "AAA",
    "AAAA",
    "A.A.A.",
    "ooo",
    "xxx",
    "MMMM",
    "III",
    "WWW",
    "Www.",
    "www",
    "wwww",
    "WWWa",
    "WWW1",
    "WMW",
    "wmww",
    "WMWA",
  ];
  test.each([
    ...strokes.map((text) => ({ isUnread: true, text })),
    ...printed.map((text) => ({ isUnread: false, text })),
  ])(
    "tells pen strokes from a printed word: %j",
    async ({ isUnread, text }) => {
      const rendered = await renderWith({
        lines: [[ALICE, { ...BOB, confidence: 0.99, text }]],
      });
      const { observation, unreadAreas } = rendered.pages[0] ?? {};
      expect(observation?.text).toBe(`Alice ${text}`);
      const bounds = observation?.glyphs[1]?.bounds;
      if (bounds === undefined) throw new Error("expected a second word");
      if (isUnread) expect(unreadAreas).toContainEqual(bounds);
      else expect(unreadAreas).not.toContainEqual(bounds);
    },
  );

  test("refuses a page that was not read completely when asked to", async () => {
    const rendered = await renderWith({ ink: [BOB], lines: [[ALICE]] });
    let detections = 0;
    const refused = await rejectionOf(
      Promise.resolve().then(() =>
        anonymizePdfRaster({
          document: source,
          pipeline: {
            redactText: () => {
              detections += 1;
              return detectorResult;
            },
            redactTextWithCallerDetections: () => detectorResult,
          },
          provider: rendered.provider,
          pages: rendered.pages,
          unreadAreas: "refuse",
        }),
      ),
    );
    expect(refused).toBeInstanceOf(PdfUnreadAreasError);
    expect(refused).toMatchObject({
      code: PDF_RASTER_ERROR_CODES.unreadAreas,
      message: expect.stringMatching(
        /^unread-areas: .*: page 1: 1\d\d,\d+,1\d\d,7\d\d$/u,
      ),
      unreadPages: [{ areas: rendered.pages[0]?.unreadAreas, pageIndex: 0 }],
    });
    expect(detections).toBe(0);
  });

  test("recognizes exactly the pixels it returns, not the source page", async () => {
    const { callsPath, darklinePath, ocrModelsDirectory } = await install();
    const rendered = await renderPdfWithDarkline({
      document: source,
      dpi: 72,
      ocrLanguage: "en",
      darklinePath,
      ocrModelsDirectory,
    });
    const [, render, ocr] = await callsFrom(callsPath);
    const published = createHash("sha256")
      .update(rendered.pages[0]?.pixels ?? new Uint8Array())
      .digest("hex");
    expect(render?.pixelSha256).toBe(published);
    expect(ocr?.pixelSha256).toBe(published);
    expect(ocr?.args[2]).not.toBe(render?.args[2]);
  });

  test("covers accents and descenders outside the reported word box", async () => {
    const upright = await renderWith({ lines: [[ALICE]] });
    const bounds = upright.pages[0]?.observation.glyphs[0]?.bounds;
    expect(bounds?.left).toBeCloseTo(72 - 1.2, 6);
    expect(bounds?.right).toBeCloseTo(108 + 1.2, 6);
    expect(bounds?.top).toBeCloseTo(792 - 80 + 5.4, 6);
    expect(bounds?.bottom).toBeCloseTo(792 - 92 - 3.6, 6);

    // Text reading downwards: its top edge faces right.
    const quad = [
      [92, 72],
      [92, 108],
      [80, 108],
      [80, 72],
    ];
    const rotated = await renderWith({
      ocrReport: {
        lines: [
          { text: "Alice", words: [{ text: "Alice", quad, confidence: 1 }] },
        ],
      },
    });
    const turned = rotated.pages[0]?.observation.glyphs[0]?.bounds;
    expect(turned?.left).toBeCloseTo(80 - 3.6, 6);
    expect(turned?.right).toBeCloseTo(92 + 5.4, 6);
    expect(turned?.top).toBeCloseTo(792 - 72 + 1.2, 6);
    expect(turned?.bottom).toBeCloseTo(792 - 108 - 1.2, 6);

    const edge = await renderWith({
      lines: [[{ ...ALICE, left: 0, top: 0 }]],
    });
    expect(edge.pages[0]?.observation.glyphs[0]?.bounds).toMatchObject({
      left: 0,
      top: 792,
    });
  });

  test("passes no ambient environment and leaves no files behind", async () => {
    const { callsPath, darklinePath, ocrModelsDirectory } = await install();
    process.env["STELLA_TEST_SECRET"] = "synthetic";
    try {
      await renderPdfWithDarkline({
        document: source,
        dpi: 72,
        ocrLanguage: "cs",
        darklinePath,
        ocrModelsDirectory,
      });
    } finally {
      delete process.env["STELLA_TEST_SECRET"];
    }
    const calls = await callsFrom(callsPath);
    expect(calls).toHaveLength(3);
    for (const { environment } of calls) {
      expect(environment).not.toHaveProperty("STELLA_TEST_SECRET");
      const home = environment["HOME"] ?? "";
      expect(home).toStartWith(join(tmpdir(), "stella-anonymize-pdf-"));
      expect(home).not.toBe(homedir());
      expect(environment["TMPDIR"]).toBe(home);
      expect(existsSync(dirname(home))).toBeFalse();
    }
    expect(calls[2]?.args).toEqual(
      expect.arrayContaining([
        "--engine=paddle",
        "--force",
        "--lang=cs",
        `--models=${ocrModelsDirectory}`,
        "--no-cache",
      ]),
    );
  });

  test("leaves no files behind for any spelling of the temporary folder", async () => {
    const { callsPath, darklinePath, ocrModelsDirectory } = await install();
    const temporary = join(fakeDirectory, "temporary files");
    await mkdir(temporary);
    const before = process.env["TMPDIR"];
    try {
      for (const spelling of [
        `${temporary}//`,
        `${temporary}/./`,
        `${dirname(temporary)}//temporary files`,
        relative(process.cwd(), temporary),
      ]) {
        process.env["TMPDIR"] = spelling;
        await renderPdfWithDarkline({
          document: source,
          dpi: 72,
          ocrLanguage: "en",
          darklinePath,
          ocrModelsDirectory,
        });
        expect(await readdir(temporary)).toEqual([]);
      }
    } finally {
      if (before === undefined) delete process.env["TMPDIR"];
      else process.env["TMPDIR"] = before;
    }
    const calls = await callsFrom(callsPath);
    for (const { args } of calls.filter(
      ({ args: [first] }) => first === "--json",
    )) {
      expect(isAbsolute(args[2] ?? "")).toBeTrue();
    }
  });

  test("rejects paths with control characters before execution", async () => {
    const { callsPath, darklinePath, ocrModelsDirectory } = await install();
    for (const paths of [
      { darklinePath: `${darklinePath}\n`, ocrModelsDirectory },
      { darklinePath: `\u001b[2J${darklinePath}`, ocrModelsDirectory },
      { darklinePath, ocrModelsDirectory: `${ocrModelsDirectory}\u0085` },
    ]) {
      expect(
        await rejectionOf(
          renderPdfWithDarkline({
            document: source,
            dpi: 72,
            ocrLanguage: "en",
            ...paths,
          }),
        ),
      ).toMatchObject({ code: PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOptions });
    }
    expect(existsSync(callsPath)).toBeFalse();
  });

  test("rejects mixed, option-shaped and unreadable OCR languages before execution", async () => {
    const { callsPath, darklinePath, ocrModelsDirectory } = await install();
    // darkline would read the last three in the wrong alphabet without an error.
    for (const language of ["cs+de", "--psm", "", "eng", "ru", "el", "vi"]) {
      expect(
        await rejectionOf(
          renderPdfWithDarkline({
            document: source,
            dpi: 72,
            // @ts-expect-error JavaScript callers can pass any string.
            ocrLanguage: language,
            darklinePath,
            ocrModelsDirectory,
          }),
        ),
      ).toMatchObject({
        code: PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOptions,
        message: expect.stringContaining(PDF_OCR_LANGUAGES.join(", ")),
      });
    }
    expect(existsSync(callsPath)).toBeFalse();
  });

  test("accepts only the pinned darkline version", async () => {
    const [major = 0, minor = 0, patch = 0] = darkline.version
      .split(".")
      .map(Number);
    for (const version of [
      `${major}.${minor}.${patch + 1}`,
      `${major + 1}.0.0`,
      `${major}.${minor - 1}.99`,
      `${darkline.version}-beta.1`,
    ]) {
      expect(
        await rejectionOf(renderWith({ versionOutput: `darkline ${version}` })),
      ).toMatchObject({
        code: PDF_LOCAL_PROVIDER_ERROR_CODES.unsupportedVersion,
        message: expect.stringContaining(`releases/tag/v${darkline.version}`),
      });
    }
    for (const versionOutput of ["", `other ${darkline.version}`]) {
      expect(await rejectionOf(renderWith({ versionOutput }))).toMatchObject({
        code: PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOutput,
      });
    }
  });

  test("documents the pinned release in the install steps", () => {
    const readme = readFileSync(
      join(import.meta.dir, "../../README.md"),
      "utf8",
    );
    const versions = readme.match(/(?<=darkline[- ]|\/v)\d+\.\d+\.\d+/gu);
    const revisions = readme.match(/\b[0-9a-f]{40}\b/gu);
    expect(new Set(versions)).toEqual(new Set([darkline.version]));
    expect(new Set(revisions)).toEqual(new Set([darkline.revision]));
  });

  test("says where to get darkline when it is missing", async () => {
    const { ocrModelsDirectory } = await install();
    expect(
      await rejectionOf(
        renderPdfWithDarkline({
          document: source,
          dpi: 72,
          ocrLanguage: "en",
          darklinePath: join(fakeDirectory, "missing"),
          ocrModelsDirectory,
        }),
      ),
    ).toMatchObject({
      code: PDF_LOCAL_PROVIDER_ERROR_CODES.executableFailed,
      message: expect.stringMatching(
        /ENOENT.*releases\/tag\/v.*pass its path$/u,
      ),
    });
  });

  test("names the command that installs missing OCR models", async () => {
    const { callsPath, darklinePath } = await install();
    const ocrModelsDirectory = join(fakeDirectory, "client's models");
    expect(
      await rejectionOf(
        renderPdfWithDarkline({
          document: source,
          dpi: 72,
          ocrLanguage: "en",
          darklinePath,
          ocrModelsDirectory,
        }),
      ),
    ).toMatchObject({
      code: PDF_LOCAL_PROVIDER_ERROR_CODES.ocrModelsMissing,
      message: expect.stringContaining(
        `(on Windows, in Git Bash): curl -fsSL https://raw.githubusercontent.com/anomalyco/darkline/${darkline.revision}/crates/ocr/scripts/fetch-models.sh | READER_OCR_MODELS='${fakeDirectory}/client'\\''s models' sh`,
      ),
    });
    expect(existsSync(callsPath)).toBeFalse();
  });

  test("requires the model that recognizes sideways pages", async () => {
    const { callsPath, darklinePath, ocrModelsDirectory } = await install();
    await rm(
      join(ocrModelsDirectory, "PP-LCNet_x1_0_doc_ori", "inference.onnx"),
    );
    expect(
      await rejectionOf(
        renderPdfWithDarkline({
          document: source,
          dpi: 72,
          ocrLanguage: "en",
          darklinePath,
          ocrModelsDirectory,
        }),
      ),
    ).toMatchObject({
      code: PDF_LOCAL_PROVIDER_ERROR_CODES.ocrModelsMissing,
      message: expect.stringContaining("PP-LCNet_x1_0_doc_ori"),
    });
    expect(existsSync(callsPath)).toBeFalse();
  });

  const malformedPages: readonly FakeDarklineBehavior[] = [
    { pageAlpha: 254 },
    { pageBytesDropped: 1 },
    { pageBytesDropped: 40 },
    { pagePoints: { width: 612, height: 700 } },
    { renderPage: { truncated: true } },
    { renderPage: { page: 2 } },
    { renderPage: { width: 611 } },
    { renderPage: { height: 794 } },
    { renderPage: { width: "612" } },
  ];
  test.each(malformedPages)(
    "fails closed on malformed renderer output: %j",
    async (behavior) => {
      expect(await rejectionOf(renderWith(behavior))).toMatchObject({
        code: PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOutput,
      });
    },
  );

  const word = {
    text: "Alice",
    confidence: 1,
    quad: [
      [72, 80],
      [108, 80],
      [108, 92],
      [72, 92],
    ],
  };
  const line = (fields: Readonly<Record<string, unknown>>) => ({
    ocrReport: {
      word_count: 1,
      lines: [{ text: "Alice", words: [word], ...fields }],
    },
  });
  const incompleteReports: readonly FakeDarklineBehavior[] = [
    { ocrReport: { schema: "reader.ocr/2" } },
    { ocrReport: { engine: "vision" } },
    { ocrReport: { engine: "paddle:PP-OCRv6_tiny_det+PP-OCRv6_tiny_rec" } },
    { ocrReport: { page: 2 } },
    { ocrReport: { width: 300 } },
    { ocrReport: { regions: [] } },
    { ocrReport: { regions: [{ whole_page: false }] } },
    { ocrReport: { word_count: 2 } },
    { ocrReport: { lines: null } },
    line({ text: "Alice Bob" }),
    line({ text: "Bob Alice" }),
    line({ text: "Bob" }),
    line({ words: [] }),
    line({ text: "Ali\u0000ce" }),
    line({ words: [{ ...word, text: "" }] }),
    line({ words: [{ ...word, quad: word.quad.slice(1) }] }),
    line({ words: [{ ...word, quad: [[72, null], ...word.quad.slice(1)] }] }),
    line({ words: [{ ...word, quad: word.quad.map(() => [72, 80]) }] }),
    line({ words: [{ ...word, confidence: undefined }] }),
    line({ words: [{ ...word, confidence: 50 }] }),
    { lines: [[{ ...ALICE, left: 700 }]] },
  ];
  test.each(incompleteReports)(
    "fails closed when OCR does not account for the complete page: %j",
    async (behavior) => {
      expect(await rejectionOf(renderWith(behavior))).toMatchObject({
        code: PDF_LOCAL_PROVIDER_ERROR_CODES.invalidOutput,
      });
    },
  );

  test.each([
    ["render", { signal: "SIGSEGV" }, "page 2 (stopped by SIGSEGV)"],
    ["render", { exitCode: 6 }, "page 2 (exit code 6)"],
    ["ocr", { signal: "SIGABRT" }, "page 2 (stopped by SIGABRT)"],
    ["ocr", { signal: "SIGKILL" }, "page 2 (stopped by SIGKILL)"],
  ] as const)(
    "rejects the document when darkline dies after its output: %s %j",
    async (step, end, message) => {
      const { callsPath, darklinePath, ocrModelsDirectory } = await install({
        ends: { step, page: 2, ...end },
      });
      expect(
        await rejectionOf(
          renderPdfWithDarkline({
            document: pdfWithPageSize(612, 792, 2),
            dpi: 72,
            ocrLanguage: "en",
            darklinePath,
            ocrModelsDirectory,
          }),
        ),
      ).toMatchObject({
        code: PDF_LOCAL_PROVIDER_ERROR_CODES.pageFailed,
        message: expect.stringContaining(message),
      });
      const home = (await callsFrom(callsPath)).at(0)?.environment["HOME"];
      expect(home).toBeString();
      expect(existsSync(dirname(home ?? ""))).toBeFalse();
    },
  );

  test("rejects projected raster limits before invoking darkline", async () => {
    expect(
      await rejectionOf(
        renderPdfWithDarkline({
          document: pdfWithPageSize(100_000, 100_000),
          dpi: 72,
          ocrLanguage: "en",
          darklinePath: join(fakeDirectory, "must-not-run-darkline"),
          ocrModelsDirectory: join(fakeDirectory, "must-not-be-read"),
        }),
      ),
    ).toMatchObject({
      code: PDF_LOCAL_PROVIDER_ERROR_CODES.limitExceeded,
    });
  });

  test("keeps fractional native page geometry instead of pixel rounding", async () => {
    const { darklinePath, ocrModelsDirectory } = await install({
      pagePoints: { width: 595.28, height: 841.89 },
    });
    const rendered = await renderPdfWithDarkline({
      document: pdfWithPageSize(595.28, 841.89),
      dpi: 72,
      ocrLanguage: "en",
      darklinePath,
      ocrModelsDirectory,
    });

    const page = rendered.pages.at(0);
    if (page === undefined) throw new Error("expected one rendered PDF page");
    expect(page.observation.widthPoints).toBeCloseTo(595.28, 4);
    expect(page.observation.heightPoints).toBeCloseTo(841.89, 4);
  });

  test("accepts an A4 page scanned at 100 DPI", async () => {
    const { darklinePath, ocrModelsDirectory } = await install({
      pagePoints: { width: 595.44, height: 841.68 },
    });
    const observed = await renderPdfWithDarkline({
      document: pdfWithPageSize(595.44, 841.68),
      dpi: 300,
      ocrLanguage: "en",
      darklinePath,
      ocrModelsDirectory,
    });
    expect(observed.pages[0]).toMatchObject({
      heightPixels: 3507,
      widthPixels: 2481,
    });
  });

  test("bounds hung executables with a timeout", async () => {
    const { darklinePath, ocrModelsDirectory } = await install({
      versionDelayMs: 1000,
    });
    expect(
      await rejectionOf(
        renderPdfWithDarkline({
          document: source,
          dpi: 72,
          ocrLanguage: "en",
          darklinePath,
          ocrModelsDirectory,
          timeoutMs: 100,
        }),
      ),
    ).toMatchObject({
      code: PDF_LOCAL_PROVIDER_ERROR_CODES.executableFailed,
    });
  });
});
