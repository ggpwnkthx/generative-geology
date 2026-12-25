// Which edited things a product reads.
//
// BUILD_PLAN.md, "Stable identifiers": a product's revision is the newest edit revision among the
// edited bricks, cavity networks and fluid bodies that the product reads, including its halo. This
// module answers the two questions that definition needs — which bricks does a product read, and
// which products read a brick — for the placeholder geometry of sprint 03.
//
// The geometry is a placeholder, and deliberately small. A patch lives on face 0 at level 0, 1 or
// 2; the region is four bricks square and three deep; a patch's footprint is the quadtree cell of
// the region that its level selects; and a brick's k axis is vertical, with k = 0 at the surface
// layer and the ground below it. Sprint 04 replaces this file with the real quadtree and brick
// lattice — the QSC cell a patch covers, the planet-fixed lattice, the canonical edge ownership —
// and nothing above it changes: the index semantics, the key algebra and the halo rule stay.
//
// The halo is what makes the rule safe. A product reads one brick beyond its own extent, so an
// edit that changes a neighbour's voxels cannot leave a product reading stale data.
import type {BrickId, PatchId} from '@planet/core';
import type {DigOperation, ProductIdentity} from '@planet/protocol';

/** The only face this sprint's placeholder geometry serves. */
export const PLACEHOLDER_FACE = 0;

/** The deepest patch level it serves. Levels above this need the real quadtree. */
export const PLACEHOLDER_MAX_LEVEL = 2;

/** Bricks per side of the placeholder region, which is also a level 0 patch's footprint. */
export const PLACEHOLDER_BRICK_EDGE = 4;

/** Brick layers a patch reads below the surface layer. */
export const PATCH_BRICK_DEPTH = 2;

/** How many bricks beyond its own extent a product reads. */
export const HALO_BRICKS = 1;

/** The canonical text of a brick, used as a map key. */
export function brickKey(brick: BrickId): string {
  return `${brick.level}.${brick.i}.${brick.j}.${brick.k}`;
}

/** The brick a canonical key names. */
export function parseBrickKey(text: string): BrickId {
  const [level, i, j, k] = text.split('.').map(Number);
  return {level: level ?? 0, i: i ?? 0, j: j ?? 0, k: k ?? 0};
}

/** Bricks per patch edge at a level: 4 at level 0, 2 at level 1, 1 from level 2 on. */
export function bricksPerPatchEdge(level: number): number {
  return PLACEHOLDER_BRICK_EDGE >> level;
}

/** The highest coordinate a patch may have at a level. */
export function maxPatchCoordinate(level: number): number {
  return (1 << level) - 1;
}

/** Why this sprint cannot serve an identity, or null when it can. */
export function unservableReason(identity: ProductIdentity): string | null {
  if (identity.type === 'brick') {
    if (identity.id.level !== 0) {
      return 'the prototype has one brick lattice level, fixed at 0';
    }
    return null;
  }
  if (identity.type === 'features') return 'feature sets are not served yet';
  const {face, level, x, y} = identity.id;
  if (face !== PLACEHOLDER_FACE) {
    return `the placeholder geometry serves face ${PLACEHOLDER_FACE} only; the partition that places a patch on a face arrives in sprint 04`;
  }
  if (level > PLACEHOLDER_MAX_LEVEL) {
    return `the placeholder geometry serves patch levels 0 to ${PLACEHOLDER_MAX_LEVEL}; the full quadtree arrives in sprint 04`;
  }
  const limit = maxPatchCoordinate(level);
  if (x > limit || y > limit) {
    return `a patch at level ${level} has coordinates in [0, ${limit}]`;
  }
  return null;
}

/** True when this sprint can serve the identity. */
export function isServable(identity: ProductIdentity): boolean {
  return unservableReason(identity) === null;
}

function range(from: number, to: number): number[] {
  const values: number[] = [];
  for (let value = from; value <= to; value++) values.push(value);
  return values;
}

/** Every brick a brick product reads: itself and its halo. */
export function bricksReadByBrick(brick: BrickId): BrickId[] {
  const bricks: BrickId[] = [];
  for (const i of range(brick.i - HALO_BRICKS, brick.i + HALO_BRICKS)) {
    for (const j of range(brick.j - HALO_BRICKS, brick.j + HALO_BRICKS)) {
      for (const k of range(brick.k - HALO_BRICKS, brick.k + HALO_BRICKS)) {
        bricks.push({level: brick.level, i, j, k});
      }
    }
  }
  return bricks;
}

/** Every brick a patch product reads: its footprint on the surface layers, plus the halo. */
export function bricksReadByPatch(patch: PatchId): BrickId[] {
  const edge = bricksPerPatchEdge(patch.level);
  const bricks: BrickId[] = [];
  for (const i of range(patch.x * edge - HALO_BRICKS, (patch.x + 1) * edge - 1 + HALO_BRICKS)) {
    for (const j of range(patch.y * edge - HALO_BRICKS, (patch.y + 1) * edge - 1 + HALO_BRICKS)) {
      for (const k of range(-PATCH_BRICK_DEPTH - HALO_BRICKS, HALO_BRICKS)) {
        bricks.push({level: 0, i, j, k});
      }
    }
  }
  return bricks;
}

/** Every brick a product reads, including its halo. */
export function bricksReadBy(identity: ProductIdentity): BrickId[] {
  return identity.type === 'brick' ? bricksReadByBrick(identity.id) : bricksReadByPatch(identity.id);
}

/** The patches whose footprint and halo contain a brick. */
export function patchesReading(brick: BrickId): PatchId[] {
  if (brick.k < -PATCH_BRICK_DEPTH - HALO_BRICKS || brick.k > HALO_BRICKS) return [];
  const patches: PatchId[] = [];
  for (let level = 0; level <= PLACEHOLDER_MAX_LEVEL; level++) {
    const edge = bricksPerPatchEdge(level);
    const limit = maxPatchCoordinate(level);
    // A patch at coordinate x reads bricks in [x*edge - halo, x*edge + edge - 1 + halo].
    const lowest = Math.max(0, Math.ceil((brick.i + 1 - HALO_BRICKS) / edge) - 1);
    const highest = Math.min(limit, Math.floor((brick.i + HALO_BRICKS) / edge));
    const lowestY = Math.max(0, Math.ceil((brick.j + 1 - HALO_BRICKS) / edge) - 1);
    const highestY = Math.min(limit, Math.floor((brick.j + HALO_BRICKS) / edge));
    for (const x of range(lowest, highest)) {
      for (const y of range(lowestY, highestY)) {
        patches.push({face: PLACEHOLDER_FACE, level, x, y});
      }
    }
  }
  return patches;
}

/**
 * Where a product sits, in brick units: a brick's own coordinates, or the centre of a patch's
 * footprint on the surface layer. Used to decide which rebuilt products are near an edit.
 */
export function identityPosition(identity: ProductIdentity): {i: number; j: number; k: number} {
  if (identity.type === 'brick') return {i: identity.id.i, j: identity.id.j, k: identity.id.k};
  const edge = bricksPerPatchEdge(identity.id.level);
  return {
    i: identity.id.x * edge + (edge - 1) / 2,
    j: identity.id.y * edge + (edge - 1) / 2,
    k: 0,
  };
}

/** Every product identity that reads a brick: the brick products around it and the patches over it. */
export function identitiesReading(brick: BrickId): ProductIdentity[] {
  const identities: ProductIdentity[] = [];
  for (const neighbour of bricksReadByBrick(brick)) {
    identities.push({type: 'brick', id: neighbour});
  }
  for (const patch of patchesReading(brick)) {
    identities.push({type: 'patch', id: patch});
  }
  return identities;
}

/**
 * The bricks a dig changes: those whose cube the carved sphere touches.
 *
 * The sphere is centred on the operation's brick and has a radius of `reach` bricks, so a dig
 * with reach 1 changes the bricks around its centre and nothing further. The test is a squared
 * distance, which keeps it exact arithmetic rather than a comparison of two square roots.
 */
export function bricksChangedByDig(operation: DigOperation, brickSizeMeters: number): BrickId[] {
  const {brick, reach} = operation;
  const radius = reach * brickSizeMeters;
  const radiusSquared = radius * radius;
  const centreI = (brick.i + 0.5) * brickSizeMeters;
  const centreJ = (brick.j + 0.5) * brickSizeMeters;
  const centreK = (brick.k + 0.5) * brickSizeMeters;
  const changed: BrickId[] = [];
  for (const i of range(brick.i - reach, brick.i + reach)) {
    for (const j of range(brick.j - reach, brick.j + reach)) {
      for (const k of range(brick.k - reach, brick.k + reach)) {
        // The closest point of the brick's cube to the sphere's centre, per axis.
        const nearI = Math.min(Math.max(centreI, i * brickSizeMeters), (i + 1) * brickSizeMeters);
        const nearJ = Math.min(Math.max(centreJ, j * brickSizeMeters), (j + 1) * brickSizeMeters);
        const nearK = Math.min(Math.max(centreK, k * brickSizeMeters), (k + 1) * brickSizeMeters);
        const di = nearI - centreI;
        const dj = nearJ - centreJ;
        const dk = nearK - centreK;
        if (di * di + dj * dj + dk * dk <= radiusSquared) {
          changed.push({level: brick.level, i, j, k});
        }
      }
    }
  }
  return changed;
}
