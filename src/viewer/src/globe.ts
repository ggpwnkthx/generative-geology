// A fetched patch on the globe.
//
// Where a patch belongs on the planet is decided by the partition in sprint 04. Until then this
// lays face 0 on the front of the globe with the plainest cube-to-sphere mapping there is: enough
// to see what the service generates as part of a planet, and not a statement about QSC.
import type {PatchProduct} from '@planet/core';
import {tileGeometry, tilePlacement, type TileGeometry} from './tiles.ts';

/** How far the patches' mean surface stands clear of the bare globe, so low ground stays visible. */
const LIFT = 0.08;

/** How much of a tile's relief the globe shows; the tile sheet beside it shows all of it. */
const RELIEF = 0.5;

/** The geometry of a patch laid on the +z side of a globe centred on the origin. */
export function globeGeometry(product: PatchProduct, radius: number): Omit<TileGeometry, 'bounds'> {
  const flat = tileGeometry(product, tilePlacement(product.id));
  const positions = new Float32Array(flat.positions.length);
  for (let at = 0; at < positions.length; at += 3) {
    // The tile sheet spans [-0.5, 0.5]; a cube face spans [-1, 1] at distance 1.
    const x = flat.positions[at]! * 2;
    const y = flat.positions[at + 1]! * 2;
    const length = Math.sqrt(x * x + y * y + 1);
    const distance = radius + LIFT + flat.positions[at + 2]! * RELIEF;
    positions[at] = (x / length) * distance;
    positions[at + 1] = (y / length) * distance;
    positions[at + 2] = distance / length;
  }
  return {positions, colors: flat.colors, indices: flat.indices};
}
