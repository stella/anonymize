import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The systems this package contains a PDF reader for. */
export const PDF_READER_SYSTEMS = {
  "darwin-arm64": "macOS on Apple silicon",
  "darwin-x64": "macOS on Intel",
  "linux-arm64": "Linux on ARM64 with glibc",
  "linux-x64": "Linux on x64 with glibc",
  "win32-x64": "Windows on x64",
} as const;

const READER_NAME = "stella-anonymize-pdf-reader";
/** One level above both `src` and `dist`. */
const READER_DIRECTORY = fileURLToPath(new URL("../reader/", import.meta.url));

export type PdfReaderFiles = {
  /** `null` on a system without a reader. */
  readerPath: string | null;
  ocrModelsDirectory: string;
};

/** The one place that knows where the reader and its models are installed. */
export const installedReaderFiles = (
  platform: string = process.platform,
  architecture: string = process.arch,
): PdfReaderFiles => {
  const system = `${platform}-${architecture}`;
  const program = platform === "win32" ? `${READER_NAME}.exe` : READER_NAME;
  return {
    readerPath: Object.hasOwn(PDF_READER_SYSTEMS, system)
      ? join(READER_DIRECTORY, system, program)
      : null,
    ocrModelsDirectory: join(READER_DIRECTORY, "models"),
  };
};
