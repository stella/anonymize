/** Rows from the top, three bytes for every pixel. */
export type RgbImage = {
  height: number;
  pixels: Uint8Array;
  width: number;
};

export type PixelPoint = { x: number; y: number };

export type PixelRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

const POINTS_PER_INCH = 72;
/** Small print fills blocks of small cells, large print those of larger ones. */
const FINEST_CELL_POINTS = 1.44;
const LARGER_CELLS_POINTS = [2.6, 4.32, 6.5] as const;
/** A mark has blocks with this many ink cells in each direction. */
const BLOCK_CELLS = 3;
/** Ruled lines are never this thick, in the smallest cells; headlines are. */
const STROKE_CELLS = 4;
/** Letters with such strokes are larger; grain thickens short bits of lines. */
const MIN_STROKE_LENGTH = 3 * STROKE_CELLS;
/** Two letters of small print; paper grain rarely fills more than one block. */
const MIN_BLOCK_CELLS = 15;
/** The least difference between ink and paper, on a scale of 255. */
const MIN_CONTRAST = 12;
/** Ink differs from its paper by this many times the typical cell's grain. */
const GRAIN_FACTOR = 2.2;
/** Flat ink is a bold stroke or a blurred word up to this width, or shading. */
const MAX_STROKE_POINTS = 11.5;
/** The least difference between the shades of flat ink and paper. */
const MIN_SHADE_DIFFERENCE = 24;
/** A ruled line varies across its direction but not along it; letters do both. */
const MIN_CROSSING_SHARE = 0.25;
/** A curved stroke crosses at least this many of the smallest cells. */
const MIN_CURVE_CELLS = 8;
/** Edges run in two directions at right angles (1) or in all of them (0). */
const MAX_CURVE_ALIGNMENT = 0.7;
/** A row of dots stays this close to one straight line, in smallest cells. */
const MIN_CURVE_SPREAD = 1;
/**
 * Straight ends and letters next to an area belong to it, in smallest cells.
 * Ink that goes on for longer is a ruled line or an area of its own.
 */
const MAX_END_CELLS = 6;
/** Shading with more read words than this is paper, not a picture. */
const MAX_PICTURE_WORD_SHARE = 0.02;
/** A page without more words than that is one picture from this share on. */
const MIN_PICTURE_PAGE_SHARE = 0.5;
/**
 * What a recognized word covers outside its outline, in heights of the outline:
 * accents and descenders above and below, and blurred edges beside. More room
 * beside would hide the letters of a neighbor.
 */
const WORD_MARGIN = { beside: 0.2, vertical: 0.35 } as const;

/** One property of every pixel: how bright it is, or how it is tinted. */
type GrayImage = {
  height: number;
  width: number;
  /** 0 to 255, or -1 where a recognized word covers the pixel. */
  values: Int16Array;
};

type Tone = (red: number, green: number, blue: number) => number;

const brightness: Tone = (red, green, blue) => (red + green + blue) / 3;
/** Ink can be as bright as its paper and differ from it only in these. */
const TINTS: readonly Tone[] = [
  (red, green) => (255 + red - green) / 2,
  (red, green, blue) => (510 + red + green - 2 * blue) / 4,
];

const toGray = ({ height, pixels, width }: RgbImage, tone: Tone): GrayImage => {
  const values = new Int16Array(width * height);
  for (let pixel = 0; pixel < values.length; pixel += 1) {
    const red = pixels[pixel * 3] ?? 0;
    const green = pixels[pixel * 3 + 1] ?? 0;
    const blue = pixels[pixel * 3 + 2] ?? 0;
    values[pixel] = Math.round(tone(red, green, blue));
  }
  return { height, values, width };
};

/** Whether any pixel is tinted enough for a contrast between two tints. */
const hasTints = ({ pixels }: RgbImage): boolean => {
  for (let index = 0; index < pixels.length; index += 3) {
    const red = pixels[index] ?? 0;
    const green = pixels[index + 1] ?? 0;
    const blue = pixels[index + 2] ?? 0;
    const spread = Math.max(red, green, blue) - Math.min(red, green, blue);
    if (spread >= MIN_CONTRAST) return true;
  }
  return false;
};

/** Corners run clockwise from the top left of the text as it is read. */
export type WordOutline = readonly [
  PixelPoint,
  PixelPoint,
  PixelPoint,
  PixelPoint,
];

const widened = (outline: WordOutline): readonly PixelPoint[] => {
  const [topLeft, topRight, bottomRight, bottomLeft] = outline;
  const along = { x: topRight.x - topLeft.x, y: topRight.y - topLeft.y };
  const down = { x: bottomLeft.x - topLeft.x, y: bottomLeft.y - topLeft.y };
  const width = Math.max(1, Math.hypot(along.x, along.y));
  const side = (Math.hypot(down.x, down.y) / width) * WORD_MARGIN.beside;
  const moved = (corner: PixelPoint, x: number, y: number): PixelPoint => ({
    x: corner.x + along.x * side * x + down.x * WORD_MARGIN.vertical * y,
    y: corner.y + along.y * side * x + down.y * WORD_MARGIN.vertical * y,
  });
  return [
    moved(topLeft, -1, -1),
    moved(topRight, 1, -1),
    moved(bottomRight, 1, 1),
    moved(bottomLeft, -1, 1),
  ];
};

/** Mark the pixels inside a convex outline as read. */
const coverWord = (image: GrayImage, outline: WordOutline): void => {
  const corners = widened(outline);
  const vertical = corners.map(({ y }) => y);
  const top = Math.max(0, Math.floor(Math.min(...vertical)));
  const bottom = Math.min(image.height - 1, Math.ceil(Math.max(...vertical)));
  for (let row = top; row <= bottom; row += 1) {
    const crossings = corners.flatMap((start, index) => {
      const end = corners[(index + 1) % corners.length] ?? start;
      if (Math.min(start.y, end.y) > row || Math.max(start.y, end.y) < row) {
        return [];
      }
      if (start.y === end.y) return [start.x, end.x];
      const share = (row - start.y) / (end.y - start.y);
      return [start.x + (end.x - start.x) * share];
    });
    if (crossings.length === 0) continue;
    const left = Math.max(0, Math.floor(Math.min(...crossings)));
    const right = Math.min(image.width, Math.ceil(Math.max(...crossings)) + 1);
    if (left >= right) continue;
    image.values.fill(-1, row * image.width + left, row * image.width + right);
  }
};

type CellSize = {
  /** Side of one cell in pixels. */
  cell: number;
  /** The widest flat stroke, in cells. */
  maxStroke: number;
};

const cellSize = (points: number, dpi: number): CellSize => ({
  cell: Math.max(2, Math.round((points * dpi) / POINTS_PER_INCH)),
  maxStroke: Math.round(MAX_STROKE_POINTS / points),
});

type CellMeasures = {
  columns: number;
  rows: number;
  /** The largest difference between two unread pixels of a cell. */
  contrast: Uint8Array;
  /** The same within one pixel row or one pixel column, whichever is less. */
  crossing: Uint8Array;
  /** The average unread pixel, or -1 when every pixel was read. */
  shade: Int16Array;
};

const measureCells = (image: GrayImage, cell: number): CellMeasures => {
  const columns = Math.ceil(image.width / cell);
  const rows = Math.ceil(image.height / cell);
  const contrast = new Uint8Array(columns * rows);
  const crossing = new Uint8Array(columns * rows);
  const shade = new Int16Array(columns * rows).fill(-1);
  const lowest = new Int16Array(cell);
  const highest = new Int16Array(cell);
  for (let index = 0; index < contrast.length; index += 1) {
    const left = (index % columns) * cell;
    const top = Math.floor(index / columns) * cell;
    const right = Math.min(image.width, left + cell);
    const bottom = Math.min(image.height, top + cell);
    lowest.fill(255);
    highest.fill(-1);
    let [low, high, alongRows, alongColumns] = [255, 0, 0, 0];
    let [sum, count] = [0, 0];
    for (let y = top; y < bottom; y += 1) {
      let [rowLow, rowHigh] = [255, 0];
      for (let x = left; x < right; x += 1) {
        const value = image.values[y * image.width + x] ?? -1;
        if (value === -1) continue;
        sum += value;
        count += 1;
        if (value < rowLow) rowLow = value;
        if (value > rowHigh) rowHigh = value;
        const column = x - left;
        if (value < (lowest[column] ?? 0)) lowest[column] = value;
        if (value > (highest[column] ?? 0)) highest[column] = value;
      }
      low = Math.min(low, rowLow);
      high = Math.max(high, rowHigh);
      alongRows = Math.max(alongRows, rowHigh - rowLow);
    }
    for (const [column, value] of highest.entries()) {
      alongColumns = Math.max(alongColumns, value - (lowest[column] ?? 0));
    }
    contrast[index] = Math.max(0, high - low);
    crossing[index] = Math.min(alongRows, alongColumns);
    if (count > 0) shade[index] = Math.round(sum / count);
  }
  return { columns, contrast, crossing, rows, shade };
};

const median = (values: Int16Array | Uint8Array): number => {
  const counts = new Uint32Array(256);
  let total = 0;
  for (const value of values) {
    if (value < 0) continue;
    counts[value] = (counts[value] ?? 0) + 1;
    total += 1;
  }
  let seen = 0;
  for (const [value, count] of counts.entries()) {
    seen += count;
    if (seen * 2 >= total) return value;
  }
  return 0;
};

const PAPER = 0;
const SHADED = 1;
/** A read word does not divide the shading that it is printed on. */
const READ = 2;

/**
 * The extent of the shading in the row or column that runs through each cell.
 * Shading at the edge of the page goes on outside it, so it has no extent.
 */
const shadedRuns = (
  surface: Uint8Array,
  { columns, rows }: CellMeasures,
  direction: "column" | "row",
): Uint32Array => {
  const runs = new Uint32Array(surface.length);
  const [lines, length, step, nextLine] =
    direction === "row"
      ? [rows, columns, 1, columns]
      : [columns, rows, columns, 1];
  for (let line = 0; line < lines; line += 1) {
    let [first, last] = [-1, -1];
    for (let place = 0; place <= length; place += 1) {
      const kind =
        place < length ? surface[line * nextLine + place * step] : PAPER;
      if (kind === SHADED) {
        if (first === -1) first = place;
        last = place;
      }
      if (kind !== PAPER || first === -1) continue;
      const isCut = first === 0 || last === length - 1;
      const extent = isCut ? length : last - first + 1;
      for (let inside = first; inside <= last; inside += 1) {
        runs[line * nextLine + inside * step] = extent;
      }
      [first, last] = [-1, -1];
    }
  }
  return runs;
};

type CellGrid = {
  /** Side of one cell in pixels. */
  cell: number;
  columns: number;
  rows: number;
  /** 1 where a cell holds ink: its edges, and strokes that are flat inside. */
  ink: Uint8Array;
  /** 1 where ink varies both along the row and along the column. */
  crossing: Uint8Array;
  /** `PAPER`, `SHADED` or `READ` for each cell. */
  surface: Uint8Array;
};

const gridOf = (image: GrayImage, { cell, maxStroke }: CellSize): CellGrid => {
  const measures = measureCells(image, cell);
  const { columns, contrast, crossing, rows, shade } = measures;
  const least = Math.max(MIN_CONTRAST, median(contrast) * GRAIN_FACTOR);
  const leastShade = Math.max(MIN_SHADE_DIFFERENCE, least);
  const paper = median(shade);
  const surface = contrast.map((_, index) => {
    const value = shade[index] ?? -1;
    if (value === -1) return READ;
    return Math.abs(value - paper) >= leastShade ? SHADED : PAPER;
  });
  const rowRuns = shadedRuns(surface, measures, "row");
  const columnRuns = shadedRuns(surface, measures, "column");
  const ink = contrast.map((value, index) => {
    const isStroke =
      surface[index] === SHADED &&
      Math.min(rowRuns[index] ?? 0, columnRuns[index] ?? 0) <= maxStroke;
    return value >= least || isStroke ? 1 : 0;
  });
  return {
    cell,
    columns,
    rows,
    ink,
    crossing: crossing.map((value) => (value >= least ? 1 : 0)),
    surface,
  };
};

/** The marked cells that belong to a full block of `size` by `size` of them. */
const blockCells = (
  { columns, rows }: CellGrid,
  marked: Uint8Array,
  size: number,
): Uint8Array => {
  const blocks = new Uint8Array(marked.length);
  const offsets = Array.from(
    { length: size * size },
    (_, index) => Math.floor(index / size) * columns + (index % size),
  );
  for (let row = 0; row + size <= rows; row += 1) {
    for (let column = 0; column + size <= columns; column += 1) {
      const start = row * columns + column;
      if (offsets.some((offset) => marked[start + offset] !== 1)) continue;
      for (const offset of offsets) blocks[start + offset] = 1;
    }
  }
  return blocks;
};

/** The ink cells, and single cells between them: the inside of a letter. */
const closedInk = ({ columns, ink }: CellGrid): Uint8Array =>
  ink.map((value, index) => {
    const isInside =
      ink[index - 1] === 1 &&
      ink[index + 1] === 1 &&
      ink[index - columns] === 1 &&
      ink[index + columns] === 1;
    return isInside ? 1 : value;
  });

type Cells = readonly number[];

/**
 * Groups of touching cells. Cells of `members` that are not in `carriers` join
 * a group, such as the thin ends of letters, but do not carry it further.
 */
const connectedCells = (
  grid: CellGrid,
  carriers: Uint8Array,
  members: Uint8Array,
): number[][] => {
  const { columns, rows } = grid;
  const seen = new Uint8Array(carriers.length);
  const groups: number[][] = [];
  for (const [start, carries] of carriers.entries()) {
    if (carries === 0 || seen[start] === 1) continue;
    seen[start] = 1;
    const cells = [start];
    for (let place = 0; place < cells.length; place += 1) {
      const index = cells[place] ?? start;
      if (carriers[index] !== 1) continue;
      const row = Math.floor(index / columns);
      const column = index % columns;
      for (let y = Math.max(0, row - 1); y < Math.min(rows, row + 2); y += 1) {
        for (
          let x = Math.max(0, column - 1);
          x < Math.min(columns, column + 2);
          x += 1
        ) {
          const next = y * columns + x;
          if (seen[next] === 1 || members[next] !== 1) continue;
          seen[next] = 1;
          cells.push(next);
        }
      }
    }
    groups.push(cells);
  }
  return groups;
};

const boxAround = ({ cell, columns }: CellGrid, cells: Cells): PixelRect => {
  let [left, top, right, bottom] = [Infinity, Infinity, 0, 0];
  for (const index of cells) {
    const row = Math.floor(index / columns);
    const column = index % columns;
    left = Math.min(left, column);
    right = Math.max(right, column + 1);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row + 1);
  }
  return {
    left: left * cell,
    top: top * cell,
    right: right * cell,
    bottom: bottom * cell,
  };
};

const countIn = (cells: Cells, marked: Uint8Array): number =>
  cells.reduce((count, index) => count + (marked[index] ?? 0), 0);

/**
 * Boxes around connected blocks of `ink` that look like writing, not a line.
 * `strokes` marks the cells of strokes that are too thick for a line.
 */
const blockBoxes = (
  grid: CellGrid,
  ink: Uint8Array,
  strokes: Uint8Array | null,
): PixelRect[] => {
  const blocks = blockCells(grid, ink, BLOCK_CELLS);
  return connectedCells(grid, blocks, ink).flatMap((cells) => {
    if (countIn(cells, blocks) < MIN_BLOCK_CELLS) return [];
    const box = boxAround(grid, cells);
    const length = Math.max(box.right - box.left, box.bottom - box.top);
    const isThick =
      strokes !== null &&
      length >= MIN_STROKE_LENGTH * grid.cell &&
      countIn(cells, strokes) > 0;
    const isLine =
      !isThick &&
      countIn(cells, grid.crossing) < cells.length * MIN_CROSSING_SHARE;
    return isLine ? [] : [box];
  });
};

/** How far cells lie from the straight line that fits them best. */
const spreadOf = ({ columns }: CellGrid, cells: Cells): number => {
  let [sumX, sumY, sumXX, sumYY, sumXY] = [0, 0, 0, 0, 0];
  for (const index of cells) {
    const y = Math.floor(index / columns);
    const x = index % columns;
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumYY += y * y;
    sumXY += x * y;
  }
  const count = cells.length;
  const alongX = sumXX / count - (sumX / count) ** 2;
  const alongY = sumYY / count - (sumY / count) ** 2;
  const both = sumXY / count - (sumX / count) * (sumY / count);
  const least = (alongX + alongY) / 2 - Math.hypot((alongX - alongY) / 2, both);
  return Math.sqrt(Math.max(0, least));
};

/**
 * 1 when every edge in the cells runs in one of two directions at right
 * angles, as in ruled tables at any angle, and 0 when no direction prevails.
 */
const alignmentOf = (
  { height, values, width }: GrayImage,
  { cell, columns }: CellGrid,
  cells: Cells,
): number => {
  let [sumX, sumY, total] = [0, 0, 0];
  for (const index of cells) {
    const left = Math.max(1, (index % columns) * cell);
    const top = Math.max(1, Math.floor(index / columns) * cell);
    const right = Math.min(width - 1, ((index % columns) + 1) * cell);
    const bottom = Math.min(
      height - 1,
      (Math.floor(index / columns) + 1) * cell,
    );
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const at = y * width + x;
        const upLeft = values[at - width - 1] ?? -1;
        const upRight = values[at - width + 1] ?? -1;
        const downLeft = values[at + width - 1] ?? -1;
        const downRight = values[at + width + 1] ?? -1;
        if (Math.min(upLeft, upRight, downLeft, downRight) === -1) continue;
        const across = upRight + downRight - upLeft - downLeft;
        const down = downLeft + downRight - upLeft - upRight;
        const strength = across * across + down * down;
        if (strength === 0) continue;
        // Four times the angle is the same for directions at right angles.
        const twiceX = across * across - down * down;
        const twiceY = 2 * across * down;
        sumX += (twiceX * twiceX - twiceY * twiceY) / strength;
        sumY += (2 * twiceX * twiceY) / strength;
        total += strength;
      }
    }
  }
  return total === 0 ? 1 : Math.hypot(sumX, sumY) / total;
};

/** Boxes around thin strokes that bend, such as wide handwriting. */
const curveBoxes = (image: GrayImage, grid: CellGrid): PixelRect[] =>
  connectedCells(grid, grid.crossing, grid.ink).flatMap((cells) => {
    if (
      countIn(cells, grid.crossing) < MIN_CURVE_CELLS ||
      spreadOf(grid, cells) < MIN_CURVE_SPREAD ||
      alignmentOf(image, grid, cells) > MAX_CURVE_ALIGNMENT
    ) {
      return [];
    }
    return [boxAround(grid, cells)];
  });

const holdsFewWords = (
  { cell, columns, surface }: CellGrid,
  box: PixelRect,
): boolean => {
  let [read, size] = [0, 0];
  for (let row = box.top / cell; row < box.bottom / cell; row += 1) {
    for (let at = box.left / cell; at < box.right / cell; at += 1) {
      if (surface[row * columns + at] === READ) read += 1;
      size += 1;
    }
  }
  return read <= size * MAX_PICTURE_WORD_SHARE;
};

/** Boxes around shading that may be part of a picture. */
const pictureBoxes = (grid: CellGrid): PixelRect[] => {
  const shaded = grid.surface.map((kind) => (kind === SHADED ? 1 : 0));
  // Ruled lines are shaded too, but they are no picture around a mark.
  const solid = blockCells(grid, shaded, STROKE_CELLS);
  return connectedCells(grid, solid, shaded).flatMap((cells) => {
    const box = boxAround(grid, cells);
    if (!holdsFewWords(grid, box)) return [];
    // The outer row of a picture can fill less than half of its cells.
    return [
      {
        left: box.left - grid.cell,
        top: box.top - grid.cell,
        right: box.right + grid.cell,
        bottom: box.bottom + grid.cell,
      },
    ];
  });
};

type CellRange = { bottom: number; left: number; right: number; top: number };

const holdsInk = (
  { columns, ink, rows }: CellGrid,
  { bottom, left, right, top }: CellRange,
): boolean => {
  for (let row = Math.max(0, top); row < Math.min(rows, bottom); row += 1) {
    const start = row * columns;
    const cells = ink.subarray(
      start + Math.max(0, left),
      start + Math.min(columns, right),
    );
    if (cells.includes(1)) return true;
  }
  return false;
};

type Direction = { across: -1 | 0 | 1; down: -1 | 0 | 1 };

const OUTWARD = {
  left: { across: -1, down: 0 },
  top: { across: 0, down: -1 },
  right: { across: 1, down: 0 },
  bottom: { across: 0, down: 1 },
} as const satisfies Record<keyof CellRange, Direction>;

/** Whether ink runs from a cell, also slightly turned, past a short end. */
const goesOn = (
  grid: CellGrid,
  row: number,
  column: number,
  { across, down }: Direction,
): boolean => {
  for (let step = 1; step <= MAX_END_CELLS; step += 1) {
    const at = { row: row + down * step, column: column + across * step };
    const beside = {
      left: at.column - Math.abs(down),
      top: at.row - Math.abs(across),
      right: at.column + Math.abs(down) + 1,
      bottom: at.row + Math.abs(across) + 1,
    };
    if (!holdsInk(grid, beside)) return false;
  }
  return true;
};

/** Whether the cells just outside one side of a range hold a short end. */
const holdsEnd = (
  grid: CellGrid,
  range: CellRange,
  side: keyof CellRange,
): boolean => {
  const { bottom, left, right, top } = range;
  const outside = {
    left: { ...range, left: left - 1, right: left },
    top: { ...range, top: top - 1, bottom: top },
    right: { ...range, left: right, right: right + 1 },
    bottom: { ...range, top: bottom, bottom: bottom + 1 },
  }[side];
  if (!holdsInk(grid, outside)) return false;
  for (let row = outside.top; row < outside.bottom; row += 1) {
    for (let column = outside.left; column < outside.right; column += 1) {
      if (
        grid.ink[row * grid.columns + column] === 1 &&
        !goesOn(grid, row, column, OUTWARD[side])
      ) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Shrink a box to the ink in it, include short ends of ink outside it, and
 * keep one small cell of margin.
 */
const fitToInk = (box: PixelRect, finest: CellGrid): PixelRect => {
  const { cell } = finest;
  const range = {
    left: Math.floor(box.left / cell),
    top: Math.floor(box.top / cell),
    right: Math.ceil(box.right / cell),
    bottom: Math.ceil(box.bottom / cell),
  };
  if (!holdsInk(finest, range)) return box;
  while (!holdsInk(finest, { ...range, bottom: range.top + 1 })) range.top += 1;
  while (!holdsInk(finest, { ...range, top: range.bottom - 1 })) {
    range.bottom -= 1;
  }
  while (!holdsInk(finest, { ...range, right: range.left + 1 })) {
    range.left += 1;
  }
  while (!holdsInk(finest, { ...range, left: range.right - 1 })) {
    range.right -= 1;
  }
  for (let step = 0; step < MAX_END_CELLS; step += 1) {
    if (holdsEnd(finest, range, "top")) range.top -= 1;
    if (holdsEnd(finest, range, "bottom")) range.bottom += 1;
    if (holdsEnd(finest, range, "left")) range.left -= 1;
    if (holdsEnd(finest, range, "right")) range.right += 1;
  }
  return {
    left: (range.left - 1) * cell,
    top: (range.top - 1) * cell,
    right: (range.right + 1) * cell,
    bottom: (range.bottom + 1) * cell,
  };
};

const sizeOf = ({ bottom, left, right, top }: PixelRect): number =>
  (right - left) * (bottom - top);

const touches = (first: PixelRect, second: PixelRect): boolean =>
  first.left <= second.right &&
  second.left <= first.right &&
  first.top <= second.bottom &&
  second.top <= first.bottom;

const takeTouching = (
  boxes: PixelRect[],
  box: PixelRect,
): PixelRect | undefined => {
  const index = boxes.findIndex((other) => touches(other, box));
  return index === -1 ? undefined : boxes.splice(index, 1)[0];
};

const joinTouching = (boxes: readonly PixelRect[]): PixelRect[] => {
  const separate: PixelRect[] = [];
  for (const box of boxes) {
    let joined = box;
    let other = takeTouching(separate, joined);
    while (other !== undefined) {
      joined = {
        left: Math.min(joined.left, other.left),
        top: Math.min(joined.top, other.top),
        right: Math.max(joined.right, other.right),
        bottom: Math.max(joined.bottom, other.bottom),
      };
      other = takeTouching(separate, joined);
    }
    separate.push(joined);
  }
  return separate;
};

/** Boxes around writing, and pictures it is part of, in one tone of a page. */
const unreadBoxes = (
  unread: GrayImage,
  finest: CellGrid,
  dpi: number,
): PixelRect[] => {
  const boxes = [
    ...blockBoxes(
      finest,
      closedInk(finest),
      blockCells(finest, finest.ink, STROKE_CELLS),
    ),
    ...curveBoxes(unread, finest),
    ...LARGER_CELLS_POINTS.flatMap((points) => {
      const grid = gridOf(unread, cellSize(points, dpi));
      return blockBoxes(grid, grid.ink, null);
    }),
  ].map((box) => fitToInk(box, finest));
  const pictures = pictureBoxes(finest).filter((picture) =>
    boxes.some((box) => touches(picture, box)),
  );
  return [...boxes, ...pictures];
};

export type FindUnreadAreasOptions = {
  dpi: number;
  image: RgbImage;
  /** Outlines of the recognized words, in pixels. */
  words: readonly WordOutline[];
};

/**
 * Find writing that no recognized word covers. The recognizer leaves out what
 * it cannot read without saying so, so the page's own pixels are the only
 * record of it. Drawings, stamps and signatures count as writing: nothing here
 * can tell that they are harmless.
 */
export const findUnreadAreas = ({
  dpi,
  image,
  words,
}: FindUnreadAreasOptions): PixelRect[] => {
  const inTone = (tone: Tone) => {
    const unread = toGray(image, tone);
    for (const word of words) coverWord(unread, word);
    const finest = gridOf(unread, cellSize(FINEST_CELL_POINTS, dpi));
    return { boxes: unreadBoxes(unread, finest, dpi), finest };
  };
  const { boxes, finest } = inTone(brightness);
  const tinted = hasTints(image)
    ? TINTS.flatMap((tone) => inTone(tone).boxes)
    : [];
  const areas = joinTouching([...boxes, ...tinted]).map(
    ({ bottom, left, right, top }) => ({
      left: Math.max(0, left),
      top: Math.max(0, top),
      right: Math.min(image.width, right),
      bottom: Math.min(image.height, bottom),
    }),
  );
  const page = { left: 0, top: 0, right: image.width, bottom: image.height };
  const unreadSize = areas.reduce((sum, area) => sum + sizeOf(area), 0);
  const isPicture =
    unreadSize >= sizeOf(page) * MIN_PICTURE_PAGE_SHARE &&
    holdsFewWords(finest, page);
  return isPicture ? [page] : areas;
};
