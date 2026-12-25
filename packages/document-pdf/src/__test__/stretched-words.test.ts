import { describe, expect, test } from "bun:test";

import { findStretchedWords, type PlacedWord } from "../stretched-words";

const LETTERS =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,-";

/** Letter widths of common printed fonts, in thousandths of the font size. */
const FONTS = {
  sans: [
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 667, 667, 722, 722,
    667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
    611, 722, 667, 944, 667, 667, 611, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 556, 278, 278, 278, 333,
  ],
  serif: [
    444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
    500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 722, 667, 667, 722,
    611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556,
    611, 722, 722, 944, 722, 722, 611, 500, 500, 500, 500, 500, 500, 500, 500,
    500, 500, 250, 250, 250, 333,
  ],
  fixed: Array.from({ length: LETTERS.length }, () => 600),
} as const;

type Print = { angle: number; font: keyof typeof FONTS; size: number };

const widthOf = (text: string, { font, size }: Print): number =>
  Array.from(text.normalize("NFD").replaceAll(/\p{M}/gu, "")).reduce(
    (sum, letter) =>
      sum + ((FONTS[font][LETTERS.indexOf(letter)] ?? 556) * size) / 1000,
    0,
  );

/** Outline of the words from `first` to `last` of a sentence, and its text. */
const place = (
  words: readonly string[],
  {
    first,
    last,
    row,
    text,
  }: Record<"first" | "last" | "row", number> & {
    text: string;
  },
  print: Print,
): PlacedWord => {
  const start = widthOf(
    words
      .slice(0, first)
      .map((word) => `${word} `)
      .join(""),
    print,
  );
  const end = start + widthOf(words.slice(first, last + 1).join(" "), print);
  const top = row * print.size * 1.5;
  const at = (along: number, down: number) => ({
    x: 50 + along * Math.cos(print.angle) - down * Math.sin(print.angle),
    y: 50 + along * Math.sin(print.angle) + down * Math.cos(print.angle),
  });
  const bottom = top + print.size * 0.9;
  return {
    outline: [at(start, top), at(end, top), at(end, bottom), at(start, bottom)],
    text,
  };
};

const SENTENCES = [
  "Kupní cena bude uhrazena na účet prodávající Aleny Horákové do 14 dnů",
  "Der Vertrag wird zwischen Herrn Müller und Frau Größler geschlossen",
  "Notices are sent to Susan Atherton of 42 Marlow Road, Leeds by post",
].map((sentence) => sentence.split(" "));

/** Words of only narrow or only wide letters, codes and capitals. */
const UNEVEN = "MRTFNC71A41L781K illi will Wilhelm mmm IBAN 0040118822 JIŘÍ";

const readLine = (words: readonly string[], row: number, print: Print) =>
  words.map((text, index) =>
    place(words, { first: index, last: index, row, text }, print),
  );

const prints = (["sans", "serif", "fixed"] as const).flatMap((font) =>
  [0, 0.02, 0.5 * Math.PI].flatMap((angle) =>
    [7, 11, 30].map((size) => ({ angle, font, size })),
  ),
);

describe("a word that takes up more room than its letters", () => {
  test.each(prints)("is found when a word between is lost: %j", (print) => {
    let lost = 0;
    for (const words of SENTENCES) {
      for (let missing = 1; missing < words.length - 1; missing += 1) {
        const [before = "", word = "", after = ""] = words.slice(missing - 1);
        const text = `${before}${after}`;
        if (word.length < 3 || word.length < text.length / 3) continue;
        lost += 1;
        const joined = place(
          words,
          { first: missing - 1, last: missing + 1, row: 0, text },
          print,
        );
        const line = readLine(words, 0, print);
        line.splice(missing - 1, 3, joined);
        expect(findStretchedWords([line])).toEqual([joined]);
      }
    }
    expect(lost).toBeGreaterThan(10);
  });

  test.each(prints)("is not found when every word was read: %j", (print) => {
    const lines = [...SENTENCES, UNEVEN.split(" ")].map((words, row) =>
      readLine(words, row, print),
    );
    expect(findStretchedWords(lines)).toEqual([]);
  });

  test("is found alone on its line by comparison with the page", () => {
    const print = { angle: 0, font: "sans", size: 11 } as const;
    const page = SENTENCES.map((words, row) => readLine(words, row, print));
    const alone = ["Karel", "Bartholomew", "Mareš"];
    const at = { first: 0, last: 2, row: 5 };
    const joined = place(alone, { ...at, text: "KarelMareš" }, print);
    expect(findStretchedWords([...page, [joined]])).toEqual([joined]);
    const read = place(alone, { ...at, text: alone.join("-") }, print);
    expect(findStretchedWords([...page, [read]])).toEqual([]);
  });

  test.each(prints)("is not found around spaced dashes: %j", (print) => {
    const page = SENTENCES.map((words, row) => readLine(words, row, print));
    for (const [row, number] of ["2", "14", "128"].entries()) {
      const words = ["-", number, "-"];
      const at = { first: 0, last: 2, row: 6 + row };
      const joined = place(words, { ...at, text: words.join("") }, print);
      expect(findStretchedWords([...page, [joined]])).toEqual([]);
    }
  });

  test("is not found when its outline also covers a word that was read", () => {
    const print = { angle: 0, font: "serif", size: 11 } as const;
    const [words = []] = SENTENCES;
    const line = readLine(words, 0, print);
    const last = words.length - 1;
    line[last] = place(
      words,
      { first: last - 1, last, row: 0, text: words[last] ?? "" },
      print,
    );
    expect(findStretchedWords([line])).toEqual([]);
  });

  /** A word on a line of height 10. */
  const wordAt = (start: number, end: number, text: string): PlacedWord => ({
    outline: [
      { x: start, y: 0 },
      { x: end, y: 0 },
      { x: end, y: 10 },
      { x: start, y: 10 },
    ],
    text,
  });
  /** Letters of the usual width, printed 5.56 wide at a font size of 10. */
  const reference = ["an", "open", "hand", "and", "a", "good", "bond"].map(
    (text, index) => wordAt(index * 30, index * 30 + text.length * 5.56, text),
  );

  test("is not found when its outline covers several words that were read", () => {
    const alice = wordAt(0, 25, "Alice");
    const atherton = wordAt(30, 73, "Atherton");
    const of = wordAt(0, 85, "of");
    for (const line of [
      [alice, atherton, of],
      [alice, of, atherton],
      [of, alice, atherton],
    ]) {
      expect(findStretchedWords([reference, line])).toEqual([]);
    }
  });

  test.each([
    // 9 letters and 2 spaces of 5.56: the limit is 1.5 * 61.16 = 91.74.
    { texts: ["lil", "jill", "il"], read: 91, stretched: 92 },
    // 7 letters of 8.3 and 2 spaces of 2.8: the limit is 1.5 * 63.7 = 95.55.
    { texts: ["mm", "mmm", "mm"], read: 95, stretched: 96 },
  ])(
    "is compared with all words under its outline: %j",
    ({ texts: [first = "", second = "", covering = ""], read, stretched }) => {
      const line = (end: number) => [
        wordAt(0, 30, first),
        wordAt(40, 70, second),
        wordAt(0, end, covering),
      ];
      expect(findStretchedWords([reference, line(read)])).toEqual([]);
      const found = findStretchedWords([reference, line(stretched)]);
      expect(found).toHaveLength(3);
      expect(found).toEqual(expect.arrayContaining(line(stretched)));
    },
  );

  test.each(prints)(
    "does not depend on the slope of a short first word: %j",
    (print) => {
      const page = SENTENCES.map((words, row) => readLine(words, row, print));
      const words = ["-", "Karel", "Bartholomew", "Mareš"];
      const at = { first: 1, last: 3, row: 5 };
      const joined = place(words, { ...at, text: "KarelMareš" }, print);
      const dash = place(
        words,
        { first: 0, last: 0, row: 5, text: "-" },
        print,
      );
      const [topLeft, topRight, bottomRight, bottomLeft] = dash.outline;
      const rise = print.size * 0.5;
      const lifted = ({ x, y }: typeof topLeft) => ({
        x: x + rise * Math.sin(print.angle),
        y: y - rise * Math.cos(print.angle),
      });
      const sloped: PlacedWord = {
        ...dash,
        outline: [topLeft, lifted(topRight), lifted(bottomRight), bottomLeft],
      };
      expect(findStretchedWords([...page, [sloped, joined]])).toEqual([joined]);
      const read = readLine(words, 5, print).with(0, sloped);
      expect(findStretchedWords([...page, read])).toEqual([]);
    },
  );

  test("is not found on a page without words", () => {
    expect(findStretchedWords([])).toEqual([]);
    expect(findStretchedWords([[]])).toEqual([]);
  });
});
