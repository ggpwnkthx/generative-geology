// Normals, slopes and flow directions on shapes whose answer is known without computing it.
import {describe, expect, test} from 'bun:test';
import {
  FLAT_SLOPE,
  flowDirection,
  scaleVector,
  surfaceGradient,
  surfaceNormal,
  surfaceSlope,
  tangentFrame,
  tangentStencil,
  unitVector,
  type Vec3,
} from '@planet/core';
import {RADIUS, angleBetween, cross, dot, randomDirection, randomSequence} from './helpers.ts';

/** A few roundings of numbers near 1. */
const ROUNDING = 1e-15;

const POLES: readonly Vec3[] = [
  {x: 0, y: 0, z: 1},
  {x: 0, y: 0, z: -1},
];

describe('tangent frames', () => {
  test('are orthonormal, right-handed and defined everywhere, poles included', () => {
    const random = randomSequence(50);
    for (const direction of [...POLES, ...Array.from({length: 3_000}, () => randomDirection(random))]) {
      const {a, b, up} = tangentFrame(direction);
      expect(angleBetween(up, direction)).toBeLessThan(ROUNDING);
      expect(Math.abs(dot(a, b))).toBeLessThan(ROUNDING);
      expect(Math.abs(dot(a, up))).toBeLessThan(ROUNDING);
      expect(Math.abs(dot(b, up))).toBeLessThan(ROUNDING);
      expect(angleBetween(cross(a, b), up)).toBeLessThan(ROUNDING);
    }
  });

  test('point east and north away from the poles', () => {
    const {a, b} = tangentFrame({x: 1, y: 0, z: 0});
    expect(a).toEqual({x: 0, y: 1, z: 0});
    expect(b).toEqual({x: 0, y: 0, z: 1});
  });

  test('a stencil is four unit directions, the asked-for step away, opposite in pairs', () => {
    const random = randomSequence(51);
    for (const direction of [...POLES, ...Array.from({length: 500}, () => randomDirection(random))]) {
      const stencil = tangentStencil(direction, 1e-3);
      for (const point of stencil) {
        expect(Math.abs(angleBetween(point, direction) - Math.atan(1e-3))).toBeLessThan(ROUNDING);
      }
      expect(Math.abs(angleBetween(stencil[0], stencil[2]) - 2 * Math.atan(1e-3))).toBeLessThan(ROUNDING);
    }
    for (const step of [0, -1, NaN, 1.5]) {
      expect(() => tangentStencil({x: 1, y: 0, z: 0}, step)).toThrow(RangeError);
    }
  });
});

describe('normals, slopes and flow', () => {
  test('a bare sphere is flat everywhere: its normal is up, and nothing flows', () => {
    const random = randomSequence(52);
    for (const direction of [...POLES, ...Array.from({length: 1_000}, () => randomDirection(random))]) {
      const [e, n, w, s] = tangentStencil(direction, 1e-5).map(point => scaleVector(point, RADIUS));
      const normal = surfaceNormal(e!, n!, w!, s!);
      // Positions rounded to 1e-9 m over 127 m.
      expect(angleBetween(normal, direction)).toBeLessThan(5e-11);
      expect(surfaceSlope(normal, direction)).toBeLessThan(5e-11);
      expect(flowDirection(normal, direction)).toBeNull();
    }
  });

  test('a tilted plane has the slope and the downhill it was tilted by', () => {
    const random = randomSequence(53);
    for (let i = 0; i < 500; i++) {
      const up = randomDirection(random);
      const {a, b} = tangentFrame(up);
      const heading = 2 * Math.PI * random();
      const downhill = {
        x: a.x * Math.cos(heading) + b.x * Math.sin(heading),
        y: a.y * Math.cos(heading) + b.y * Math.sin(heading),
        z: a.z * Math.cos(heading) + b.z * Math.sin(heading),
      };
      const slope = 10 ** (3 * random() - 2);
      const normal = unitVector({
        x: up.x + downhill.x * slope,
        y: up.y + downhill.y * slope,
        z: up.z + downhill.z * slope,
      });
      // Relative: rounding near 1 divided by slopes down to 0.01.
      expect(Math.abs(surfaceSlope(normal, up) / slope - 1)).toBeLessThan(1e-13);
      const flow = flowDirection(normal, scaleVector(up, RADIUS))!;
      expect(angleBetween(flow, downhill)).toBeLessThan(1e-13);
      expect(Math.abs(dot(flow, up))).toBeLessThan(1e-13);
      const gradient = surfaceGradient(normal, up);
      expect(dot(gradient, downhill)).toBeLessThan(0);
    }
  });

  test('flat is a stated slope, on both sides of it', () => {
    const up = {x: 0, y: 0, z: 1};
    const tilted = (slope: number): Vec3 => unitVector({x: slope, y: 0, z: 1});
    expect(flowDirection(tilted(FLAT_SLOPE * 0.5), up)).toBeNull();
    expect(flowDirection(tilted(FLAT_SLOPE * 2), up)).toEqual({x: 1, y: 0, z: 0});
  });

  test('refuses surfaces and vectors that have no answer', () => {
    const up = {x: 0, y: 0, z: 1};
    expect(() => surfaceGradient({x: 1, y: 0, z: 0}, up)).toThrow(RangeError);
    expect(() => surfaceSlope({x: 0, y: 0, z: -1}, up)).toThrow(RangeError);
    expect(() => surfaceNormal(up, up, up, up)).toThrow(RangeError);
    expect(() => unitVector({x: 0, y: 0, z: 0})).toThrow(RangeError);
    expect(() => unitVector({x: NaN, y: 0, z: 0})).toThrow(RangeError);
    expect(() => unitVector({x: Infinity, y: 0, z: 0})).toThrow(RangeError);
  });
});
