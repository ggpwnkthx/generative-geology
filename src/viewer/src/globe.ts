// A fetched patch on the globe, where the partition puts it.
//
// Every vertex is a grid point of the patch's own cell, taken from the core's inverse projection
// (`cellPoint`), so the globe shows the real QSC cells and two patches that share a grid point
// place it in the same direction. The heights are exaggerated: see tiles.ts.
import {cellPoint, type PatchProduct, type Vec3} from '@planet/core';
import {tileGeometry, tilePlacement, type TileGeometry} from './tiles.ts';

/** How far the patches' mean surface stands clear of the bare globe, so low ground stays visible. */
const LIFT = 0.08;

/** How much of a tile's relief the globe shows; the tile sheet beside it shows all of it. */
const RELIEF = 0.5;

/**
 * A planet-fixed vector in scene axes: north (+z) is up and face 0 (+x) looks at the camera, which
 * puts that face's u to the right and its v up, as on the tile sheet. A rotation, so nothing is
 * mirrored.
 */
export function toScene(v: Vec3): readonly [number, number, number] {
  return [v.y, v.z, v.x];
}

/** The planet-fixed vector of a point given in scene axes: the inverse of `toScene`. */
export function fromScene(x: number, y: number, z: number): Vec3 {
  return {x: z, y: x, z: y};
}

/** The geometry of a patch laid on a globe centred on the origin. */
export function globeGeometry(product: PatchProduct, radius: number): Omit<TileGeometry, 'bounds'> {
  const flat = tileGeometry(product, tilePlacement(product.id));
  const positions = new Float32Array(flat.positions.length);
  const samples = product.quads + 1;
  for (let row = 0; row < samples; row++) {
    for (let column = 0; column < samples; column++) {
      const at = (row * samples + column) * 3;
      const [x, y, z] = toScene(cellPoint(product.id, column / product.quads, row / product.quads));
      const distance = radius + LIFT + flat.positions[at + 2]! * RELIEF;
      positions[at] = x * distance;
      positions[at + 1] = y * distance;
      positions[at + 2] = z * distance;
    }
  }
  return {positions, colors: flat.colors, indices: flat.indices};
}
