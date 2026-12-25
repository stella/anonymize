import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import {
  mkdtemp,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  inspectPdf,
  PDF_DOCUMENT_MAX_BYTES,
  PdfUnreadAreasError,
} from "@stll/anonymize-pdf";

import {
  type FakeReader,
  installFakeReader,
} from "../../../document-pdf/src/__test__/fake-reader";
import { UsageError } from "../args";
import { type PdfCliPipeline, runPdfCommand } from "../pdf";

const rejectionOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected promise to reject");
};

const fixture = readFileSync(
  join(
    import.meta.dir,
    "../../../../crates/anonymize-pdf-core/tests/fixtures/minimal-text.pdf",
  ),
);

let directory = "";
let inputPath = "";
let fake: FakeReader;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "anonymize pdf cli test-"));
  inputPath = join(directory, "input.pdf");
  await writeFile(inputPath, fixture, { flag: "wx", mode: 0o600 });
  fake = await installFakeReader(directory, "reader");
});

afterAll(async () => {
  if (directory) await rm(directory, { force: true, recursive: true });
});

const detectorResult = {
  resolvedEntities: [
    {
      start: 0,
      end: 5,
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
    entityCount: 1,
  },
};
const pipeline: PdfCliPipeline = {
  redactText: () => detectorResult,
  redactTextWithCallerDetections: () => detectorResult,
};

const nothingFound = {
  resolvedEntities: [],
  redaction: { ...detectorResult.redaction, redactedText: "", entityCount: 0 },
};
const emptyPipeline: PdfCliPipeline = {
  redactText: () => nothingFound,
  redactTextWithCallerDetections: () => nothingFound,
};

const args = (outputPath: string, sourcePath = inputPath): string[] => [
  "anonymize",
  "--output",
  outputPath,
  "--ocr-language",
  "en",
  "--dpi",
  "72",
  "--pdf-reader",
  fake.readerPath,
  "--ocr-models",
  fake.ocrModelsDirectory,
  "--quiet",
  sourcePath,
];

describe("PDF CLI workflow", () => {
  test("publishes a verified fresh image-only output", async () => {
    const outputPath = join(directory, "output.pdf");
    await runPdfCommand({
      argv: args(outputPath),
      preparePipeline: async ({ detection }) => {
        expect(detection.threshold).toBe(0.3);
        return pipeline;
      },
    });

    const output = await readFile(outputPath);
    expect(Buffer.from(output).includes("Public fixture")).toBeFalse();
    expect(inspectPdf(output).risks).toMatchObject({
      annotationCount: 0,
      embeddedFileCount: 0,
      imageObjectCount: 1,
      metadataStreamCount: 0,
    });
  });

  describe("a page with a word that OCR left out", () => {
    let incomplete: FakeReader;

    beforeAll(async () => {
      incomplete = await installFakeReader(directory, "incomplete", {
        ink: [{ left: 112, top: 80, width: 24, height: 12 }],
      });
    });

    const incompleteArgs = (outputPath: string, ...options: string[]) => [
      ...args(outputPath).map((value) =>
        value === fake.readerPath ? incomplete.readerPath : value,
      ),
      ...options,
    ];

    test("warns even with --quiet and lists the area in --json", async () => {
      const written = { stderr: "", stdout: "" };
      const spies = (["stderr", "stdout"] as const).map((stream) =>
        spyOn(process[stream], "write").mockImplementation((chunk) => {
          written[stream] += String(chunk);
          return true;
        }),
      );
      const outputPath = join(directory, "incomplete-output.pdf");
      try {
        await runPdfCommand({
          argv: incompleteArgs(outputPath, "--json"),
          preparePipeline: async () => pipeline,
        });
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(written.stderr).toMatch(
        /^anonymize: warning: OCR did not read all writing\..*: page 1: \d+,\d+,\d+,\d+\n$/u,
      );
      expect(JSON.parse(written.stdout)).toMatchObject({
        detectionCount: 1,
        manualRegionCount: 1,
        unreadPages: [{ areas: [{}], pageIndex: 0 }],
      });
      expect((await readFile(outputPath)).length).toBeGreaterThan(0);
    });

    test("writes no output with --unread-areas refuse", async () => {
      const outputPath = join(directory, "refused-output.pdf");
      expect(
        await rejectionOf(
          runPdfCommand({
            argv: incompleteArgs(outputPath, "--unread-areas", "refuse"),
            preparePipeline: async () => pipeline,
          }),
        ),
      ).toBeInstanceOf(PdfUnreadAreasError);
      expect(existsSync(outputPath)).toBeFalse();
    });

    test("does not offer to keep the areas visible", async () => {
      expect(
        await rejectionOf(
          runPdfCommand({
            argv: incompleteArgs(
              join(directory, "kept-output.pdf"),
              "--unread-areas",
              "keep",
            ),
            preparePipeline: async () => pipeline,
          }),
        ),
      ).toMatchObject({
        message: "--unread-areas must be one of redact, refuse",
      });
    });
  });

  test("names an empty page even with --quiet and writes it", async () => {
    const blank = await installFakeReader(directory, "blank", {
      isBlank: true,
    });
    const written: string[] = [];
    const spy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    const outputPath = join(directory, "blank-output.pdf");
    try {
      await runPdfCommand({
        argv: args(outputPath).map((value) =>
          value === fake.readerPath ? blank.readerPath : value,
        ),
        preparePipeline: async () => emptyPipeline,
      });
    } finally {
      spy.mockRestore();
    }
    expect(written).toEqual([
      "anonymize: warning: page 1 came out empty; compare it with the original\n",
    ]);
    expect((await readFile(outputPath)).length).toBeGreaterThan(0);
  });

  test("rejects an OCR language that cannot be read as a usage failure", async () => {
    let pipelineCalls = 0;
    const argv = args(join(directory, "language-output.pdf")).map((value) =>
      value === "en" ? "ru" : value,
    );
    const error = await rejectionOf(
      runPdfCommand({
        argv,
        preparePipeline: async () => {
          pipelineCalls += 1;
          return pipeline;
        },
      }),
    );
    expect(error).toBeInstanceOf(UsageError);
    expect(error).toMatchObject({
      message: expect.stringContaining("--ocr-language must be one of"),
    });
    expect(pipelineCalls).toBe(0);
  });

  test("rejects input overwrite and symlink inputs", async () => {
    expect(
      await rejectionOf(
        runPdfCommand({
          argv: args(inputPath),
          preparePipeline: async () => pipeline,
        }),
      ),
    ).toBeInstanceOf(UsageError);

    const symlinkPath = join(directory, "input-link.pdf");
    await symlink(inputPath, symlinkPath);
    expect(
      await rejectionOf(
        runPdfCommand({
          argv: args(join(directory, "symlink-output.pdf"), symlinkPath),
          preparePipeline: async () => pipeline,
        }),
      ),
    ).toBeInstanceOf(UsageError);
  });

  test("reports a missing input as usage failure before pipeline preparation", async () => {
    let pipelineCalls = 0;
    expect(
      await rejectionOf(
        runPdfCommand({
          argv: args(
            join(directory, "missing-output.pdf"),
            join(directory, "missing-input.pdf"),
          ),
          preparePipeline: async () => {
            pipelineCalls += 1;
            return pipeline;
          },
        }),
      ),
    ).toBeInstanceOf(UsageError);
    expect(pipelineCalls).toBe(0);
  });

  test("rejects oversized sparse inputs before pipeline preparation", async () => {
    const oversized = join(directory, "oversized.pdf");
    await writeFile(oversized, "", { flag: "wx", mode: 0o600 });
    await truncate(oversized, PDF_DOCUMENT_MAX_BYTES + 1);
    let pipelineCalls = 0;

    expect(
      await rejectionOf(
        runPdfCommand({
          argv: args(join(directory, "oversized-output.pdf"), oversized),
          preparePipeline: async () => {
            pipelineCalls += 1;
            return pipeline;
          },
        }),
      ),
    ).toBeInstanceOf(UsageError);
    expect(pipelineCalls).toBe(0);
  });

  test("atomically refuses an output created after preflight", async () => {
    const outputPath = join(directory, "raced-output.pdf");
    const marker = Buffer.from("do not replace");

    expect(
      await rejectionOf(
        runPdfCommand({
          argv: args(outputPath),
          preparePipeline: async () => {
            await writeFile(outputPath, marker, { flag: "wx", mode: 0o600 });
            return pipeline;
          },
        }),
      ),
    ).toBeInstanceOf(UsageError);
    expect(await readFile(outputPath)).toEqual(marker);
  });
});
