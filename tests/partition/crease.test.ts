// A smooth surface must look smooth across face diagonals and face edges, where the projection's
// derivative jumps.
//
// The surface is known in closed form, so the test does not have to guess what "smooth" looks
// like: normals, slopes and flow directions are compared with the exact ones on, and just beside,
// every diagonal and every edge, and the error allowed there is the error allowed anywhere. The last
// tests are controls: the same surface differentiated in face coordinates does crease, and by far
// more than these tolerances, so the test would notice.
import {describe, expect, test} from 'bun:test';
import {
  cellCenter,
  cellNeighbor,
  flowDirection,
  qscInverse,
  surfaceNormal,
  surfaceSlope,
  tangentStencil,
  type EdgeDirection,
  type FacePoint,
  type Vec3,
} from '@planet/core';
import {RADIUS, angleBetween} from './helpers.ts';
import {exactGradient, exactNormal, heightAt, positionAt} from './surface.ts';

/** The stencil step in radians: 6.4 m on the ground. */
const STEP = 1e-6;

/**
 * Radians. Positions are rounded to about 1e-9 m and the stencil is 12.7 m across, which allows a
 * few 1e-10; the stencil's own truncation, step² times the surface's third derivative, is below
 * 1e-10 for these waves. The controls at the end crease by more than 1e-4.
 */
const TOLERANCE = 1e-9;

function normalAt(direction: Vec3): Vec3 {
  const [east, north, west, south] = tangentStencil(direction, STEP);
  return surfaceNormal(positionAt(east), positionAt(north), positionAt(west), positionAt(south));
}

type Crossing = {readonly on: Vec3; readonly before: Vec3; readonly after: Vec3};

/** A diagonal is crossed along u; `side` picks one of the two diagonals. */
function diagonalPoint(face: number, at: number, side: 1 | -1, offset: number): FacePoint {
  return {face, u: at + offset, v: at * side};
}

/** Points on both diagonals of every face, with one point `offset` to either side. */
function diagonals(offset: number): Crossing[] {
  const crossings: Crossing[] = [];
  for (let face = 0; face < 6; face++) {
    for (const side of [1, -1] as const) {
      for (let i = -9; i <= 9; i++) {
        const point = (shift: number): Vec3 => qscInverse(diagonalPoint(face, i / 10, side, shift));
        crossings.push({on: point(0), before: point(-offset), after: point(offset)});
      }
    }
  }
  return crossings;
}

/** Points on every face edge, with one point `offset` inside and its mirror image outside. */
function edges(offset: number): Crossing[] {
  const crossings: Crossing[] = [];
  for (let face = 0; face < 6; face++) {
    for (let i = -10; i <= 10; i++) {
      const along = i / 10;
      for (const sign of [1, -1]) {
        for (const onU of [true, false]) {
          const point = (shift: number): Vec3 =>
            qscInverse({face, u: onU ? sign * (1 - shift) : along, v: onU ? along : sign * (1 - shift)});
          const on = point(0);
          const before = point(offset);
          const after = {x: 2 * on.x - before.x, y: 2 * on.y - before.y, z: 2 * on.z - before.z};
          const size = Math.hypot(after.x, after.y, after.z);
          crossings.push({on, before, after: {x: after.x / size, y: after.y / size, z: after.z / size}});
        }
      }
    }
  }
  return crossings;
}

for (const [name, crossingsAt] of [
  ['face diagonals', diagonals],
  ['face edges', edges],
] as const) {
  describe(`across ${name}`, () => {
    test('normals, slopes and flow directions match the exact surface', () => {
      let normalError = 0;
      let slopeError = 0;
      let flowError = 0;
      // On the line, a metre or so beside it (inside one stencil), and well clear of it.
      for (const offset of [2e-7, 1e-5]) {
        for (const crossing of crossingsAt(offset)) {
          for (const direction of [crossing.on, crossing.before, crossing.after]) {
            const normal = normalAt(direction);
            const gradient = exactGradient(direction);
            const slope = Math.hypot(gradient.x, gradient.y, gradient.z);
            normalError = Math.max(normalError, angleBetween(normal, exactNormal(direction)));
            slopeError = Math.max(slopeError, Math.abs(surfaceSlope(normal, direction) - slope));
            const flow = flowDirection(normal, direction)!;
            // An error in the normal turns the flow by that much over the slope.
            const turn = angleBetween(flow, {x: -gradient.x, y: -gradient.y, z: -gradient.z});
            flowError = Math.max(flowError, turn * slope);
          }
        }
      }
      expect(normalError).toBeLessThan(TOLERANCE);
      expect(slopeError).toBeLessThan(TOLERANCE);
      expect(flowError).toBeLessThan(TOLERANCE);
    });

    test('the change from one side to the other is the curvature, not a jump', () => {
      for (const {before, after} of crossingsAt(1e-7)) {
        const change = angleBetween(normalAt(before), normalAt(after));
        const exact = angleBetween(exactNormal(before), exactNormal(after));
        expect(Math.abs(change - exact)).toBeLessThan(2 * TOLERANCE);
      }
    });
  });
}

describe('from grid neighbours', () => {
  test('a mesh built on level 23 cells shades smoothly across diagonals and edges', () => {
    // Level 23 is the 1.1 m quad of the finest render patch. The four neighbours of a sample bend
    // at a diagonal and at an edge, so the chords are not centred on it, and the normal is off by
    // up to half a quad of curvature. These waves bend by at most 3.4e-7 radians per metre, so a
    // 1.1 m quad allows 2e-7, and positions rounded to 1e-9 m over 2 m add 1e-9. Measured 1.1e-7.
    const level = 23;
    const last = 2 ** level - 1;
    const middle = 2 ** (level - 1);
    const cells: [number, number][] = [
      [middle + 1000, middle + 1000],
      [middle + 1001, middle + 1000],
      [middle - 2_000_000, middle + 1_999_999],
      [1_234_567, 1_234_567],
      [last, 5_000_000],
      [0, 3_000_000],
      [4_000_000, last],
      [7_654_321, 0],
      [last, last],
      [0, 0],
    ];
    let worst = 0;
    for (let face = 0; face < 6; face++) {
      for (const [x, y] of cells) {
        const id = {face, level, x, y};
        const at = (direction: EdgeDirection): Vec3 => {
          const neighbor = cellNeighbor(id, direction);
          if (neighbor.kind === 'missing') throw new Error('a side always has a neighbour');
          return positionAt(cellCenter(neighbor.id));
        };
        const normal = surfaceNormal(at('e'), at('n'), at('w'), at('s'));
        worst = Math.max(worst, angleBetween(normal, exactNormal(cellCenter(id))));
      }
    }
    expect(worst).toBeLessThan(2.5e-7);
  });
});

describe('controls: face-coordinate derivatives do crease', () => {
  /** The slope someone would get by treating u and v as distances on the ground. */
  function rawSlope(point: FacePoint): number {
    const step = 1e-6;
    const metres = RADIUS * Math.sqrt(Math.PI / 6);
    const at = (du: number, dv: number): number => heightAt(qscInverse({...point, u: point.u + du, v: point.v + dv}));
    return Math.hypot((at(step, 0) - at(-step, 0)) / (2 * step * metres), (at(0, step) - at(0, -step)) / (2 * step * metres));
  }

  test('across a diagonal the raw slope jumps by a hundred thousand tolerances and more', () => {
    const jumps: number[] = [];
    for (let face = 0; face < 6; face++) {
      for (let i = 1; i <= 9; i++) {
        // Far enough apart that neither stencil straddles the diagonal, and no further.
        const before = rawSlope(diagonalPoint(face, i / 10, 1, -3e-6));
        const after = rawSlope(diagonalPoint(face, i / 10, 1, 3e-6));
        jumps.push(Math.abs(after - before));
      }
    }
    expect(Math.max(...jumps)).toBeGreaterThan(1e5 * TOLERANCE);
  });

  test('across an edge it jumps too', () => {
    let largest = 0;
    for (let i = -9; i <= 9; i++) {
      const v = i / 10;
      largest = Math.max(
        largest,
        Math.abs(rawSlope({face: 0, u: 1 - 3e-6, v}) - rawSlope({face: 1, u: -1 + 3e-6, v})),
      );
    }
    expect(largest).toBeGreaterThan(1e5 * TOLERANCE);
  });
});
