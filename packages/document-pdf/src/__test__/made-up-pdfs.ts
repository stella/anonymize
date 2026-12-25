import { deflateSync } from "node:zlib";

const PAGE = { height: 792, width: 612 } as const;

type PdfObject = string | { dictionary: string; stream: Uint8Array };

type PdfFileOptions = {
  /** Added to the trailer dictionary. */
  trailer?: string;
  /** Written instead of the position of the cross-reference table. */
  startxref?: number;
};

/** A PDF file with these objects, numbered from 1. The first is the catalog. */
const pdfFile = (
  objects: readonly PdfObject[],
  { startxref, trailer = "" }: PdfFileOptions = {},
): Buffer => {
  const parts: Buffer[] = [];
  let length = 0;
  const add = (part: Uint8Array | string): void => {
    const bytes = Buffer.from(part);
    parts.push(bytes);
    length += bytes.byteLength;
  };
  add("%PDF-1.7\n");
  const offsets = objects.map((object, index) => {
    const offset = length;
    add(`${index + 1} 0 obj\n`);
    if (typeof object === "string") add(object);
    else {
      add(`<< ${object.dictionary} >>\nstream\n`);
      add(object.stream);
      add("\nendstream");
    }
    add("\nendobj\n");
    return offset;
  });
  const table = length;
  const rows = offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  add(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${startxref ?? table}\n%%EOF\n`,
  );
  return Buffer.concat(parts);
};

const stream = (content: Uint8Array | string, dictionary = ""): PdfObject => {
  const bytes = Buffer.from(content);
  return {
    dictionary: `${dictionary} /Length ${bytes.byteLength}`,
    stream: bytes,
  };
};

const compressed = (content: Uint8Array | string, dictionary = ""): PdfObject =>
  stream(deflateSync(content), `${dictionary} /Filter /FlateDecode`);

type OnePageOptions = {
  content: PdfObject;
  /** From object 5 on. */
  objects?: readonly PdfObject[];
  resources?: string;
  size?: { height: number; width: number };
};

const onePage = (
  { content, objects = [], resources = "", size = PAGE }: OnePageOptions,
  options?: PdfFileOptions,
): Buffer =>
  pdfFile(
    [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.width} ${size.height}] /Resources << ${resources} >> /Contents 4 0 R >>`,
      content,
      ...objects,
    ],
    options,
  );

const HELVETICA = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
const TEXT_LINES = [
  "Sample agreement",
  "Tenant: Alice Novak",
  "Rent: 1250 EUR per month",
];
export const MADE_UP_WORDS: readonly string[] = TEXT_LINES.flatMap((line) =>
  line.split(" "),
);
const TEXT = TEXT_LINES.map(
  (line, index) => `BT /F 18 Tf 72 ${680 - index * 40} Td (${line}) Tj ET`,
).join("\n");

export const textPage = (options?: PdfFileOptions): Buffer =>
  onePage(
    {
      content: stream(TEXT),
      objects: [HELVETICA],
      resources: "/Font << /F 5 0 R >>",
    },
    options,
  );

/** A page that is only a picture, as a scanner makes it. */
export const scanPage = (image: {
  height: number;
  pixels: Uint8Array;
  width: number;
}): Buffer =>
  onePage({
    content: stream(`q ${PAGE.width} 0 0 ${PAGE.height} 0 0 cm /I Do Q`),
    objects: [
      compressed(
        image.pixels,
        `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8`,
      ),
    ],
    resources: "/XObject << /I 5 0 R >>",
  });

const replaced = (from: string, to: string): Buffer => {
  const source = textPage().toString("latin1");
  if (!source.includes(from)) throw new Error(`the page has no ${from}`);
  return Buffer.from(source.replace(from, to), "latin1");
};

const form = (content: string, next: number): PdfObject =>
  stream(
    content,
    `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /XObject << /X ${next} 0 R >> >>`,
  );

const nestedForms = (count: number, content: string): Buffer =>
  onePage({
    content: stream("/X Do"),
    objects: Array.from({ length: count }, (_, index) =>
      form(content, index === count - 1 ? 5 : index + 6),
    ),
    resources: "/XObject << /X 5 0 R >>",
  });

/** The start of the first row of a picture that claims to be far larger. */
const STARTED_ROW = { color: [200, 100, 50], pixels: 2000 } as const;

const imagePage = (width: number, height: number): Buffer =>
  onePage({
    content: stream("q 612 0 0 792 0 0 cm /I Do Q"),
    objects: [
      compressed(
        Buffer.alloc(
          STARTED_ROW.pixels * STARTED_ROW.color.length,
          Uint8Array.from(STARTED_ROW.color),
        ),
        `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8`,
      ),
    ],
    resources: "/XObject << /I 5 0 R >>",
  });

/**
 * The hostile files that may give an empty page instead of a refusal. Their pages
 * show nothing, or only a picture that cannot be decoded.
 */
export const BLANK_PDFS: ReadonlySet<string> = new Set([
  "dictionaries nested 100000 deep in the page content",
  "saved states nested 1000000 deep",
  "forms nested 5000 deep",
  "a form that draws itself",
  "a page of 2000000000 points",
  "a page without a size",
  "a picture of 2147483647 by 2147483647 pixels",
  "a picture of -1 by -1 pixels",
  "a content stream of 1 GiB",
]);

/**
 * The hostile file whose picture is drawn as far as its data goes. The rest of a
 * row that was started is black, and rows without data leave the page white.
 */
export const STARTED_PICTURE_PDF = "a picture of 100000 by 100000 pixels";

/**
 * Whether a page in RGB shows STARTED_PICTURE_PDF. Smoothing mixes the two colors
 * in the two pixels where the data ends; all other pixels are exact.
 */
export const showsStartedPicture = (
  page: Buffer,
  { height, width }: { height: number; width: number },
): boolean => {
  const color = Buffer.from(STARTED_ROW.color);
  const end = Math.round((STARTED_ROW.pixels * width) / 100_000) * color.length;
  const expected = Buffer.alloc(height * width * color.length, 255);
  expected.fill(0, 0, width * color.length);
  expected.fill(color, 0, end);
  const isMixed = page
    .subarray(end - color.length, end + color.length)
    .every((value, index) => value <= (color[index % color.length] ?? 0));
  page.copy(
    expected,
    end - color.length,
    end - color.length,
    end + color.length,
  );
  return isMixed && page.equals(expected);
};

/** Damaged and hostile files. */
export const hostilePdfs = (): Readonly<Record<string, Buffer>> => {
  const page = textPage();
  const table = page.lastIndexOf("xref\n0 ");
  return {
    "an empty file": Buffer.alloc(0),
    "no PDF": Buffer.from("not a PDF"),
    "cut off in its first object": page.subarray(0, 30),
    "cut off in its text": page.subarray(0, page.indexOf("Tenant")),
    "a stream length beyond the file": replaced(
      `/Length ${TEXT.length}`,
      "/Length 99999999",
    ),
    "a stream length that is too short": replaced(
      `/Length ${TEXT.length}`,
      "/Length 10",
    ),
    "a negative stream length": replaced(
      `/Length ${TEXT.length}`,
      "/Length -1",
    ),
    "a cross-reference table that is elsewhere": textPage({ startxref: 12 }),
    "a cross-reference table beyond the file": textPage({
      startxref: 4_000_000_000,
    }),
    "a cross-reference table that follows itself": textPage({
      trailer: `/Prev ${table}`,
    }),
    "arrays nested 100000 deep": onePage({
      content: stream(TEXT),
      objects: ["[".repeat(100_000) + "]".repeat(100_000)],
      resources: "/Font 5 0 R",
    }),
    "dictionaries nested 100000 deep in the page content": onePage({
      content: compressed(`/A ${"<</A ".repeat(100_000)}`),
    }),
    "saved states nested 1000000 deep": onePage({
      content: compressed("q ".repeat(1_000_000)),
    }),
    "forms nested 5000 deep": nestedForms(5000, "/X Do"),
    "a form that draws itself": nestedForms(1, "/X Do"),
    "forms that draw each other 10 times each": nestedForms(
      40,
      "/X Do ".repeat(10),
    ),
    "a page tree that contains itself": pdfFile([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Parent 2 0 R /Kids [2 0 R] /Count 1 >>",
    ]),
    "an object that is only a reference to itself": pdfFile([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "2 0 R",
    ]),
    "no pages": pdfFile([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [] /Count 0 >>",
    ]),
    "a page of 2000000000 points": onePage({
      content: stream(""),
      size: { height: 2_000_000_000, width: 2_000_000_000 },
    }),
    "a page without a size": onePage({
      content: stream(""),
      size: { height: 0, width: 0 },
    }),
    [STARTED_PICTURE_PDF]: imagePage(100_000, 100_000),
    "a picture of 2147483647 by 2147483647 pixels": imagePage(
      2_147_483_647,
      2_147_483_647,
    ),
    "a picture of -1 by -1 pixels": imagePage(-1, -1),
    "a content stream of 1 GiB": onePage({
      content: compressed(Buffer.alloc(1024 * 1024 * 1024, " ")),
    }),
    "an encrypted file": textPage({
      trailer: `/ID [<${"00".repeat(16)}> <${"00".repeat(16)}>] /Encrypt << /Filter /Standard /V 2 /R 3 /Length 128 /P -4 /O <${"11".repeat(32)}> /U <${"22".repeat(32)}> >>`,
    }),
  };
};
