// The projection: agreement with values computed elsewhere, equal area, coverage, and the numerical
// check of research note 01.
import {describe, expect, test} from 'bun:test';
import {FACE_FRAMES, faceOf, projectToFace, qscForward, qscInverse, unitVector, type Vec3} from '@planet/core';
import {
  CUBE_CORNERS,
  CUBE_EDGES,
  RADIUS,
  angleBetween,
  bits,
  cross,
  dot,
  randomDirection,
  randomSequence,
  triangleArea,
} from './helpers.ts';
import {DEFINITION_REFERENCE, PROJ_REFERENCE} from './reference.ts';

/**
 * Against exact values, in face coordinates and in direction components: measured 2.2e-16, one
 * rounding. Eight times that leaves room for arguments the table does not hold, and is still far
 * below the 5.7e-14 the ownership rule tolerates.
 */
const EXACT_TOLERANCE = 1.8e-15;

/** Forward after inverse; two such errors plus the inverse's conditioning. Measured 8.9e-16. */
const ROUND_TRIP_TOLERANCE = 4e-15;

function maxDifference(a: Vec3, b: Vec3): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z));
}

describe('against values this code did not produce', () => {
  test('the definition, integrated at 40 digits, gives the same coordinates and directions', () => {
    let forward = 0;
    let inverse = 0;
    for (const [face, x, y, z, u, v] of DEFINITION_REFERENCE) {
      const point = projectToFace({x, y, z}, face);
      forward = Math.max(forward, Math.abs(point.u - u), Math.abs(point.v - v));
      inverse = Math.max(inverse, maxDifference(qscInverse({face, u, v}), unitVector({x, y, z})));
    }
    expect(DEFINITION_REFERENCE.length).toBeGreaterThan(50);
    expect(forward).toBeLessThan(EXACT_TOLERANCE);
    expect(inverse).toBeLessThan(EXACT_TOLERANCE);
  });

  test('PROJ gives the same face, axes and coordinates on all six faces', () => {
    // PROJ goes through longitude, latitude and several arc functions, so its own rounding is in
    // here too. Measured 1.0e-15; 1e-13 is 0.6 µm on the ground.
    const tolerance = 1e-13;
    const seen = new Set<number>();
    for (const [face, longitude, latitude, u, v] of PROJ_REFERENCE) {
      const lambda = (longitude * Math.PI) / 180;
      const phi = (latitude * Math.PI) / 180;
      const direction = {
        x: Math.cos(phi) * Math.cos(lambda),
        y: Math.cos(phi) * Math.sin(lambda),
        z: Math.sin(phi),
      };
      const point = qscForward(direction);
      expect(point.face).toBe(face);
      expect(Math.abs(point.u - u)).toBeLessThan(tolerance);
      expect(Math.abs(point.v - v)).toBeLessThan(tolerance);
      expect(maxDifference(qscInverse({face, u, v}), direction)).toBeLessThan(tolerance);
      seen.add(face);
    }
    expect(seen.size).toBe(6);
  });
});

describe('research note 01, numerical check', () => {
  const LEVEL = 5;
  const SIDE = 2 ** LEVEL;
  const line = (index: number): number => (2 * index) / SIDE - 1;

  /** The outline of a level 5 cell, `segments` great-circle pieces per side. */
  function outline(face: number, x: number, y: number, segments: number): Vec3[] {
    const [u0, u1, v0, v1] = [line(x), line(x + 1), line(y), line(y + 1)];
    const points: Vec3[] = [];
    for (let i = 0; i < segments; i++) points.push(qscInverse({face, u: u0 + ((u1 - u0) * i) / segments, v: v0}));
    for (let i = 0; i < segments; i++) points.push(qscInverse({face, u: u1, v: v0 + ((v1 - v0) * i) / segments}));
    for (let i = 0; i < segments; i++) points.push(qscInverse({face, u: u1 - ((u1 - u0) * i) / segments, v: v1}));
    for (let i = 0; i < segments; i++) points.push(qscInverse({face, u: u0, v: v1 - ((v1 - v0) * i) / segments}));
    return points;
  }

  function polygonArea(face: number, x: number, y: number, segments: number): number {
    const centre = qscInverse({face, u: (line(x) + line(x + 1)) / 2, v: (line(y) + line(y + 1)) / 2});
    const points = outline(face, x, y, segments);
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      area += triangleArea(centre, points[i]!, points[(i + 1) % points.length]!);
    }
    return area;
  }

  test('level 5 cell areas are equal, on all six faces, and add up to the whole sphere', () => {
    // The note has 0.02%, limited by its mesh. A cell here is a polygon of great-circle pieces, and
    // a chord misses an area that falls with the square of its length: 2.0e-4 of a cell at 16
    // pieces per side, 4.9e-5 at 32. That error is a known power, so the two meshes together cancel
    // it (Richardson extrapolation) and leave 1.1e-8, measured; allow ten times that.
    const tolerance = 1e-7;
    const expected = (4 * Math.PI) / (6 * SIDE * SIDE);
    let worst = 0;
    let total = 0;
    for (let face = 0; face < 6; face++) {
      for (let y = 0; y < SIDE; y++) {
        for (let x = 0; x < SIDE; x++) {
          const coarse = polygonArea(face, x, y, 16);
          const fine = polygonArea(face, x, y, 32);
          worst = Math.max(worst, Math.abs((4 * fine - coarse) / 3 / expected - 1));
          total += coarse;
        }
      }
    }
    expect(worst).toBeLessThan(tolerance);
    // Neighbouring cells share their chords, so what one polygon misses the next one gains: the
    // sum is exact up to rounding, whatever the mesh.
    expect(Math.abs(total / (4 * Math.PI) - 1)).toBeLessThan(1e-11);
  });

  test('the round trip is far below a micrometre', () => {
    const random = randomSequence(1);
    let worstPoint = 0;
    let worstGround = 0;
    for (let i = 0; i < 60_000; i++) {
      const point = {face: i % 6, u: 2 * random() - 1, v: 2 * random() - 1};
      const direction = qscInverse(point);
      const back = projectToFace(direction, point.face);
      worstPoint = Math.max(worstPoint, Math.abs(back.u - point.u), Math.abs(back.v - point.v));

      const start = randomDirection(random);
      worstGround = Math.max(worstGround, angleBetween(start, qscInverse(qscForward(start))) * RADIUS);
    }
    expect(worstPoint).toBeLessThan(ROUND_TRIP_TOLERANCE);
    // The note asks for 1 µm; the position of a point on the planet is itself rounded to 1 nm.
    expect(worstGround).toBeLessThan(2e-8);
  });

  test('the shared edge of the front and right faces matches exactly', () => {
    // The note has 0.01 mm for PROJ. Here the two sides are built to give the same bits.
    for (let i = 0; i <= 1000; i++) {
      const v = i / 500 - 1;
      expect(bits(qscInverse({face: 0, u: 1, v}))).toBe(bits(qscInverse({face: 1, u: -1, v})));
    }
  });

  test('level 5 cell sides run from 234 to 355 km', () => {
    let shortest = Infinity;
    let longest = 0;
    for (let y = 0; y <= SIDE; y++) {
      for (let x = 0; x < SIDE; x++) {
        const a = qscInverse({face: 0, u: line(x), v: line(y)});
        const b = qscInverse({face: 0, u: line(x + 1), v: line(y)});
        const kilometres = (angleBetween(a, b) * RADIUS) / 1000;
        shortest = Math.min(shortest, kilometres);
        longest = Math.max(longest, kilometres);
      }
    }
    // The note rounds to whole kilometres.
    expect(Math.round(shortest)).toBe(234);
    expect(Math.round(longest)).toBe(355);
  });

  test('a grid line turns by about 25° where it crosses a face diagonal', () => {
    const step = 1e-6;
    let largest = 0;
    for (let i = 1; i < 20; i++) {
      const at = i / 20;
      const here = qscInverse({face: 0, u: at, v: at});
      const before = qscInverse({face: 0, u: at - step, v: at});
      const after = qscInverse({face: 0, u: at + step, v: at});
      const turn = angleBetween(
        {x: here.x - before.x, y: here.y - before.y, z: here.z - before.z},
        {x: after.x - here.x, y: after.y - here.y, z: after.z - here.z},
      );
      largest = Math.max(largest, (turn * 180) / Math.PI);
    }
    expect(largest).toBeGreaterThan(20);
    expect(largest).toBeLessThan(30);
  });
});

describe('face scaling', () => {
  test('a face is a square of area 4 over a sixth of the sphere: the 6/π of the note', () => {
    // Differential area at a point off the diagonals, where the map is smooth: du dv over solid angle.
    const step = 1e-4;
    const corner = (du: number, dv: number): Vec3 => qscInverse({face: 0, u: 0.5 + du, v: 0.2 + dv});
    const solid =
      triangleArea(corner(-step, -step), corner(step, -step), corner(step, step)) +
      triangleArea(corner(-step, -step), corner(step, step), corner(-step, step));
    // Second order in the step, plus rounding in an area of 1e-8.
    expect(Math.abs((4 * step * step) / solid - 6 / Math.PI)).toBeLessThan(1e-6);
  });

  test('u and v of ±1 are the cube edges, not lines short of them', () => {
    for (let face = 0; face < 6; face++) {
      const frame = FACE_FRAMES[face]!;
      for (let i = 0; i <= 64; i++) {
        const other = i / 32 - 1;
        for (const sign of [-1, 1]) {
          const onU = qscInverse({face, u: sign, v: other});
          expect(dot(onU, frame.u) * sign).toBe(dot(onU, frame.normal));
          const onV = qscInverse({face, u: other, v: sign});
          expect(dot(onV, frame.v) * sign).toBe(dot(onV, frame.normal));
        }
      }
    }
  });

  test('every direction is on a face, inside its square, and the face gives it back', () => {
    const random = randomSequence(2);
    const counts = [0, 0, 0, 0, 0, 0];
    const samples = 60_000;
    for (let i = 0; i < samples; i++) {
      const direction = randomDirection(random);
      const point = qscForward(direction);
      expect(Math.abs(point.u) <= 1 && Math.abs(point.v) <= 1).toBe(true);
      expect(maxDifference(qscInverse(point), direction)).toBeLessThan(ROUND_TRIP_TOLERANCE);
      counts[point.face]!++;
    }
    // Each face holds a sixth. Five standard deviations of a binomial count is 457.
    for (const count of counts) expect(Math.abs(count - samples / 6)).toBeLessThan(457);
  });
});

describe('frames, edges and corners', () => {
  test('all six faces are right-handed', () => {
    for (const {normal, u, v} of FACE_FRAMES) expect(dot(cross(u, v), normal)).toBe(1);
  });

  test('the cube has twelve edges and eight corners, each corner on three faces', () => {
    expect(CUBE_EDGES.length).toBe(12);
    expect(CUBE_CORNERS.length).toBe(8);
    for (const corner of CUBE_CORNERS) expect(corner.faces.length).toBe(3);
  });

  test('equal components project to exactly 1, and ties go to the lowest face', () => {
    for (const {faces, along} of CUBE_EDGES) {
      const [a, b] = [FACE_FRAMES[faces[0]]!.normal, FACE_FRAMES[faces[1]]!.normal];
      for (const offset of [-0.9, -0.3, 0, 0.123456789, 0.7]) {
        for (const size of [1, 0.6, RADIUS]) {
          const direction = {
            x: (a.x + b.x + along.x * offset) * size,
            y: (a.y + b.y + along.y * offset) * size,
            z: (a.z + b.z + along.z * offset) * size,
          };
          expect(faceOf(direction)).toBe(faces[0]);
          for (const face of faces) {
            const point = projectToFace(direction, face);
            expect(Math.max(Math.abs(point.u), Math.abs(point.v))).toBe(1);
          }
        }
      }
    }
    for (const {signs, faces} of CUBE_CORNERS) {
      expect(faceOf(signs)).toBe(Math.min(...faces));
      for (const face of faces) {
        const point = projectToFace(signs, face);
        expect(Math.abs(point.u)).toBe(1);
        expect(1 - Math.abs(point.v)).toBeLessThan(EXACT_TOLERANCE);
      }
    }
  });

  test('coordinates run on past an edge without a jump', () => {
    const inside = projectToFace({x: 1, y: 1 - 1e-9, z: 0.4}, 0);
    const outside = projectToFace({x: 1, y: 1 + 1e-9, z: 0.4}, 0);
    expect(inside.u).toBeLessThan(1);
    expect(outside.u).toBeGreaterThan(1);
    expect(outside.u - inside.u).toBeLessThan(4e-9);
    expect(Math.abs(outside.v - inside.v)).toBeLessThan(4e-9);
  });
});

describe('inputs', () => {
  test('directions are unit vectors and never carry a negative zero', () => {
    const random = randomSequence(3);
    for (let i = 0; i < 6_000; i++) {
      const d = qscInverse({face: i % 6, u: 2 * random() - 1, v: 2 * random() - 1});
      expect(Math.abs(Math.hypot(d.x, d.y, d.z) - 1)).toBeLessThan(1e-15);
    }
    for (let face = 0; face < 6; face++) {
      for (const u of [-1, -0.5, -0, 0, 0.5, 1]) {
        for (const v of [-1, -0.5, -0, 0, 0.5, 1]) {
          const d = qscInverse({face, u, v});
          expect(bits(d)).not.toContain('-0 ');
          expect(bits(d).endsWith('-0')).toBe(false);
          const back = projectToFace(d, face);
          expect(Object.is(back.u, -0) || Object.is(back.v, -0)).toBe(false);
        }
      }
    }
  });

  test('the face centre is exact, and points beside it keep their relative precision', () => {
    expect(qscForward({x: 5, y: 0, z: -0})).toEqual({face: 0, u: 0, v: 0});
    expect(qscInverse({face: 5, u: 0, v: -0})).toEqual({x: 0, y: 0, z: -1});
    for (const u of [1e-3, 1e-8, 1e-15, 1e-100]) {
      const back = qscForward(qscInverse({face: 2, u, v: u / 3}));
      expect(Math.abs(back.u / u - 1)).toBeLessThan(ROUND_TRIP_TOLERANCE);
      expect(Math.abs(back.v / (u / 3) - 1)).toBeLessThan(ROUND_TRIP_TOLERANCE);
    }
    expect(qscForward({x: 1, y: 1e-160, z: 1e-170})).toEqual({face: 0, u: 0, v: 0});
  });

  test('refuses what is not a direction or not on a face', () => {
    for (const bad of [
      {x: 0, y: 0, z: 0},
      {x: NaN, y: 0, z: 1},
      {x: Infinity, y: 0, z: 0},
      {x: 1e200, y: 0, z: 0},
      {x: 1e-200, y: 0, z: 0},
    ]) {
      expect(() => qscForward(bad)).toThrow(RangeError);
    }
    expect(() => projectToFace({x: -1, y: 0, z: 0}, 0)).toThrow(RangeError);
    expect(() => projectToFace({x: 1, y: 0, z: 0}, 6)).toThrow(RangeError);
    for (const point of [
      {face: -1, u: 0, v: 0},
      {face: 6, u: 0, v: 0},
      {face: 0.5, u: 0, v: 0},
      {face: 0, u: 1.0000001, v: 0},
      {face: 0, u: 0, v: NaN},
    ]) {
      expect(() => qscInverse(point)).toThrow(RangeError);
    }
  });
});
