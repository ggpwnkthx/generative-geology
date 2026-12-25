// A patch as triangles, in its own place on the planet.
//
// Vertices are float32 and measured from the patch's anchor, a planet-fixed position in doubles near
// its middle. The view draws a mesh at its anchor less the camera, taken in doubles, so what reaches
// the graphics card is relative to the camera and as exact near it as a float can be.
//
// Where a coarser patch lies beyond an edge, the edge is drawn exactly as that one draws it: every
// other vertex is the coarser patch's own, from `coarserEdges`, and the ones between are halfway
// along the straight side of its quad.
import {cellCenter, cellPoint, scaleVector, type EdgeDirection, type PatchProduct, type Vec3} from '@planet/core';
import {groundColor} from './colors.ts';
import type {Corner, PlannedPatch} from './plan.ts';

export type Geometry = {
  /** The planet-fixed position, in metres, that the vertices are measured from. */
  readonly anchor: Vec3;
  /** Three per vertex, planet-fixed axes, metres. */
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
};

/** The sample a corner is at, as shares of the patch's side, and an edge that holds it. */
const CORNERS: Readonly<Record<Corner, readonly [x: 0 | 1, y: 0 | 1]>> = {sw: [0, 0], se: [1, 0], nw: [0, 1], ne: [1, 1]};

/** The index of a sample of an edge, x or y ascending. */
function edgeSample(edge: EdgeDirection, at: number, quads: number): number {
  const samples = quads + 1;
  if (edge === 's') return at;
  if (edge === 'n') return quads * samples + at;
  return at * samples + (edge === 'e' ? quads : 0);
}

/** True for a quad that is left open for the bricks: the ground has an opening at one of its corners. */
export function quadIsOpen(product: PatchProduct, column: number, row: number): boolean {
  const {material, quads} = product;
  if (material === null) return false;
  const at = row * (quads + 1) + column;
  return material[at] === 0 || material[at + 1] === 0 || material[at + quads + 1] === 0 || material[at + quads + 2] === 0;
}

/**
 * The triangles of a patch.
 *
 * With `openings` the quads at an opening are left out, because bricks show what is behind it.
 */
export function patchGeometry(product: PatchProduct, plan: PlannedPatch, radius: number, openings: boolean): Geometry {
  if (product.height === null) throw new Error('a patch needs the height channel to be drawn');
  const {quads, material, coarserEdges} = product;
  const samples = quads + 1;
  const heights = product.height.slice();
  if (coarserEdges !== null) {
    for (const edge of plan.coarserEdges) {
      for (let at = 0; at <= quads; at++) heights[edgeSample(edge, at, quads)] = coarserEdges[edge][at]!;
    }
    for (const corner of plan.coarserCorners) {
      const [x, y] = CORNERS[corner];
      heights[y * quads * samples + x * quads] = coarserEdges[y === 0 ? 's' : 'n'][x * quads]!;
    }
  }

  const anchor = scaleVector(cellCenter(product.id), radius);
  const places = new Float64Array(samples * samples * 3);
  for (let row = 0; row < samples; row++) {
    for (let column = 0; column < samples; column++) {
      const at = row * samples + column;
      const {x, y, z} = cellPoint(product.id, column / quads, row / quads);
      const distance = radius + heights[at]!;
      places[at * 3] = x * distance - anchor.x;
      places[at * 3 + 1] = y * distance - anchor.y;
      places[at * 3 + 2] = z * distance - anchor.z;
    }
  }
  for (const edge of plan.coarserEdges) {
    for (let at = 1; at < quads; at += 2) {
      const [before, here, after] = [at - 1, at, at + 1].map(sample => edgeSample(edge, sample, quads) * 3) as [number, number, number];
      for (let axis = 0; axis < 3; axis++) places[here + axis] = (places[before + axis]! + places[after + axis]!) / 2;
    }
  }

  const colors = new Float32Array(places.length);
  for (let at = 0; at < heights.length; at++) colors.set(groundColor(material === null ? 1 : material[at]!, heights[at]!), at * 3);

  // Counter-clockwise seen from above, the side the ground is drawn from.
  const indices: number[] = [];
  for (let row = 0; row < quads; row++) {
    for (let column = 0; column < quads; column++) {
      if (openings && quadIsOpen(product, column, row)) continue;
      const at = row * samples + column;
      indices.push(at, at + 1, at + samples, at + 1, at + samples + 1, at + samples);
    }
  }
  return {anchor, positions: new Float32Array(places), colors, indices: new Uint32Array(indices)};
}
