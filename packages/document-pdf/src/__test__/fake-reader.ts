import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { PDF_DARKLINE_VERSION } from "../index";

type FakeWord = {
  text: string;
  /** Position in drawn pixels, measured from the top left. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Default: 1. */
  confidence?: number;
};

export type FakeReaderBehavior = {
  delayMs?: number;
  pagePoints?: { width: number; height: number };
  pageBytesDropped?: number;
  lines?: readonly (readonly FakeWord[])[];
  /** Marks drawn on the page that the report says nothing about. */
  ink?: readonly Omit<FakeWord, "confidence" | "text">[];
  /** Draw every page in one color, and report no words. */
  isBlank?: boolean;
  /** Fields replaced in the report. */
  report?: Readonly<Record<string, unknown>>;
  /** Written instead of the report. */
  output?: string;
  /** End after writing complete output for this page. */
  ends?: { page: number; signal?: NodeJS.Signals; exitCode?: number };
  /** Fail when two readers hold this file at once. */
  exclusiveLockPath?: string;
};

export type FakeReader = {
  readerPath: string;
  ocrModelsDirectory: string;
  /** One JSON line per invocation. */
  callsPath: string;
};

const DEFAULT_LINES: readonly (readonly FakeWord[])[] = [
  [{ text: "Alice", left: 72, top: 80, width: 36, height: 12 }],
];

const SCRIPT = `
const { appendFileSync, closeSync, openSync, unlinkSync, writeFileSync, writeSync } = require("node:fs");
const { createHash } = require("node:crypto");
const args = process.argv.slice(2);
const option = (name) => args.find((value) => value.startsWith("--" + name + "="))?.slice(name.length + 3);
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const points = behavior.pagePoints;
const scale = option("width") ? Number(option("width")) / points.width : Number(option("height")) / points.height;
const width = Math.ceil(points.width * scale - 1e-6);
const height = Math.ceil(points.height * scale - 1e-6);
const page = Number(option("page"));
const pixels = Buffer.alloc(width * height * 3, 255);
if (!behavior.isBlank) for (let y = 0; y < height; y += 1) pixels[y * width * 3] = y % 251;
for (const mark of behavior.ink) {
  for (let y = mark.top; y < mark.top + mark.height; y += 1) {
    for (let x = mark.left + (y % 2); x < mark.left + mark.width; x += 2) {
      pixels.fill(0, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
}
const pixelSha256 = createHash("sha256").update(pixels).digest("hex");
appendFileSync(callsPath, JSON.stringify({ args, environment: process.env, pixelSha256 }) + "\\n");
let lock;
if (behavior.exclusiveLockPath) {
  try {
    lock = openSync(behavior.exclusiveLockPath, "wx");
  } catch {
    process.exit(9);
  }
  wait(100);
}
if (behavior.delayMs) wait(behavior.delayMs);
writeFileSync(option("output"), pixels.subarray(0, pixels.length - behavior.pageBytesDropped), { flag: "wx" });
const inPoints = 72 / Number(option("dpi"));
const lines = behavior.lines.map((words) => words.map(({ text, left, top, width, height, confidence = 1 }) => ({
  text,
  quad: [[left, top], [left + width, top], [left + width, top + height], [left, top + height]].map(([x, y]) => [x * inPoints, y * inPoints]),
  confidence,
})));
const report = {
  schema: "stella.pdf-reader/1",
  darkline: version,
  engine: "paddle:PP-OCRv6_small_det+PP-OCRv6_small_rec",
  page,
  width,
  height,
  wordCount: lines.flat().length,
  lines,
  ...behavior.report,
};
if (lock !== undefined) {
  closeSync(lock);
  unlinkSync(behavior.exclusiveLockPath);
}
writeSync(1, behavior.output ?? JSON.stringify(report) + "\\n");
if (behavior.ends?.page === page) {
  if (behavior.ends.signal === undefined) process.exit(behavior.ends.exitCode);
  process.kill(process.pid, behavior.ends.signal);
  wait(10_000);
}
`;

/** Install a stand-in PDF reader and its OCR model files below `parent`. */
export const installFakeReader = async (
  parent: string,
  name: string,
  behavior: FakeReaderBehavior = {},
): Promise<FakeReader> => {
  const directory = join(parent, name);
  const ocrModelsDirectory = join(directory, "ocr models");
  for (const model of [
    "PP-OCRv6_small_det",
    "PP-OCRv6_small_rec",
    "PP-LCNet_x1_0_doc_ori",
  ]) {
    await mkdir(join(ocrModelsDirectory, model), { recursive: true });
    for (const file of ["inference.onnx", "inference.yml"]) {
      await writeFile(join(ocrModelsDirectory, model, file), "synthetic");
    }
  }
  const readerPath = join(directory, "fake reader");
  const callsPath = join(directory, "calls.jsonl");
  const resolved = {
    pagePoints: { width: 612, height: 792 },
    pageBytesDropped: 0,
    lines: behavior.isBlank === true ? [] : DEFAULT_LINES,
    ink: [],
    ...behavior,
  };
  // The reader gets no PATH, so this script names its interpreter in full.
  await writeFile(
    readerPath,
    `#!${Bun.which("node") ?? process.execPath}\nconst version = ${JSON.stringify(PDF_DARKLINE_VERSION)};\nconst behavior = ${JSON.stringify(resolved)};\nconst callsPath = ${JSON.stringify(callsPath)};\n${SCRIPT}`,
    { flag: "wx", mode: 0o700 },
  );
  return { callsPath, readerPath, ocrModelsDirectory };
};
