import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { PDF_DARKLINE_VERSION } from "../index";

type FakeWord = {
  text: string;
  /** Position in rendered pixels, measured from the top left. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Default: 1. */
  confidence?: number;
};

export type FakeDarklineBehavior = {
  versionOutput?: string;
  versionDelayMs?: number;
  pagePoints?: { width: number; height: number };
  pageAlpha?: number;
  pageBytesDropped?: number;
  lines?: readonly (readonly FakeWord[])[];
  /** Marks drawn on the page that the OCR report says nothing about. */
  ink?: readonly Omit<FakeWord, "confidence" | "text">[];
  /** Fields replaced in the one entry of the render report. */
  renderPage?: Readonly<Record<string, unknown>>;
  /** Fields replaced in the OCR report. */
  ocrReport?: Readonly<Record<string, unknown>>;
  /** End after writing complete output for this step of this page. */
  ends?: {
    step: "ocr" | "render";
    page: number;
    signal?: NodeJS.Signals;
    exitCode?: number;
  };
  /** Fail when two OCR processes hold this file at once. */
  exclusiveLockPath?: string;
};

export type FakeDarkline = {
  darklinePath: string;
  ocrModelsDirectory: string;
  /** One JSON line per invocation. */
  callsPath: string;
};

const DEFAULT_LINES: readonly (readonly FakeWord[])[] = [
  [{ text: "Alice", left: 72, top: 80, width: 36, height: 12 }],
];

const SCRIPT = `
const { appendFileSync, closeSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { deflateSync } = require("node:zlib");
const args = process.argv.slice(2);
const option = (name) => args.find((value) => value.startsWith("--" + name + "="))?.slice(name.length + 3);
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const record = (extra) => appendFileSync(callsPath, JSON.stringify({ args, environment: process.env, ...extra }) + "\\n");
const print = (report) => writeSync(1, JSON.stringify(report) + "\\n");
const endIfAsked = (step, page) => {
  if (behavior.ends?.step !== step || behavior.ends.page !== page) return;
  if (behavior.ends.signal === undefined) process.exit(behavior.ends.exitCode);
  process.kill(process.pid, behavior.ends.signal);
  wait(10_000);
};
const chunk = (type, data) => {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(type, 4, "latin1");
  data.copy(bytes, 8);
  return bytes;
};
if (args.includes("--version")) {
  record({});
  if (behavior.versionDelayMs) wait(behavior.versionDelayMs);
  process.stdout.write(behavior.versionOutput + "\\n");
  process.exit(0);
}
if (args[0] !== "--json") process.exit(2);
if (args[1] === "render") {
  const points = behavior.pagePoints;
  const scale = option("width") ? Number(option("width")) / points.width : Number(option("height")) / points.height;
  const width = Math.ceil(points.width * scale - 1e-6);
  const height = Math.ceil(points.height * scale - 1e-6);
  const rows = Buffer.alloc((width * 4 + 1) * height, 255);
  const pixels = Buffer.alloc(width * height * 3, 255);
  for (let y = 0; y < height; y += 1) {
    rows[y * (width * 4 + 1)] = 0;
    rows[y * (width * 4 + 1) + 1] = y % 251;
    pixels[y * width * 3] = y % 251;
  }
  for (const mark of behavior.ink) {
    for (let y = mark.top; y < mark.top + mark.height; y += 1) {
      for (let x = mark.left + (y % 2); x < mark.left + mark.width; x += 2) {
        rows.fill(0, y * (width * 4 + 1) + 1 + x * 4, y * (width * 4 + 1) + 4 + x * 4);
        pixels.fill(0, (y * width + x) * 3, (y * width + x) * 3 + 3);
      }
    }
  }
  rows[4] = behavior.pageAlpha;
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  writeFileSync(option("output"), png.subarray(0, png.length - behavior.pageBytesDropped));
  record({ pixelSha256: sha256(pixels) });
  const page = { file: args[2], page: Number(option("pages")), path: option("output"), width, height, scale, ms: 1, truncated: false, ...behavior.renderPage };
  print({ schema: "reader.render/1", outputs: [page] });
  endIfAsked("render", page.page);
  process.exit(0);
}
if (args[1] !== "ocr" || !args.includes("--force") || !args.includes("--no-cache")) process.exit(2);
let lock;
if (behavior.exclusiveLockPath) {
  try {
    lock = openSync(behavior.exclusiveLockPath, "wx");
  } catch {
    process.stderr.write("concurrent OCR process");
    process.exit(9);
  }
  wait(100);
}
const document = readFileSync(args[2]);
const [, width, height] = /MediaBox \\[0 0 ([0-9.]+) ([0-9.]+)\\]/.exec(document.toString("latin1")).map(Number);
const image = document.indexOf("/Subtype /Image");
const length = Number(/\\/Length ([0-9]+)/.exec(document.toString("latin1", image, image + 200))[1]);
const start = document.indexOf("stream\\n", image) + 7;
record({ pixelSha256: sha256(document.subarray(start, start + length)) });
const points = 72 / Number(option("dpi"));
const lines = behavior.lines.map((words, block) => ({
  text: words.map(({ text }) => text).join(" "),
  bbox: [0, 0, 1, 1],
  block,
  words: words.map(({ text, left, top, width, height, confidence = 1 }) => ({
    text,
    quad: [[left, top], [left + width, top], [left + width, top + height], [left, top + height]].map(([x, y]) => [x * points, y * points]),
    confidence,
  })),
}));
print({
  schema: "reader.ocr/1",
  file: args[2],
  page: 1,
  width,
  height,
  engine: "paddle:PP-OCRv6_small_det+PP-OCRv6_small_rec",
  ms: 1,
  regions: [{ rect: [0, 0, width, height], whole_page: true }],
  word_count: lines.reduce((count, { words }) => count + words.length, 0),
  text: lines.map(({ text }) => text).join("\\n"),
  lines,
  ...behavior.ocrReport,
});
endIfAsked("ocr", Number(/page-([0-9]+)[.]pdf$/.exec(args[2])[1]));
if (lock !== undefined) {
  closeSync(lock);
  unlinkSync(behavior.exclusiveLockPath);
}
`;

/** Install a stand-in darkline and its OCR model files below `parent`. */
export const installFakeDarkline = async (
  parent: string,
  name: string,
  behavior: FakeDarklineBehavior = {},
): Promise<FakeDarkline> => {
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
  const darklinePath = join(directory, "fake darkline");
  const callsPath = join(directory, "calls.jsonl");
  const resolved = {
    versionOutput: `darkline ${PDF_DARKLINE_VERSION}`,
    pagePoints: { width: 612, height: 792 },
    pageAlpha: 255,
    pageBytesDropped: 0,
    lines: DEFAULT_LINES,
    ink: [],
    ...behavior,
  };
  await writeFile(
    darklinePath,
    `#!/usr/bin/env node\nconst behavior = ${JSON.stringify(resolved)};\nconst callsPath = ${JSON.stringify(callsPath)};\n${SCRIPT}`,
    { flag: "wx", mode: 0o700 },
  );
  return { callsPath, darklinePath, ocrModelsDirectory };
};
