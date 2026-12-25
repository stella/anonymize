import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";

import { decodeOpaquePng } from "../png-codec";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const WIDTH = 7;
const HEIGHT = 5;
const ROW_BYTES = WIDTH * 4;

const chunk = (type: string, data: Uint8Array): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.byteLength);
  return Buffer.concat([
    length,
    Buffer.from(type, "latin1"),
    data,
    Buffer.alloc(4),
  ]);
};

const header = (width = WIDTH, height = HEIGHT, colorType = 6): Buffer => {
  const bytes = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, colorType, 0, 0, 0]);
  bytes.writeUInt32BE(width, 0);
  bytes.writeUInt32BE(height, 4);
  return bytes;
};

const rgba = Buffer.alloc(ROW_BYTES * HEIGHT);
for (let index = 0; index < rgba.byteLength; index += 1) {
  rgba[index] = index % 4 === 3 ? 255 : (index * 73 + 41) % 256;
}
const rgb = Buffer.from(rgba.filter((_, index) => index % 4 !== 3));

const predictors: readonly ((
  left: number,
  up: number,
  upLeft: number,
) => number)[] = [
  () => 0,
  (left) => left,
  (_, up) => up,
  (left, up) => Math.floor((left + up) / 2),
  (left, up, upLeft) => {
    const estimate = left + up - upLeft;
    const candidates = [left, up, upLeft];
    const distances = candidates.map((value) => Math.abs(estimate - value));
    return candidates[distances.indexOf(Math.min(...distances))] ?? 0;
  },
];

const filtered = (pixels: Buffer, filterOf: (row: number) => number) => {
  const at = (row: number, column: number): number =>
    row < 0 || column < 0 ? 0 : (pixels[row * ROW_BYTES + column] ?? 0);
  const scanlines = Buffer.alloc((ROW_BYTES + 1) * HEIGHT);
  for (let row = 0; row < HEIGHT; row += 1) {
    const filter = filterOf(row);
    const offset = row * (ROW_BYTES + 1);
    scanlines[offset] = filter;
    for (let column = 0; column < ROW_BYTES; column += 1) {
      const predicted =
        predictors[filter]?.(
          at(row, column - 4),
          at(row - 1, column),
          at(row - 1, column - 4),
        ) ?? 0;
      scanlines[offset + 1 + column] = at(row, column) - predicted;
    }
  }
  return scanlines;
};

const png = (scanlines: Buffer, ihdr = header()): Buffer =>
  Buffer.concat([
    SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(scanlines)),
    chunk("IEND", Buffer.alloc(0)),
  ]);

const size = { width: WIDTH, height: HEIGHT };
const valid = png(filtered(rgba, () => 0));

describe("opaque PNG decoder", () => {
  test("restores the pixels of every filter type and of mixed rows", () => {
    for (const filterOf of [
      ...predictors.map((_, filter) => () => filter),
      (row: number) => row % predictors.length,
      (row: number) => (row + 3) % predictors.length,
    ]) {
      const decoded = decodeOpaquePng(png(filtered(rgba, filterOf)), size);
      expect(decoded).toMatchObject(size);
      expect(Buffer.from(decoded?.pixels ?? []).equals(rgb)).toBeTrue();
    }
  });

  test("joins split image data and skips optional chunks", () => {
    const data = deflateSync(filtered(rgba, () => 0));
    const split = Buffer.concat([
      SIGNATURE,
      chunk("IHDR", header()),
      chunk("pHYs", Buffer.alloc(9)),
      chunk("IDAT", data.subarray(0, 5)),
      chunk("IDAT", data.subarray(5)),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const decoded = decodeOpaquePng(split, size);
    expect(Buffer.from(decoded?.pixels ?? []).equals(rgb)).toBeTrue();
  });

  test("rejects every truncation of a valid page", () => {
    for (let length = 0; length < valid.byteLength; length += 1) {
      expect(decodeOpaquePng(valid.subarray(0, length), size)).toBeNull();
    }
  });

  test("rejects transparent, resized, trailing and unsupported pages", () => {
    const transparent = Buffer.from(rgba);
    transparent[ROW_BYTES * 2 + 3] = 254;
    const scanlines = filtered(rgba, () => 0);
    const unknownFilter = Buffer.from(scanlines);
    unknownFilter[0] = 5;
    const rejected = [
      png(filtered(transparent, () => 0)),
      Buffer.concat([valid, Buffer.from([0])]),
      png(scanlines, header(WIDTH, HEIGHT, 2)),
      png(scanlines.subarray(0, -1)),
      png(Buffer.concat([scanlines, Buffer.from([0])])),
      png(unknownFilter),
      Buffer.concat([
        SIGNATURE,
        chunk("IHDR", header()),
        chunk("PLTE", Buffer.alloc(3)),
        valid.subarray(SIGNATURE.byteLength + 25),
      ]),
    ];
    for (const candidate of rejected) {
      expect(decodeOpaquePng(candidate, size)).toBeNull();
    }
    expect(decodeOpaquePng(valid, { width: 7, height: 6 })).toBeNull();
  });
});
