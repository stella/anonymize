import { describe, expect, test } from "bun:test";

import type { OpaqueRgbImage } from "../png-codec";
import { findUnreadAreas, type WordOutline } from "../unread-areas";

const PAGE_POINTS = { height: 200, width: 300 };

type Ink = { angle?: number; dpi: number; paper?: number; value: number };

/** A point `along` and `down` a line that starts at `origin`, in points. */
type Place = (along: number, down: number) => { x: number; y: number };

const placeAt =
  (origin: { x: number; y: number }, angle: number): Place =>
  (along, down) => ({
    x: origin.x + along * Math.cos(angle) - down * Math.sin(angle),
    y: origin.y + along * Math.sin(angle) + down * Math.cos(angle),
  });

const blankPage = ({ dpi, paper = 255 }: Ink): OpaqueRgbImage => {
  const width = Math.round((PAGE_POINTS.width * dpi) / 72);
  const height = Math.round((PAGE_POINTS.height * dpi) / 72);
  return {
    height,
    pixels: new Uint8Array(width * height * 3).fill(paper),
    width,
  };
};

type Bar = { down: number; from: number; thick: number; to: number };

/** Paint a bar along the line, or across it when it is taller than long. */
const paint = (
  image: OpaqueRgbImage,
  place: Place,
  { down, from, thick, to }: Bar,
  { dpi, value }: Ink,
): void => {
  const step = 36 / dpi;
  for (let y = down; y < down + thick; y += step) {
    for (let x = from; x < to; x += step) {
      const point = place(x, y);
      const column = Math.floor((point.x * dpi) / 72);
      const row = Math.floor((point.y * dpi) / 72);
      const start = (row * image.width + column) * 3;
      image.pixels.fill(value, start, start + 3);
    }
  }
};

type Word = { letters: number; outline: WordOutline; size: number };

/** Letters shaped like an 8 in the proportions of printed text. */
const writeWord = (
  image: OpaqueRgbImage,
  place: Place,
  { letters, size }: Omit<Word, "outline">,
  ink: Ink,
): Word => {
  const tall = size * 0.7;
  const wide = size * 0.45;
  const stroke = size * 0.09;
  for (let letter = 0; letter < letters; letter += 1) {
    const from = letter * size * 0.58;
    for (const down of [0, (tall - stroke) / 2, tall - stroke]) {
      paint(image, place, { down, from, thick: stroke, to: from + wide }, ink);
    }
    for (const left of [from, from + wide - stroke]) {
      paint(
        image,
        place,
        { down: 0, from: left, thick: tall, to: left + stroke },
        ink,
      );
    }
  }
  const right = (letters - 1) * size * 0.58 + wide;
  const toPixels = ({ x, y }: { x: number; y: number }) => ({
    x: (x * ink.dpi) / 72,
    y: (y * ink.dpi) / 72,
  });
  return {
    letters,
    outline: [
      toPixels(place(0, 0)),
      toPixels(place(right, 0)),
      toPixels(place(right, tall)),
      toPixels(place(0, tall)),
    ],
    size,
  };
};

/** Average every pixel with its neighbors up to `reach` pixels away. */
const blurred = (image: OpaqueRgbImage, reach: number): OpaqueRgbImage => {
  const smooth = (pixels: Uint8Array, step: number): Uint8Array =>
    pixels.map((_, index) => {
      let [sum, count] = [0, 0];
      for (let distance = -reach; distance <= reach; distance += 1) {
        const value = pixels[index + distance * step];
        if (value === undefined) continue;
        sum += value;
        count += 1;
      }
      return sum / count;
    });
  const pixels = smooth(smooth(image.pixels, 3), image.width * 3);
  return { ...image, pixels };
};

type Color = readonly [red: number, green: number, blue: number];

/** Print the ink of a page in one color and its white paper in another. */
const colored = (
  image: OpaqueRgbImage,
  { ink, paper }: { ink: Color; paper: Color },
): OpaqueRgbImage => ({
  ...image,
  pixels: image.pixels.map(
    (value, index) => (value === 255 ? paper : ink)[index % 3] ?? 0,
  ),
});

/** A thin line through points that bend, as a pen draws them. */
const drawStroke = (
  image: OpaqueRgbImage,
  points: readonly { x: number; y: number }[],
  ink: Ink,
): void => {
  for (const [index, from] of points.entries()) {
    const to = points[index + 1];
    if (to === undefined) return;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    paint(
      image,
      placeAt(from, Math.atan2(to.y - from.y, to.x - from.x)),
      { down: -0.4, from: 0, thick: 0.8, to: length },
      ink,
    );
  }
};

/** Loops and waves of wide handwriting without any dense place. */
const handwritten = (
  start: { x: number; y: number },
  length: number,
): { x: number; y: number }[] =>
  Array.from({ length }, (_, index) => ({
    x: start.x + index * 1.5 + 2 * Math.cos(index * 0.9),
    y: start.y + 6 * Math.sin(index * 0.9) * (index % 11 < 4 ? 1.5 : 0.8),
  }));

type Shade = (across: number, down: number) => number;

/** Fill a rectangle, in points, with a shade for each place in it. */
const shadeArea = (
  image: OpaqueRgbImage,
  dpi: number,
  area: { height: number; left: number; top: number; width: number },
  shade: Shade,
): void => {
  const toPixel = (points: number) => Math.round((points * dpi) / 72);
  const [left, top] = [toPixel(area.left), toPixel(area.top)];
  const [width, height] = [toPixel(area.width), toPixel(area.height)];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const start = ((top + y) * image.width + left + x) * 3;
      image.pixels.fill(shade(x / width, y / height), start, start + 3);
    }
  }
};

/** A smooth picture: a dark head and shoulders on a gray background. */
const portrait: Shade = (across, down) => {
  const isFace = ((across - 0.5) / 0.22) ** 2 + ((down - 0.42) / 0.26) ** 2 < 1;
  if (isFace) return 200 - 40 * across;
  const isHair = ((across - 0.5) / 0.3) ** 2 + ((down - 0.36) / 0.3) ** 2 < 1;
  if (isHair) return 50 + 20 * across;
  const isBody = down > 0.75 && Math.abs(across - 0.5) < down - 0.5;
  return isBody ? 80 : 190 - 50 * down;
};

const inkOutside = (
  { height, pixels, width }: OpaqueRgbImage,
  areas: ReturnType<typeof findUnreadAreas>,
  paper: number,
): number => {
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 3] === paper) continue;
      const isInside = areas.some(
        ({ bottom, left, right, top }) =>
          x >= left && x < right && y >= top && y < bottom,
      );
      if (!isInside) count += 1;
    }
  }
  return count;
};

const DEGREE = Math.PI / 180;
const marks = [150, 300].flatMap((dpi) =>
  [7, 11, 24, 32, 40, 60, 90].flatMap((size) =>
    [0, 2 * DEGREE, 0.5 * Math.PI].flatMap((angle) => [
      { angle, dpi, paper: 255, size, value: 0 },
      { angle, dpi, paper: 215, size, value: 190 },
      { angle, dpi, paper: 40, size, value: 250 },
    ]),
  ),
);

describe("writing that no recognized word covers", () => {
  test.each(marks)(
    "is found unless the word was read: %j",
    ({ angle, dpi, paper, size, value }) => {
      const ink = { angle, dpi, paper, value };
      const start = angle > 1 ? { x: 150, y: 10 } : { x: 60, y: 70 };
      // The check divides the page into cells: letters may start anywhere.
      for (const shift of [0, 0.31, 0.62, 0.93, 1.24]) {
        const image = blankPage(ink);
        const { outline } = writeWord(
          image,
          placeAt({ x: start.x + shift, y: start.y + shift }, angle),
          { letters: size > 60 ? 3 : 4, size },
          ink,
        );
        expect(findUnreadAreas({ dpi, image, words: [outline] })).toEqual([]);

        const areas = findUnreadAreas({ dpi, image, words: [] });
        expect(areas.length).toBeGreaterThan(0);
        expect({ outside: inkOutside(image, areas, paper), shift }).toEqual({
          outside: 0,
          shift,
        });
      }
    },
  );

  test.each([1, 2, 3])("is found when it is blurred by %d points", (blur) => {
    const ink = { dpi: 300, value: 0 };
    const image = blankPage(ink);
    writeWord(
      image,
      placeAt({ x: 100, y: 90 }, 0),
      { letters: 5, size: 8 },
      ink,
    );
    const areas = findUnreadAreas({
      dpi: 300,
      image: blurred(image, Math.round((blur * 300) / 72)),
      words: [],
    });
    expect(areas).toHaveLength(1);
    expect(areas[0]?.left).toBeLessThan((100 * 300) / 72);
    expect(areas[0]?.right).toBeGreaterThan((122 * 300) / 72);
  });

  test("is found when it is blurred in dense print that was read", () => {
    const ink = { dpi: 300, value: 0 };
    const blurredLine = blankPage(ink);
    writeWord(
      blurredLine,
      placeAt({ x: 100, y: 90 }, 0),
      { letters: 5, size: 8 },
      ink,
    );
    const image = blurred(blurredLine, 9);
    const words = [60, 70, 80, 100, 110, 120].map(
      (y) =>
        writeWord(
          image,
          placeAt({ x: 40, y }, 0),
          { letters: 40, size: 8 },
          ink,
        ).outline,
    );
    const areas = findUnreadAreas({ dpi: 300, image, words });
    expect(areas).toHaveLength(1);
    expect(areas[0]?.left).toBeWithin((95 * 300) / 72, (100 * 300) / 72);
    expect(areas[0]?.right).toBeWithin((122 * 300) / 72, (128 * 300) / 72);
  });

  test("is found between words that were read", () => {
    const ink = { dpi: 300, value: 0 };
    const image = blankPage(ink);
    const words = [40, 80, 120].map(
      (x) =>
        writeWord(
          image,
          placeAt({ x, y: 90 }, 0),
          { letters: 5, size: 11 },
          ink,
        ).outline,
    );
    const read = words.filter((_, index) => index !== 1);
    const areas = findUnreadAreas({ dpi: 300, image, words: read });
    expect(areas).toHaveLength(1);
    const [left, right] = [(80 * 300) / 72, ((80 + 30.5) * 300) / 72];
    expect(areas[0]?.left).toBeWithin(left - 15, left + 1);
    expect(areas[0]?.right).toBeWithin(right - 1, right + 15);
  });

  test.each([
    { ink: [200, 60, 61], paper: [50, 135, 136] },
    { ink: [0, 160, 80], paper: [80, 80, 80] },
    { ink: [235, 150, 155], paper: [180, 180, 180] },
    { ink: [70, 90, 200], paper: [120, 160, 80] },
  ] as const)("is found in a color as bright as its paper: %j", (colors) => {
    for (const dpi of [150, 300]) {
      const ink = { dpi, value: 0 };
      const image = blankPage(ink);
      const { outline } = writeWord(
        image,
        placeAt({ x: 60, y: 70 }, 0),
        { letters: 5, size: 11 },
        ink,
      );
      drawStroke(image, handwritten({ x: 160, y: 80 }, 40), ink);
      const page = colored(image, colors);
      const [readLeft, , readRight] = outline;
      const read = {
        left: Math.floor(readLeft.x),
        top: Math.floor(readLeft.y),
        right: Math.ceil(readRight.x) + 1,
        bottom: Math.ceil(readRight.y) + 1,
      };
      const none = findUnreadAreas({ dpi, image: page, words: [] });
      expect(inkOutside(page, none, colors.paper[0])).toBe(0);
      const areas = findUnreadAreas({ dpi, image: page, words: [outline] });
      expect(inkOutside(page, [...areas, read], colors.paper[0])).toBe(0);
      expect(areas.every(({ left }) => left > (120 * dpi) / 72)).toBeTrue();
    }
  });

  test.each([7, 11, 24])("is found right beside a read word: %d", (size) => {
    const ink = { dpi: 300, value: 0 };
    const advance = size * 0.58;
    // Tightly set print, or a word box that ends in the middle of a word.
    const space = size * 0.1;
    // The check divides the page into cells: letters may start anywhere.
    for (const shift of [0, 0.31, 0.62, 0.93, 1.24]) {
      const image = blankPage(ink);
      const write = (x: number, letters: number) =>
        writeWord(
          image,
          placeAt({ x: x + shift, y: 70 }, 0),
          { letters, size },
          ink,
        ).outline;
      const before = 40;
      const word = before + 2 * advance - size * 0.13 + space;
      const after = word + 4 * advance - size * 0.13 + space;
      write(before, 2);
      const read = write(word, 4);
      write(after, 2);
      const areas = findUnreadAreas({ dpi: 300, image, words: [read] });
      const [topLeft, , bottomRight] = read;
      const readArea = {
        left: Math.floor(topLeft.x),
        top: Math.floor(topLeft.y),
        right: Math.ceil(bottomRight.x) + 1,
        bottom: Math.ceil(bottomRight.y) + 1,
      };
      expect({
        outside: inkOutside(image, [...areas, readArea], 255),
        shift,
      }).toEqual({ outside: 0, shift });
    }
  });

  test.each([150, 300])(
    "includes every thin stroke of a handwritten page at %d dpi",
    (dpi) => {
      const ink = { dpi, value: 60 };
      const image = blankPage(ink);
      const { outline } = writeWord(
        image,
        placeAt({ x: 20, y: 10 }, 0),
        { letters: 40, size: 10 },
        ink,
      );
      const lines = [50, 80, 110, 140, 170].flatMap((y) =>
        [20, 95, 170].map((x) => ({ x, y })),
      );
      for (const start of lines) drawStroke(image, handwritten(start, 40), ink);
      const areas = findUnreadAreas({ dpi, image, words: [outline] });
      const readPart = {
        left: 0,
        top: 0,
        right: image.width,
        bottom: Math.round((30 * dpi) / 72),
      };
      expect(inkOutside(image, [...areas, readPart], 255)).toBe(0);
      expect(areas.every(({ top }) => top > readPart.bottom)).toBeTrue();
    },
  );

  test("includes a signature on a ruled line, but not the whole line", () => {
    const ink = { dpi: 300, value: 60 };
    const image = blankPage(ink);
    const rule = { down: 0, from: 0, thick: 0.8, to: 240 };
    paint(image, placeAt({ x: 30, y: 100 }, 0), rule, ink);
    drawStroke(image, handwritten({ x: 100, y: 96 }, 50), ink);
    const areas = findUnreadAreas({ dpi: 300, image, words: [] });
    expect(areas).toHaveLength(1);
    expect(areas[0]?.left).toBeWithin((80 * 300) / 72, (98 * 300) / 72);
    expect(areas[0]?.right).toBeWithin((174 * 300) / 72, (190 * 300) / 72);
  });

  test.each([0, 1.2 * DEGREE, -1.5 * DEGREE, 3 * DEGREE])(
    "does not follow the lines of a table from an unread word, turned by %d",
    (angle) => {
      const ink = { dpi: 300, value: 60 };
      const image = blankPage(ink);
      const place = placeAt({ x: 30, y: 40 }, angle);
      for (const down of [0, 14, 28]) {
        paint(image, place, { down, from: 0, thick: 0.8, to: 240 }, ink);
      }
      const words = [10, 100, 190].map(
        (along) =>
          writeWord(
            image,
            placeAt(place(along, 19.2), angle),
            { letters: 6, size: 11 },
            ink,
          ).outline,
      );
      const [before, unread, after] = words;
      if (before === undefined || unread === undefined || after === undefined) {
        throw new Error("expected three words");
      }
      const areas = findUnreadAreas({
        dpi: 300,
        image,
        words: [before, after],
      });
      expect(areas).toHaveLength(1);
      const horizontal = unread.map(({ x }) => x);
      // The largest cells reach up to 15 points along a line they touch.
      const margin = (16 * 300) / 72;
      const [first, last] = [Math.min(...horizontal), Math.max(...horizontal)];
      expect(areas[0]?.left).toBeWithin(first - margin, first + 1);
      expect(areas[0]?.right).toBeWithin(last - 1, last + margin);
    },
  );

  test("includes all of a photograph and nothing around it", () => {
    const image = blankPage({ dpi: 300, value: 0 });
    const place = { height: 110, left: 40.3, top: 50.7, width: 85 };
    shadeArea(image, 300, place, portrait);
    const { outline } = writeWord(
      image,
      placeAt({ x: 150, y: 90 }, 0),
      { letters: 12, size: 11 },
      { dpi: 300, value: 0 },
    );
    const areas = findUnreadAreas({ dpi: 300, image, words: [outline] });
    expect(areas).toHaveLength(1);
    const { bottom = 0, left = 0, right = 0, top = 0 } = areas[0] ?? {};
    const inPoints = [left, top, right, bottom].map((at) => (at * 72) / 300);
    const [photoRight, photoBottom] = [40.3 + 85, 50.7 + 110];
    expect(inPoints[0]).toBeWithin(36, 40.3);
    expect(inPoints[1]).toBeWithin(46, 50.7);
    expect(inPoints[2]).toBeWithin(photoRight, photoRight + 5);
    expect(inPoints[3]).toBeWithin(photoBottom, photoBottom + 5);
  });

  test("is the whole page when the page is a photograph", () => {
    const image = blankPage({ dpi: 300, value: 0 });
    shadeArea(image, 300, { ...PAGE_POINTS, left: 0, top: 0 }, portrait);
    expect(findUnreadAreas({ dpi: 300, image, words: [] })).toEqual([
      { left: 0, top: 0, right: image.width, bottom: image.height },
    ]);
  });

  test("includes each of very many marks on one page", () => {
    const ink = { dpi: 300, value: 0 };
    const image = blankPage(ink);
    const words: WordOutline[] = [];
    let unreadCount = 0;
    for (let y = 8; y < 190; y += 13) {
      for (let x = 8; x < 285; x += 20) {
        const place = placeAt({ x, y }, 0);
        const word = writeWord(image, place, { letters: 3, size: 7 }, ink);
        if (words.length * 4 <= unreadCount) words.push(word.outline);
        else unreadCount += 1;
      }
    }
    const areas = findUnreadAreas({ dpi: 300, image, words });
    expect(areas.length).toBeGreaterThan(50);
    const read = words.map(([topLeft, , bottomRight]) => ({
      left: Math.floor(topLeft.x),
      top: Math.floor(topLeft.y),
      right: Math.ceil(bottomRight.x) + 1,
      bottom: Math.ceil(bottomRight.y) + 1,
    }));
    expect(unreadCount).toBeGreaterThan(150);
    expect(inkOutside(image, [...areas, ...read], 255)).toBe(0);
  });

  test("does not include uneven light, also behind words", () => {
    const image = blankPage({ dpi: 300, value: 0 });
    shadeArea(
      image,
      300,
      { ...PAGE_POINTS, left: 0, top: 0 },
      (across, down) => 230 - 70 * across ** 2 - 60 * down ** 2,
    );
    expect(findUnreadAreas({ dpi: 300, image, words: [] })).toEqual([]);
    const words = [40, 100, 160].map(
      (y) =>
        writeWord(
          image,
          placeAt({ x: 20, y }, 0),
          { letters: 40, size: 11 },
          { dpi: 300, value: 20 },
        ).outline,
    );
    expect(findUnreadAreas({ dpi: 300, image, words })).toEqual([]);

    // A mark on it is no reason to include the light and the read words.
    const signature = handwritten({ x: 180, y: 130 }, 40);
    drawStroke(image, signature, { dpi: 300, value: 20 });
    const areas = findUnreadAreas({ dpi: 300, image, words });
    expect(areas).toHaveLength(1);
    // The stroke starts at 182 points.
    expect(areas[0]?.left).toBeWithin((172 * 300) / 72, (182 * 300) / 72);
    expect(areas[0]?.right).toBeWithin((236 * 300) / 72, (256 * 300) / 72);
    expect(areas[0]?.top).toBeWithin((112 * 300) / 72, (124 * 300) / 72);
    expect(areas[0]?.bottom).toBeWithin((136 * 300) / 72, (148 * 300) / 72);
  });

  test.each([0, 0.6 * DEGREE, -1.5 * DEGREE, 3 * DEGREE, -5 * DEGREE])(
    "does not include ruled tables, also when turned by %d",
    (angle) => {
      const ink = { dpi: 300, value: 60 };
      const image = blankPage(ink);
      const place = placeAt({ x: 30, y: 30 }, angle);
      for (const down of [0, 22, 44, 66]) {
        paint(image, place, { down, from: 0, thick: 0.8, to: 220 }, ink);
      }
      for (const from of [0, 70, 150, 219]) {
        paint(image, place, { down: 0, from, thick: 66, to: from + 0.8 }, ink);
      }
      const { outline } = writeWord(
        image,
        placeAt(place(80, 6), angle),
        { letters: 6, size: 11 },
        ink,
      );
      expect(findUnreadAreas({ dpi: 300, image, words: [outline] })).toEqual(
        [],
      );
    },
  );

  test("does not include shading, with or without a word on it", () => {
    const image = blankPage({ dpi: 300, value: 0 });
    const place = placeAt({ x: 20, y: 20 }, 0);
    const shade = { dpi: 300, value: 205 };
    for (const down of [0, 40, 80]) {
      paint(image, place, { down, from: 0, thick: 21, to: 100 }, shade);
    }
    const { outline } = writeWord(
      image,
      placeAt({ x: 26, y: 67 }, 0),
      { letters: 8, size: 9 },
      { dpi: 300, value: 0 },
    );
    expect(findUnreadAreas({ dpi: 300, image, words: [outline] })).toEqual([]);
  });

  test("does not include the shadow of a book fold", () => {
    const image = blankPage({ dpi: 300, value: 0 });
    for (let index = 0; index < image.pixels.length; index += 3) {
      const share = ((index / 3) % image.width) / image.width;
      image.pixels.fill(255 - Math.round(150 * share ** 4), index, index + 3);
    }
    expect(findUnreadAreas({ dpi: 300, image, words: [] })).toEqual([]);
  });

  test("does not include paper grain", () => {
    const image = blankPage({ dpi: 300, value: 0 });
    let state = 7;
    for (let index = 0; index < image.pixels.length; index += 3) {
      state = (state * 48_271) % 2_147_483_647;
      image.pixels.fill(200 + (state % 40), index, index + 3);
    }
    expect(findUnreadAreas({ dpi: 300, image, words: [] })).toEqual([]);
  });
});
