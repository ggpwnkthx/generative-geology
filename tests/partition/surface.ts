// A smooth analytic test surface: a few waves in 3D, whose exact normal is known in closed form.
//
// It is a function of the direction alone and has no idea where the cube faces are, so any crease
// a test sees along a face diagonal or edge was put there by the code that computed it.
import type {Vec3} from '@planet/core';
import {RADIUS, dot} from './helpers.ts';

type Wave = {readonly amplitude: number; readonly wave: Vec3; readonly phase: number};

/** Heights in metres; wavelengths from about 7,000 km down to 170 km. */
const WAVES: readonly Wave[] = [
  {amplitude: 1500, wave: {x: 3, y: -4, z: 2}, phase: 0.3},
  {amplitude: 900, wave: {x: -17, y: 11, z: 23}, phase: 1.1},
  {amplitude: 400, wave: {x: 61, y: 73, z: -47}, phase: 2.2},
  {amplitude: 150, wave: {x: -131, y: 97, z: 171}, phase: 0.7},
];

export function heightAt(direction: Vec3): number {
  let height = 0;
  for (const {amplitude, wave, phase} of WAVES) height += amplitude * Math.sin(dot(wave, direction) + phase);
  return height;
}

/** The planet-fixed position of the surface along a unit direction. */
export function positionAt(direction: Vec3): Vec3 {
  const radius = RADIUS + heightAt(direction);
  return {x: direction.x * radius, y: direction.y * radius, z: direction.z * radius};
}

/** The exact gradient over the ground, rise over run, tangent to the sphere. */
export function exactGradient(direction: Vec3): Vec3 {
  const sum = {x: 0, y: 0, z: 0};
  for (const {amplitude, wave, phase} of WAVES) {
    const slope = amplitude * Math.cos(dot(wave, direction) + phase);
    sum.x += slope * wave.x;
    sum.y += slope * wave.y;
    sum.z += slope * wave.z;
  }
  const radial = dot(sum, direction);
  const radius = RADIUS + heightAt(direction);
  return {
    x: (sum.x - radial * direction.x) / radius,
    y: (sum.y - radial * direction.y) / radius,
    z: (sum.z - radial * direction.z) / radius,
  };
}

/** The exact unit normal. */
export function exactNormal(direction: Vec3): Vec3 {
  const gradient = exactGradient(direction);
  const normal = {x: direction.x - gradient.x, y: direction.y - gradient.y, z: direction.z - gradient.z};
  const size = Math.hypot(normal.x, normal.y, normal.z);
  return {x: normal.x / size, y: normal.y / size, z: normal.z / size};
}
