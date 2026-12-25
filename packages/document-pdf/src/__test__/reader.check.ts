/**
 * Runs the PDF reader itself on made-up pages. The reader and its models are
 * built and downloaded for this check, so `bun test` does not find this file:
 *
 *   bun test ./src/__test__/reader.check.ts
 *
 * `STELLA_PDF_READER` and `STELLA_PDF_MODELS` name them when they are not in
 * the `reader` folder of this package.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { installedReaderFiles } from "../reader-files";
import {
  BLANK_PDFS,
  hostilePdfs,
  MADE_UP_WORDS,
  scanPage,
  showsStartedPicture,
  STARTED_PICTURE_PDF,
  textPage,
} from "./made-up-pdfs";

const TIME_LIMIT_MS = 20_000;
const MIB = 1024 * 1024;
const MEMORY_LIMIT_MIB = 4096;
const SIZE = { height: 3300, width: 2550 } as const;

const installed = installedReaderFiles();
const reader = resolve(
  process.env["STELLA_PDF_READER"] ?? installed.readerPath ?? "",
);
const models = resolve(
  process.env["STELLA_PDF_MODELS"] ?? installed.ocrModelsDirectory,
);

let directory = "";
let runs = 0;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "stella pdf reader check-"));
});

afterAll(async () => {
  if (directory) await rm(directory, { force: true, recursive: true });
});

const read = async (document: Uint8Array, changes: readonly string[] = []) => {
  runs += 1;
  const source = join(directory, `${runs}.pdf`);
  const output = join(directory, `${runs}.rgb`);
  await writeFile(source, document);
  const args = [
    `--source=${source}`,
    "--page=1",
    `--height=${SIZE.height}`,
    "--dpi=300",
    `--models=${models}`,
    "--language=en",
    `--output=${output}`,
  ].map(
    (argument) =>
      changes.find(
        (change) => change.split("=").at(0) === argument.split("=").at(0),
      ) ?? argument,
  );
  const started = performance.now();
  const child = Bun.spawnSync([reader, ...args], {
    env: {},
    killSignal: "SIGKILL",
    timeout: TIME_LIMIT_MS,
  });
  return {
    exitCode: child.exitCode,
    megabytes: Math.round(child.resourceUsage.maxRSS / MIB),
    milliseconds: Math.round(performance.now() - started),
    output,
    reason: child.stderr.toString().trim().slice(0, 200),
    report: child.stdout.toString(),
    signal: child.signalCode,
  };
};

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const wordsIn = (report: string): readonly string[] =>
  Array.from(report.matchAll(/"text":"([^"]+)"/gu), ([, word]) => word ?? "");

describe("PDF reader", () => {
  test(
    "reads a text page and a scan of it",
    async () => {
      const text = await read(textPage());
      expect(text).toMatchObject({ exitCode: 0, reason: "" });
      expect(wordsIn(text.report)).toEqual(MADE_UP_WORDS);
      const pixels = await readFile(text.output);
      expect(pixels.byteLength).toBe(SIZE.width * SIZE.height * 3);

      const scan = await read(scanPage({ ...SIZE, pixels }));
      expect(scan).toMatchObject({ exitCode: 0, reason: "" });
      expect(wordsIn(scan.report)).toEqual(MADE_UP_WORDS);
      expect((await readFile(scan.output)).byteLength).toBe(pixels.byteLength);
    },
    2 * TIME_LIMIT_MS,
  );

  test.each(Object.entries(hostilePdfs()))(
    "ends safely with %s",
    async (name, document) => {
      const result = await read(document);
      console.log(
        `${name}: ${result.signal ?? `exit code ${result.exitCode}`}, ${result.milliseconds} ms, ${result.megabytes} MiB, ${wordsIn(result.report).length} words, ${result.reason}`,
      );
      expect(result.megabytes).toBeLessThan(MEMORY_LIMIT_MIB);
      if (name === STARTED_PICTURE_PDF) {
        expect(result).toMatchObject({ exitCode: 0, reason: "" });
        expect(wordsIn(result.report)).toEqual([]);
        const drawn = await readFile(result.output);
        console.log(`${name}: ${sha256(drawn)}`);
        expect(showsStartedPicture(drawn, SIZE)).toBeTrue();
        return;
      }
      if (BLANK_PDFS.has(name) && result.exitCode === 0) {
        expect(result.reason).toBe("");
        expect(wordsIn(result.report)).toEqual([]);
        const isWhite = (await readFile(result.output)).every(
          (value) => value === 255,
        );
        expect(isWhite).toBeTrue();
        return;
      }
      expect(result.exitCode).not.toBe(0);
      expect(result.report).toBe("");
      expect(existsSync(result.output)).toBeFalse();
    },
    2 * TIME_LIMIT_MS,
  );

  test.each([
    ["a page that does not exist", ["--page=2"]],
    ["more pixels than the memory limit holds", ["--height=60000"]],
    ["missing models", ["--models=missing"]],
    ["a missing file", ["--source=missing.pdf"]],
  ])(
    "refuses %s",
    async (name, changes) => {
      const result = await read(textPage(), changes);
      console.log(
        `${name}: ${result.signal ?? `exit code ${result.exitCode}`}, ${result.milliseconds} ms, ${result.megabytes} MiB, ${result.reason}`,
      );
      expect(result.megabytes).toBeLessThan(MEMORY_LIMIT_MIB);
      expect(result.exitCode).not.toBe(0);
      expect(result.report).toBe("");
      expect(existsSync(result.output)).toBeFalse();
    },
    2 * TIME_LIMIT_MS,
  );
});
