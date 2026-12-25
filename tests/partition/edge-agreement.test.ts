// A point on a shared edge or corner, reached from each face that meets there, is the same point
// and lands in the same cell with the same ID — on all twelve edges and all eight corners, at every
// level, and for points a few ulps to either side.
import {describe, expect, test} from 'bun:test';
import {
  FACE_FRAMES,
  MAX_PATCH_LEVEL,
  cellAt,
  packPatchId,
  patchIdToString,
  projectToFace,
  qscInverse,
  type FacePoint,
  type Vec3,
} from '@planet/core';
import {CUBE_CORNERS, CUBE_EDGES, bits, dot, randomSequence, stepUlps, type CubeEdge} from './helpers.ts';

const LEVELS = Array.from({length: MAX_PATCH_LEVEL + 1}, (_unused, level) => level);

/** The point of an edge at `share` in [-1, 1] along it, in one face's own coordinates. */
function onEdge(edge: CubeEdge, face: number, share: number): FacePoint {
  const other = edge.faces[0] === face ? edge.faces[1] : edge.faces[0];
  const frame = FACE_FRAMES[face]!;
  const towards = FACE_FRAMES[other]!.normal;
  return {
    face,
    u: dot(towards, frame.u) + dot(edge.along, frame.u) * share,
    v: dot(towards, frame.v) + dot(edge.along, frame.v) * share,
  };
}

/** Positions along an edge: every level 6 grid line, and points on no grid line. */
function shares(seed: number): number[] {
  const random = randomSequence(seed);
  return [
    ...Array.from({length: 129}, (_unused, index) => index / 64 - 1),
    ...Array.from({length: 100}, () => 2 * random() - 1),
  ];
}

/** A direction with each component moved by up to `ulps`, in every combination of signs. */
function nudged(v: Vec3, ulps: number): Vec3[] {
  const steps = [-ulps, 0, ulps];
  return steps.flatMap(x =>
    steps.flatMap(y => steps.map(z => ({x: stepUlps(v.x, x), y: stepUlps(v.y, y), z: stepUlps(v.z, z)}))),
  );
}

describe('the twelve edges', () => {
  for (const [index, edge] of CUBE_EDGES.entries()) {
    const [low, high] = edge.faces;

    test(`faces ${low} and ${high} return the same bits and the same owner`, () => {
      for (const share of shares(index)) {
        const fromLow = qscInverse(onEdge(edge, low, share));
        const fromHigh = qscInverse(onEdge(edge, high, share));
        expect(bits(fromHigh)).toBe(bits(fromLow));
        for (const level of LEVELS) {
          const owner = cellAt(fromLow, level);
          // The lowest-numbered face; at the two ends a third face meets the edge.
          expect(owner.face).toBeLessThanOrEqual(low);
          if (Math.abs(share) !== 1) expect(owner.face).toBe(low);
          expect(packPatchId(cellAt(fromHigh, level))).toBe(packPatchId(owner));
        }
      }
    });

    test(`a round trip through face ${low} or ${high} does not change the owner`, () => {
      // Forward onto each face and back gives points that differ in their last bits, which is how
      // two pieces of code really arrive at one boundary point.
      for (const share of shares(index + 100)) {
        const start = qscInverse(onEdge(edge, low, share));
        const expected = LEVELS.map(level => patchIdToString(cellAt(start, level)));
        for (const face of edge.faces) {
          const {u, v} = projectToFace(start, face);
          // Rounding may leave a coordinate a hair past ±1, where the inverse is not defined.
          const again = qscInverse({
            face,
            u: Math.min(1, Math.max(-1, u)),
            v: Math.min(1, Math.max(-1, v)),
          });
          expect(LEVELS.map(level => patchIdToString(cellAt(again, level)))).toEqual(expected);
        }
      }
    });

    test(`a few ulps to either side of the edge of faces ${low} and ${high} change nothing`, () => {
      // Sixteen ulps is more than any path through this package accumulates, and well inside what
      // the ownership tolerance allows.
      for (const share of [-0.75, -0.5, -0.015625, 0, 0.25, 0.984375, 0.3331]) {
        const point = qscInverse(onEdge(edge, low, share));
        for (const level of [0, 1, 7, 17, 23]) {
          const owner = cellAt(point, level);
          for (const ulps of [1, 2, 16]) {
            for (const near of nudged(point, ulps)) expect(cellAt(near, level)).toEqual(owner);
          }
        }
      }
    });

    test(`a millimetre to either side is on face ${low} and on face ${high}`, () => {
      const offset = 1e-3 / 6_371_000;
      for (const share of [-0.6, 0, 0.35]) {
        const point = qscInverse(onEdge(edge, low, share));
        const [a, b] = [FACE_FRAMES[low]!.normal, FACE_FRAMES[high]!.normal];
        const towards = (sign: number): Vec3 => ({
          x: point.x + (a.x - b.x) * sign * offset,
          y: point.y + (a.y - b.y) * sign * offset,
          z: point.z + (a.z - b.z) * sign * offset,
        });
        expect(cellAt(towards(1), 17).face).toBe(low);
        expect(cellAt(towards(-1), 17).face).toBe(high);
      }
    });
  }
});

describe('the eight corners', () => {
  for (const {signs, faces} of CUBE_CORNERS) {
    test(`faces ${faces.join(', ')} return the same bits and the same owner`, () => {
      const points = faces.map(face => {
        const frame = FACE_FRAMES[face]!;
        return qscInverse({face, u: dot(frame.u, signs), v: dot(frame.v, signs)});
      });
      const size = 1 / Math.sqrt(3);
      expect(new Set(points.map(bits)).size).toBe(1);
      expect(Math.abs(points[0]!.x * signs.x - size)).toBeLessThan(2e-16);

      const lowest = Math.min(...faces);
      const frame = FACE_FRAMES[lowest]!;
      for (const level of LEVELS) {
        const last = 2 ** level - 1;
        const expected = {
          face: lowest,
          level,
          x: dot(frame.u, signs) > 0 ? last : 0,
          y: dot(frame.v, signs) > 0 ? last : 0,
        };
        expect(cellAt(points[0]!, level)).toEqual(expected);
        expect(cellAt(signs, level)).toEqual(expected);
        for (const ulps of [1, 16]) {
          for (const near of nudged(points[0]!, ulps)) expect(cellAt(near, level)).toEqual(expected);
        }
      }
    });
  }
});
