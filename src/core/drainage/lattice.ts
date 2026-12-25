// Sets of refinement samples, and smooth values between them.
//
// Refinement samples are the centres of quadtree cells at one level: about 2.2 km apart for a
// `dev` domain and 140 m for a sub-basin. Every job takes its samples from the same global
// lattice, so two neighbours that need a value at one place mean the same sample.
//
// Between samples a value is a weighted mean, with weights that depend only on 3D distance and
// vanish smoothly. It cannot see a cube edge, a face diagonal or the border of a job, and it never
// leaves the range of the samples around it, which is what makes height bounds simple.
import {FACE_CROSSINGS} from '../partition/neighbors.ts';
import {FACE_FRAMES} from '../partition/qsc.ts';
import {cellCenter} from '../partition/quadtree.ts';
import {sortNumbers} from '../math/sort.ts';

/** The reach of a sample, in sample spacings. */
export const KERNEL_SPACINGS = 2;

/**
 * Cells to look at on each side of a place to find every sample in reach. A cell is never narrower
 * than 0.65 spacings, so the samples of the cells beyond the third are at least 3.5 · 0.65 > 2
 * spacings away (tests/drainage/lattice.test.ts measures it).
 */
export const KERNEL_CELLS = 3;

/** Where a face's samples lie in the arrays: a rectangle of cells, -1 where there is none. */
export type FaceWindow = {
  readonly face: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly index: Int32Array;
};

/** Samples at one level, in ascending order of (face, x, y). Plain data: it can be stored or sent. */
export type LatticeSamples = {
  readonly level: number;
  readonly count: number;
  /** Metres between samples, on average. */
  readonly spacing: number;
  readonly face: Uint8Array;
  readonly x: Int32Array;
  readonly y: Int32Array;
  /** Positions at the planet's radius, three per sample. */
  readonly position: Float64Array;
  /** One entry per face; null for faces without samples. */
  readonly windows: readonly (FaceWindow | null)[];
};

/** A cell's place in the order of its level: every level a sample can have fits a double. */
export function cellKey(side: number, face: number, x: number, y: number): number {
  return (face * side + x) * side + y;
}

/**
 * The cell at a position that may lie up to a face's width beyond one edge of the face, as its
 * key, or -1 past a cube corner, where there is no such cell.
 */
export function foldedKey(side: number, face: number, x: number, y: number): number {
  const offX = x < 0 || x >= side;
  const offY = y < 0 || y >= side;
  if (!offX && !offY) return cellKey(side, face, x, y);
  if (offX && offY) return -1;
  // As in partition/neighbors.ts, on a cube whose face runs from -side to side: going past the
  // edge continues down the next face.
  const next = FACE_CROSSINGS[face]![offX ? (x < 0 ? 'w' : 'e') : y < 0 ? 's' : 'n'].face;
  const beyond = offX ? (x < 0 ? -x - 1 : x - side) : y < 0 ? -y - 1 : y - side;
  const a = offX ? (x < 0 ? -side : side) : 2 * x + 1 - side;
  const b = offY ? (y < 0 ? -side : side) : 2 * y + 1 - side;
  const down = side - 1 - 2 * beyond;
  const {u, v, normal} = FACE_FRAMES[face]!;
  const to = FACE_FRAMES[next]!;
  const cx = u.x * a + v.x * b + normal.x * down;
  const cy = u.y * a + v.y * b + normal.y * down;
  const cz = u.z * a + v.z * b + normal.z * down;
  return cellKey(
    side,
    next,
    (to.u.x * cx + to.u.y * cy + to.u.z * cz + side - 1) / 2,
    (to.v.x * cx + to.v.y * cy + to.v.z * cz + side - 1) / 2,
  );
}

/** Builds the sample set of some cells. The order and repetition of the keys do not matter. */
export function latticeSamples(level: number, keys: readonly number[], radius: number): LatticeSamples {
  const side = 1 << level;
  const sorted = sortNumbers(keys).filter((key, i, all) => i === 0 || key !== all[i - 1]);
  const count = sorted.length;
  const face = new Uint8Array(count);
  const x = new Int32Array(count);
  const y = new Int32Array(count);
  const position = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) {
    const key = sorted[i]!;
    const column = Math.floor(key / side);
    face[i] = Math.floor(column / side);
    x[i] = column % side;
    y[i] = key % side;
    const centre = cellCenter({face: face[i]!, level, x: x[i]!, y: y[i]!});
    position[3 * i] = centre.x * radius;
    position[3 * i + 1] = centre.y * radius;
    position[3 * i + 2] = centre.z * radius;
  }
  const windows = FACE_FRAMES.map((_frame, at): FaceWindow | null => {
    let [x0, x1, y0, y1] = [side, -1, side, -1];
    for (let i = 0; i < count; i++) {
      if (face[i] !== at) continue;
      if (x[i]! < x0) x0 = x[i]!;
      if (x[i]! > x1) x1 = x[i]!;
      if (y[i]! < y0) y0 = y[i]!;
      if (y[i]! > y1) y1 = y[i]!;
    }
    if (x1 < 0) return null;
    const width = x1 - x0 + 1;
    const height = y1 - y0 + 1;
    const index = new Int32Array(width * height).fill(-1);
    for (let i = 0; i < count; i++) if (face[i] === at) index[(x[i]! - x0) * height + y[i]! - y0] = i;
    return {face: at, x: x0, y: y0, width, height, index};
  });
  return {level, count, spacing: Math.sqrt((4 * Math.PI) / 6) * radius / side, face, x, y, position, windows};
}

/** The index of a cell's sample, or -1. The cell may lie just past an edge of its face. */
export function sampleIndex(samples: LatticeSamples, face: number, x: number, y: number): number {
  const side = 1 << samples.level;
  if (x < 0 || y < 0 || x >= side || y >= side) {
    const key = foldedKey(side, face, x, y);
    if (key < 0) return -1;
    const column = Math.floor(key / side);
    return sampleIndex(samples, Math.floor(column / side), column % side, key % side);
  }
  const window = samples.windows[face];
  if (window === null || window === undefined) return -1;
  const dx = x - window.x;
  const dy = y - window.y;
  if (dx < 0 || dy < 0 || dx >= window.width || dy >= window.height) return -1;
  return window.index[dx * window.height + dy]!;
}

/** The eight neighbours of every sample, -1 where there is none: `[8 · i + direction]`. */
export function sampleNeighbors(samples: LatticeSamples): Int32Array {
  const neighbors = new Int32Array(8 * samples.count);
  for (let i = 0; i < samples.count; i++) {
    let at = 8 * i;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        neighbors[at++] = sampleIndex(samples, samples.face[i]!, samples.x[i]! + dx, samples.y[i]! + dy);
      }
    }
  }
  return neighbors;
}

/** A set of cells grown by whole rings of neighbours. */
export function withHalo(level: number, keys: readonly number[], rings: number): number[] {
  const side = 1 << level;
  const known = new Set(keys);
  const all = [...keys];
  let ring = all;
  for (let i = 0; i < rings; i++) {
    const next: number[] = [];
    for (const key of ring) {
      const column = Math.floor(key / side);
      const face = Math.floor(column / side);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const neighbor = foldedKey(side, face, (column % side) + dx, (key % side) + dy);
          if (neighbor < 0 || known.has(neighbor)) continue;
          known.add(neighbor);
          next.push(neighbor);
        }
      }
    }
    for (const key of next) all.push(key);
    ring = next;
  }
  return all;
}

/**
 * The smooth value of a field at a position at the planet's radius, inside the given cell.
 *
 * Every sample in reach must be in the set, or two sets that overlap would disagree; that is why
 * refinements carry a halo of `KERNEL_CELLS` rings.
 */
export function interpolate(
  samples: LatticeSamples,
  values: Float64Array,
  face: number,
  cellX: number,
  cellY: number,
  x: number,
  y: number,
  z: number,
): number {
  const {position, spacing, level} = samples;
  const reach = KERNEL_SPACINGS * spacing;
  const scale = 1 / (reach * reach);
  const side = 1 << level;
  const window = samples.windows[face] ?? null;
  const inside =
    cellX >= KERNEL_CELLS && cellY >= KERNEL_CELLS && cellX < side - KERNEL_CELLS && cellY < side - KERNEL_CELLS;
  let sum = 0;
  let weights = 0;
  for (let dx = -KERNEL_CELLS; dx <= KERNEL_CELLS; dx++) {
    for (let dy = -KERNEL_CELLS; dy <= KERNEL_CELLS; dy++) {
      let at: number;
      if (inside && window !== null) {
        const wx = cellX + dx - window.x;
        const wy = cellY + dy - window.y;
        if (wx < 0 || wy < 0 || wx >= window.width || wy >= window.height) continue;
        at = window.index[wx * window.height + wy]!;
      } else {
        at = sampleIndex(samples, face, cellX + dx, cellY + dy);
      }
      if (at < 0) continue;
      const ex = position[3 * at]! - x;
      const ey = position[3 * at + 1]! - y;
      const ez = position[3 * at + 2]! - z;
      const left = 1 - (ex * ex + ey * ey + ez * ez) * scale;
      if (left <= 0) continue;
      const weight = left * left * left;
      sum += weight * values[at]!;
      weights += weight;
    }
  }
  return weights > 0 ? sum / weights : 0;
}
