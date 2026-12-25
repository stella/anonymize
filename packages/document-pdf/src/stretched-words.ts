import type { PixelPoint, WordOutline } from "./unread-areas";

export type PlacedWord = { outline: WordOutline; text: string };

/** Usual widths of printed letters, in font sizes. */
const LETTER_WIDTHS: readonly (readonly [letters: string, width: number])[] = [
  ["ijl'|.,:;!ı", 0.25],
  ["frtI()[]/-`", 0.31],
  ['sczkvxyJ"*', 0.5],
  ["ABEKPSVXYFTZ&", 0.65],
  ["CDHNRUĐ", 0.72],
  ["wGOQ@%WØŒÆ", 0.78],
  ["mMœæ", 0.83],
];
const OTHER_LETTER_WIDTH = 0.556;
const SPACE_WIDTH = 0.28;
/** darkline joins the parts around a dash: `- 2 -` is reported as `-2-`. */
const SPACED_DASHES = /[-–—]/gu;
/** A word is wider than its letters by this factor when others are in it. */
const MAX_STRETCH = 1.2;
/** The same for a line without other words: its height is a rough measure. */
const MAX_LONE_STRETCH = 1.5;
/** The least room for letters that are missing, in typical letters. */
const MIN_MISSING_LETTERS = 1.5;
/** Letters in the other words of a line that show how wide its print is. */
const MIN_LINE_LETTERS = 4;
/** Words that share this much of the shorter one have one outline for both. */
const MIN_SHARED_LENGTH = 0.3;

const letterWidth = (letter: string): number => {
  const base = letter.normalize("NFD").at(0) ?? letter;
  const known = LETTER_WIDTHS.find(([letters]) => letters.includes(base));
  return known?.[1] ?? OTHER_LETTER_WIDTH;
};

const distance = (from: PixelPoint, to: PixelPoint): number =>
  Math.hypot(to.x - from.x, to.y - from.y);

const lengthOf = ({ outline: [topLeft, topRight] }: PlacedWord): number =>
  distance(topLeft, topRight);

/** One word, or several whose outlines overlap along the line. */
type WordGroup = {
  words: PlacedWord[];
  start: number;
  end: number;
  height: number;
  /** Letters and the spaces between them, counted and in font sizes. */
  count: number;
  width: number;
  /** Width of the spaces that dashes may have lost, in font sizes. */
  lostSpaces: number;
};

const isOverlapping = (first: WordGroup, second: WordGroup): boolean =>
  Math.min(first.end, second.end) - Math.max(first.start, second.start) >
  MIN_SHARED_LENGTH *
    Math.min(first.end - first.start, second.end - second.start);

const mergeGroups = (first: WordGroup, second: WordGroup): WordGroup => ({
  words: [...first.words, ...second.words],
  start: Math.min(first.start, second.start),
  end: Math.max(first.end, second.end),
  height: Math.max(first.height, second.height),
  count: first.count + second.count + 1,
  width: first.width + second.width + SPACE_WIDTH,
  lostSpaces: first.lostSpaces + second.lostSpaces,
});

const groupOverlapping = (line: readonly PlacedWord[]): WordGroup[] => {
  // The outline of a short word can slope by itself; a long one shows the line.
  const [longest] = line.toSorted(
    (first, second) => lengthOf(second) - lengthOf(first),
  );
  if (longest === undefined) return [];
  const [origin, ahead] = longest.outline;
  const length = Math.max(Number.MIN_VALUE, distance(origin, ahead));
  const along = ({ x, y }: PixelPoint): number =>
    ((x - origin.x) * (ahead.x - origin.x) +
      (y - origin.y) * (ahead.y - origin.y)) /
    length;
  let groups: WordGroup[] = [];
  for (const word of line) {
    const [topLeft, topRight, , bottomLeft] = word.outline;
    const letters = Array.from(word.text);
    let merged: WordGroup = {
      words: [word],
      start: along(topLeft),
      end: along(topRight),
      height: distance(topLeft, bottomLeft),
      count: letters.length,
      width: letters.reduce((sum, letter) => sum + letterWidth(letter), 0),
      lostSpaces:
        (word.text.match(SPACED_DASHES)?.length ?? 0) * 2 * SPACE_WIDTH,
    };
    // A group that grew can overlap further groups.
    for (;;) {
      const current = merged;
      const group = groups.find((other) => isOverlapping(other, current));
      if (group === undefined) break;
      groups = groups.filter((other) => other !== group);
      merged = mergeGroups(group, current);
    }
    groups.push(merged);
  }
  return groups;
};

type Scale = {
  /** Page units for one letter, as in a fixed-width font. */
  perLetter: number;
  /** Page units for one font size, as in any other font. */
  perWidth: number;
};

/** The middle value when each group counts once for every letter. */
const typical = (
  groups: readonly WordGroup[],
  measure: (group: WordGroup) => number,
): number => {
  const values = groups
    .map((group) => ({ count: group.count, value: measure(group) }))
    .toSorted((first, second) => first.value - second.value);
  const total = values.reduce((sum, { count }) => sum + count, 0);
  let seen = 0;
  for (const { count, value } of values) {
    seen += count;
    if (seen * 2 >= total) return value;
  }
  return 0;
};

const isStretched = (
  { count, end, lostSpaces, start, width }: WordGroup,
  { perLetter, perWidth }: Scale,
  limit: number,
): boolean => {
  const length = end - start;
  // Whichever kind of font the page uses, the larger estimate is the safe one.
  const expected = Math.max(count * perLetter, (width + lostSpaces) * perWidth);
  return (
    length > limit * expected &&
    length - expected > MIN_MISSING_LETTERS * perLetter
  );
};

/**
 * Find words that take up more room than their letters need. When the
 * recognizer cannot read a word in the middle of a line, it can drop the
 * letters and join the words on both sides into one, whose outline then hides
 * the unread word. Some outlines also cover a neighbor that was read: those
 * words are measured together.
 */
export const findStretchedWords = (
  lines: readonly (readonly PlacedWord[])[],
): PlacedWord[] => {
  const grouped = lines.map(groupOverlapping);
  const all = grouped.flat();
  const length = ({ end, start }: WordGroup): number => end - start;
  const page: Scale = {
    perLetter: typical(
      all,
      (group) => length(group) / group.count / group.height,
    ),
    perWidth: typical(
      all,
      (group) => length(group) / group.width / group.height,
    ),
  };
  return grouped.flatMap((groups) =>
    groups.flatMap((group) => {
      const others = groups.filter((other) => other !== group);
      const letters = others.reduce((sum, { count }) => sum + count, 0);
      const stretched =
        letters >= MIN_LINE_LETTERS
          ? isStretched(
              group,
              {
                perLetter: typical(
                  others,
                  (other) => length(other) / other.count,
                ),
                perWidth: typical(
                  others,
                  (other) => length(other) / other.width,
                ),
              },
              MAX_STRETCH,
            )
          : isStretched(
              group,
              {
                perLetter: page.perLetter * group.height,
                perWidth: page.perWidth * group.height,
              },
              MAX_LONE_STRETCH,
            );
      return stretched ? group.words : [];
    }),
  );
};
