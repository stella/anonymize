import { inflateSync } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const HEADER_BYTES = 13;
const CHUNK_OVERHEAD_BYTES = 12;
const RGBA_CHANNELS = 4;
const RGB_CHANNELS = 3;
const OPAQUE_ALPHA = 255;

const FILTER_TYPES = {
  none: 0,
  sub: 1,
  up: 2,
  average: 3,
  paeth: 4,
} as const;

export type OpaqueRgbImage = {
  width: number;
  height: number;
  /** Opaque, row-packed RGB8 bytes. */
  pixels: Uint8Array;
};

type PngHeader = { width: number; height: number };

const readHeader = (data: Buffer): PngHeader | null => {
  if (data.byteLength !== HEADER_BYTES) return null;
  const isRgba8NonInterlaced =
    data[8] === 8 &&
    data[9] === 6 &&
    data[10] === 0 &&
    data[11] === 0 &&
    data[12] === 0;
  if (!isRgba8NonInterlaced) return null;
  return { width: data.readUInt32BE(0), height: data.readUInt32BE(4) };
};

type PngParts = { header: PngHeader; compressed: Buffer };

const readParts = (png: Buffer): PngParts | null => {
  if (!png.subarray(0, PNG_SIGNATURE.byteLength).equals(PNG_SIGNATURE)) {
    return null;
  }
  let offset = PNG_SIGNATURE.byteLength;
  let header: PngHeader | null = null;
  const compressed: Buffer[] = [];
  while (offset + CHUNK_OVERHEAD_BYTES <= png.byteLength) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const end = offset + CHUNK_OVERHEAD_BYTES + length;
    if (end > png.byteLength) return null;
    const data = png.subarray(offset + 8, offset + 8 + length);
    offset = end;
    if (header === null) {
      if (type !== "IHDR") return null;
      header = readHeader(data);
      if (header === null) return null;
      continue;
    }
    if (type === "IDAT") {
      compressed.push(data);
      continue;
    }
    if (type === "IEND") {
      if (length !== 0 || offset !== png.byteLength) return null;
      return { header, compressed: Buffer.concat(compressed) };
    }
    // An uppercase first letter marks a chunk that changes how pixels decode.
    if (!/^[a-z]/u.test(type)) return null;
  }
  return null;
};

const paeth = (left: number, up: number, upLeft: number): number => {
  const estimate = left + up - upLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const upLeftDistance = Math.abs(estimate - upLeft);
  if (leftDistance <= upDistance && leftDistance <= upLeftDistance) return left;
  return upDistance <= upLeftDistance ? up : upLeft;
};

const unfilter = (
  scanlines: Buffer,
  rowBytes: number,
  height: number,
): Buffer | null => {
  const rows = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const filter = scanlines[y * (rowBytes + 1)];
    if (filter === undefined || filter > FILTER_TYPES.paeth) return null;
    const source = y * (rowBytes + 1) + 1;
    const target = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const value = scanlines[source + x] ?? 0;
      const left =
        x < RGBA_CHANNELS ? 0 : (rows[target + x - RGBA_CHANNELS] ?? 0);
      const up = y === 0 ? 0 : (rows[target + x - rowBytes] ?? 0);
      let predicted = 0;
      if (filter === FILTER_TYPES.sub) predicted = left;
      else if (filter === FILTER_TYPES.up) predicted = up;
      else if (filter === FILTER_TYPES.average) predicted = (left + up) >> 1;
      else if (filter === FILTER_TYPES.paeth) {
        const upLeft =
          x < RGBA_CHANNELS || y === 0
            ? 0
            : (rows[target + x - rowBytes - RGBA_CHANNELS] ?? 0);
        predicted = paeth(left, up, upLeft);
      }
      rows[target + x] = value + predicted;
    }
  }
  return rows;
};

/**
 * Decode one opaque RGBA8 page of exactly `expected` dimensions into RGB8.
 * Returns null for anything else, so a partial or transparent render is never
 * mistaken for a complete page.
 */
export const decodeOpaquePng = (
  png: Buffer,
  expected: PngHeader,
): OpaqueRgbImage | null => {
  const parts = readParts(png);
  if (
    parts === null ||
    parts.header.width !== expected.width ||
    parts.header.height !== expected.height
  ) {
    return null;
  }
  const { width, height } = expected;
  const rowBytes = width * RGBA_CHANNELS;
  const scanlineBytes = (rowBytes + 1) * height;
  let scanlines: Buffer;
  try {
    scanlines = inflateSync(parts.compressed, {
      maxOutputLength: scanlineBytes,
    });
  } catch {
    return null;
  }
  if (scanlines.byteLength !== scanlineBytes) return null;
  const rows = unfilter(scanlines, rowBytes, height);
  if (rows === null) return null;
  const pixels = Buffer.alloc(width * height * RGB_CHANNELS);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const source = pixel * RGBA_CHANNELS;
    if (rows[source + 3] !== OPAQUE_ALPHA) return null;
    rows.copy(pixels, pixel * RGB_CHANNELS, source, source + RGB_CHANNELS);
  }
  return { width, height, pixels };
};
