// Which edited things a product reads.
//
// BUILD_PLAN.md, "Stable identifiers": a product's revision is the newest edit revision among the
// edited bricks, cavity networks and fluid bodies that the product reads, including its halo. For
// each type of product that comes to this:
//
//   - a brick product reads its brick and the 26 around it. The halo is what a mesh of the brick is
//     built from, so an edit that changes a neighbour's voxels, rock or fluid, gives it a new key;
//   - a patch reads the ground at its own samples and nothing beside them. Digging moves no height; it
//     opens the ground, and only a sample inside a dig shows that. Which patches an edit opens is
//     part of what the core says about the edit. Bricks could not decide it: a coarse patch lies
//     over millions of them and has 4,225 samples;
//   - a feature set is about the planet as it was formed, and reads no edit.
//
// A new key costs every client a download, so this has to be exact in the other direction as well.
import {BRICK_LEVEL, isBrickId, isPatchId, type BrickId, type ProfileParameters} from '@planet/core';
import type {ProductIdentity} from '@planet/protocol';

/** How many bricks beyond its own a brick product reads. */
export const HALO_BRICKS = 1;

/** The canonical text of a brick, used as a map key. */
export function brickKey(brick: BrickId): string {
  return `${brick.level}.${brick.i}.${brick.j}.${brick.k}`;
}

/** Why no planet with these parameters has such a product, or null when each has one. */
export function unservableReason(identity: ProductIdentity, {finestPatchLevel}: ProfileParameters): string | null {
  if (identity.type === 'brick') {
    return isBrickId(identity.id) ? null : `there is no such brick: they have level ${BRICK_LEVEL} and lie on the lattice`;
  }
  if (!isPatchId(identity.id)) return 'there is no such cell on the planet';
  return identity.id.level <= finestPatchLevel ? null : `the finest patches have level ${finestPatchLevel}`;
}

/** Every brick a brick product reads: its own and the halo, except where the lattice ends. */
export function bricksReadByBrick({level, i, j, k}: BrickId): BrickId[] {
  const bricks: BrickId[] = [];
  for (let di = -HALO_BRICKS; di <= HALO_BRICKS; di++) {
    for (let dj = -HALO_BRICKS; dj <= HALO_BRICKS; dj++) {
      for (let dk = -HALO_BRICKS; dk <= HALO_BRICKS; dk++) {
        const brick = {level, i: i + di, j: j + dj, k: k + dk};
        if (isBrickId(brick)) bricks.push(brick);
      }
    }
  }
  return bricks;
}

/** The brick products that read any of some bricks, each once. A brick reads those that read it. */
export function brickProductsReading(bricks: readonly BrickId[]): BrickId[] {
  const products = new Map<string, BrickId>();
  for (const brick of bricks) {
    for (const reader of bricksReadByBrick(brick)) products.set(brickKey(reader), reader);
  }
  return [...products.values()];
}
