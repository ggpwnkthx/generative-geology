// The inside of a brick as triangles: the walls of caves and of what has been dug.
//
// A plain surface through density 1/2 (surface nets): one vertex in every cube of eight voxel centres
// that holds both rock and open space, at the mean of the crossings on its sides, and one quad for
// each pair of neighbouring voxels that differ. It needs the brick's own voxels and the first two layers
// of the bricks beyond its high sides, so two bricks meet without a gap and nothing is drawn twice.
//
// The ground itself is the patches' to draw. A triangle that is only the ground seen again is left out,
// except around an opening, where the patch is open and the brick closes the rest of the quad. The two
// surfaces overlap there and are not stitched: that, and clipping them properly, is sprint 20's.
import {brickOrigin, type BrickId, type BrickProduct, type BrickSize, type Vec3} from '@planet/core';
import {wallColor} from './colors.ts';
import type {Geometry} from './patch-geometry.ts';

/** A brick of the block: its product, or undefined where there is none. */
export type BrickLookup = (di: 0 | 1, dj: 0 | 1, dk: 0 | 1) => BrickProduct | undefined;

/** Whether the wall at a planet-fixed position is drawn, and not left to the patch above it. */
export type WallTest = (position: Vec3) => boolean;

const SOLID = 0.5;

/** Layers taken from the bricks beyond: the cubes around a pair of voxels reach that far. */
const BEYOND = 2;

export function brickGeometry(id: BrickId, size: BrickSize, lookup: BrickLookup, drawsWall: WallTest): Geometry {
  const n = size.brickVoxels;
  const side = n + BEYOND;
  const anchor = brickOrigin(id, size);
  // NaN where there is no brick: no wall is guessed there. None is missed either, since the service
  // names bricks a little beyond every cave, and a dig changes those a little beyond its wall.
  const density = new Float64Array(side ** 3).fill(NaN);
  const material = new Uint8Array(side ** 3);
  const fluid = new Uint8Array(side ** 3);
  for (const dk of [0, 1] as const) {
    for (const dj of [0, 1] as const) {
      for (const di of [0, 1] as const) {
        const brick = lookup(di, dj, dk);
        if (brick === undefined || brick.density === null || brick.material === null || brick.fluid === null) continue;
        const count = (step: 0 | 1): number => (step === 1 ? BEYOND : n);
        for (let c = 0; c < count(dk); c++) {
          for (let b = 0; b < count(dj); b++) {
            for (let a = 0; a < count(di); a++) {
              const from = (c * n + b) * n + a;
              const to = ((c + dk * n) * side + b + dj * n) * side + a + di * n;
              density[to] = brick.density[from]!;
              material[to] = brick.material[from]!;
              fluid[to] = brick.fluid[from]!;
            }
          }
        }
      }
    }
  }

  const steps = [1, side, side * side] as const;
  const corners = Array.from({length: 8}, (_unused, corner) => (corner & 1) + ((corner >> 1) & 1) * side + (corner >> 2) * side * side);
  const vertexOf = new Map<number, number>();
  const positions: number[] = [];
  const colors: number[] = [];

  /** The vertex of the cube whose lowest voxel this is, or -1 when a corner of it is unknown. */
  const vertex = (cube: number): number => {
    const known = vertexOf.get(cube);
    if (known !== undefined) return known;
    const sum = [0, 0, 0];
    let crossings = 0;
    let [rock, wet] = [0, 0];
    const values = corners.map(corner => density[cube + corner]!);
    for (let corner = 0; corner < 8; corner++) {
      const at = cube + corners[corner]!;
      const value = values[corner]!;
      if (value >= SOLID) rock = Math.max(rock, material[at]!);
      else wet = Math.max(wet, fluid[at]!);
      for (let axis = 0; axis < 3; axis++) {
        if (((corner >> axis) & 1) === 1) continue;
        const next = values[corner + (1 << axis)]!;
        if (value >= SOLID === next >= SOLID) continue;
        const share = (SOLID - value) / (next - value);
        for (let other = 0; other < 3; other++) sum[other]! += other === axis ? share : (corner >> other) & 1;
        crossings++;
      }
    }
    let index = -1;
    if (!values.some(Number.isNaN) && crossings > 0) {
      index = positions.length / 3;
      const low = [cube % side, Math.floor(cube / side) % side, Math.floor(cube / (side * side))];
      // A voxel's value is the one at its centre.
      for (let axis = 0; axis < 3; axis++) positions.push((low[axis]! + sum[axis]! / crossings + 0.5) * size.voxelMeters);
      colors.push(...wallColor(rock, wet));
    }
    vertexOf.set(cube, index);
    return index;
  };

  const place = (index: number): Vec3 => ({
    x: anchor.x + positions[index * 3]!,
    y: anchor.y + positions[index * 3 + 1]!,
    z: anchor.z + positions[index * 3 + 2]!,
  });
  const kept = new Map<number, boolean>();
  const isDrawn = (index: number): boolean => {
    let answer = kept.get(index);
    if (answer === undefined) kept.set(index, (answer = drawsWall(place(index))));
    return answer;
  };

  const indices: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const [across, up] = [(axis + 1) % 3, (axis + 2) % 3];
    const at = [0, 0, 0];
    // Every pair belongs to one brick: here to the one whose layers 1 to n it lies in, across its axis.
    for (at[up] = 1; at[up]! <= n; at[up]!++) {
      for (at[across] = 1; at[across]! <= n; at[across]!++) {
        for (at[axis] = 0; at[axis]! < n; at[axis]!++) {
          const voxel = at[0]! + at[1]! * side + at[2]! * side * side;
          const [low, high] = [density[voxel]!, density[voxel + steps[axis]!]!];
          if (Number.isNaN(low) || Number.isNaN(high) || low >= SOLID === high >= SOLID) continue;
          const quad = [
            vertex(voxel - steps[across]! - steps[up]!),
            vertex(voxel - steps[up]!),
            vertex(voxel),
            vertex(voxel - steps[across]!),
          ] as const;
          if (quad.some(index => index < 0) || !quad.some(isDrawn)) continue;
          const [a, b, c, d] = quad;
          // Facing the open side.
          if (low >= SOLID) indices.push(a, b, c, a, c, d);
          else indices.push(a, c, b, a, d, c);
        }
      }
    }
  }
  return {anchor, positions: new Float32Array(positions), colors: new Float32Array(colors), indices: new Uint32Array(indices)};
}
