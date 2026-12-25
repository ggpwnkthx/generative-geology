// Bricks: the volume on the voxel lattice.
//
// Voxel (a, b, c) of the planet has its centre at (a + 1/2, b + 1/2, c + 1/2) voxel sizes, which is
// an exact double. Its value depends on that position alone, so a voxel has one value whichever
// brick, halo or neighbour asks for it, on either side of a cube-face edge.
import type {BrickId, BrickProduct, Channel} from '../../encoding/products.ts';
import {BRICK_CHANNELS} from '../../encoding/products.ts';
import {depositsNear, linkReaches, type PlacedDeposit, type PresentLink} from '../../deposits/place.ts';
import {brickAt, brickCenter, brickMeters, brickOrigin} from '../../partition/bricks.ts';
import {brickIdToString} from '../../partition/ids.ts';
import {length3} from '../../math/roots.ts';
import {sortByKeys} from '../../math/sort.ts';
import {scaleVector} from '../../partition/geometry.ts';
import {brickBounds, type FeatureBounds} from '../../deposits/features.ts';
import {DENSITY_BAND_VOXELS, DENSITY_STEPS} from '../density.ts';
import {offsetRange} from '../faults.ts';
import type {Planet} from '../planet.ts';
import {editedVolume} from './edited.ts';
import {latticeGround} from './ground.ts';
import {naturalVolume, volumePlace, type NaturalBrick, type VolumePlace} from './natural.ts';
import type {VolumeContext} from './state.ts';

/** Generates a brick's voxels as they were before any digging. A pure function of planet and ID. */
export function naturalBrick(id: BrickId, context: VolumeContext, margin = 0): NaturalBrick {
  const {planet} = context;
  const {brickVoxels, voxelMeters} = planet.parameters;
  const side = brickVoxels + 2 * margin;
  const brick: NaturalBrick = {
    density: new Uint8Array(side * side * side),
    material: new Uint8Array(side * side * side),
    fluid: new Uint8Array(side * side * side),
    space: new Uint16Array(side * side * side),
  };
  const origin = brickOrigin(id, planet.parameters);
  const bounds = brickBounds(planet, id);
  const wider = 2 * margin * voxelMeters;
  const within = bounds.radiusMeters + wider;
  // Deposits lower the density for a band beyond their shape.
  const band = DENSITY_BAND_VOXELS * voxelMeters;
  const near = depositsNear(
    planet.deposits,
    bounds.centre,
    within + band,
    bounds.lowMeters - wider - band,
    bounds.highMeters + wider + band,
  );
  const natural = naturalVolume(context, latticeGround(context, bounds.centre, within), near);
  const place = volumePlace();
  let at = 0;
  for (let c = -margin; c < brickVoxels + margin; c++) {
    const pz = origin.z + (c + 0.5) * voxelMeters;
    for (let b = -margin; b < brickVoxels + margin; b++) {
      const py = origin.y + (b + 0.5) * voxelMeters;
      for (let a = -margin; a < brickVoxels + margin; a++) {
        const px = origin.x + (a + 0.5) * voxelMeters;
        natural(px, py, pz, Math.sqrt(px * px + py * py + pz * pz), place);
        brick.density[at] = place.density;
        brick.material[at] = place.material;
        brick.fluid[at] = place.fluid;
        brick.space[at] = place.space;
        at++;
      }
    }
  }
  return brick;
}

/** A natural brick from the caller's store, or generated and put there. */
export function storedBrick(id: BrickId, context: VolumeContext): NaturalBrick {
  const {naturalBricks} = context;
  const name = brickIdToString(id);
  const known = naturalBricks?.get(name);
  if (known !== undefined) return known;
  const brick = naturalBrick(id, context);
  naturalBricks?.set(name, brick);
  return brick;
}

/** Voxels of a brick and, around it, `margin` layers of its neighbours'. */
export type VoxelBlock = {
  /** Voxels per side, the margin on both sides included. */
  readonly side: number;
  /** In x-then-y-then-z order, as in a brick. */
  readonly density: Float64Array;
  readonly material: Uint8Array;
  readonly fluid: Uint8Array;
};

/**
 * The voxels a mesh of a brick is built from: its own, and `margin` layers beyond each side, the
 * very values its neighbours have there.
 *
 * @throws {RangeError} when there is no such brick or the margin is not a whole number of layers.
 */
export function voxelBlock(id: BrickId, margin: number, context: VolumeContext): VoxelBlock {
  const {planet, edits} = context;
  const {brickVoxels, voxelMeters} = planet.parameters;
  if (!Number.isInteger(margin) || margin < 0 || margin > brickVoxels) {
    throw new RangeError(`a margin has between 0 and ${brickVoxels} layers, got ${margin}`);
  }
  const natural = margin === 0 ? storedBrick(id, context) : naturalBrick(id, context, margin);
  const side = brickVoxels + 2 * margin;
  const count = side * side * side;
  const block = {side, density: new Float64Array(count), material: natural.material.slice(), fluid: natural.fluid.slice()};
  const origin = brickOrigin(id, planet.parameters);
  const within = (side * voxelMeters * Math.sqrt(3)) / 2;
  const edited = editedVolume(planet, edits, brickCenter(id, planet.parameters), within);
  const place: VolumePlace = volumePlace();
  let at = 0;
  for (let c = 0; c < side; c++) {
    const pz = origin.z + (c - margin + 0.5) * voxelMeters;
    for (let b = 0; b < side; b++) {
      const py = origin.y + (b - margin + 0.5) * voxelMeters;
      for (let a = 0; a < side; a++) {
        const px = origin.x + (a - margin + 0.5) * voxelMeters;
        place.density = natural.density[at]!;
        place.material = natural.material[at]!;
        place.fluid = natural.fluid[at]!;
        place.space = natural.space[at]!;
        edited(px, py, pz, Math.sqrt(px * px + py * py + pz * pz) - planet.radius, place);
        block.density[at] = place.density / DENSITY_STEPS;
        block.material[at] = place.material;
        block.fluid[at] = place.fluid;
        at++;
      }
    }
  }
  return block;
}

/**
 * Generates a brick product.
 *
 * @throws {RangeError} when there is no such brick, or a channel does not exist on bricks.
 */
export function requestBrick(id: BrickId, channels: readonly Channel[], context: VolumeContext): BrickProduct {
  for (const channel of channels) {
    if (!BRICK_CHANNELS.includes(channel)) throw new RangeError(`a brick has no channel "${channel}"`);
  }
  const {side, density, material, fluid} = voxelBlock(id, 0, context);
  return {
    type: 'brick',
    id,
    channels: BRICK_CHANNELS.filter(channel => channels.includes(channel)),
    edge: side,
    density: channels.includes('density') ? density : null,
    material: channels.includes('material') ? material : null,
    fluid: channels.includes('fluid') ? fluid : null,
  };
}

/** Parts per side a brick is tried in: a sphere around a whole brick would reach far outside it. */
const BRICK_PARTS = 4;

/** True when a link may reach into a brick. */
function linkEnters(whole: PresentLink, id: BrickId, planet: Planet): boolean {
  const own = brickBounds(planet, id);
  if (!linkReaches(whole, own.centre, own.radiusMeters, own.lowMeters, own.highMeters)) return false;
  let link = whole;
  if (whole.uneven) {
    // Asked once for the brick. Only where a fault passes through it do its parts ask for themselves.
    const {low, high, parted} = offsetRange(whole.faults, own.centre, own.radiusMeters);
    if (!parted) {
      link = {...whole, lowMeters: whole.unmovedLowMeters + low, highMeters: whole.unmovedHighMeters + high, uneven: false};
    }
  }
  const origin = brickOrigin(id, planet.parameters);
  const size = brickMeters(planet.parameters) / BRICK_PARTS;
  const within = (size * Math.sqrt(3)) / 2;
  for (let c = 0; c < BRICK_PARTS; c++) {
    for (let b = 0; b < BRICK_PARTS; b++) {
      for (let a = 0; a < BRICK_PARTS; a++) {
        const middle = {x: origin.x + (a + 0.5) * size, y: origin.y + (b + 0.5) * size, z: origin.z + (c + 0.5) * size};
        const distance = length3(middle.x, middle.y, middle.z);
        const elevation = distance - planet.radius;
        const at = scaleVector(middle, planet.radius / distance);
        if (linkReaches(link, at, within, elevation - within, elevation + within)) return true;
      }
    }
  }
  return false;
}

/**
 * The bricks that some deposits may reach into inside a column of ground, in ascending ID order. It
 * is conservative by a few metres.
 */
export function depositBricks(deposits: readonly PlacedDeposit[], bounds: FeatureBounds, planet: Planet): BrickId[] {
  const meters = brickMeters(planet.parameters);
  const seen = new Set<string>();
  const found: BrickId[] = [];
  const {centre, radiusMeters, lowMeters, highMeters} = bounds;
  for (const link of deposits.flatMap(({links}) => links)) {
    if (!linkReaches(link, centre, radiusMeters, lowMeters, highMeters)) continue;
    // Every brick of the box around the link is tried against the link itself.
    const scale = 1 + (link.lowMeters + link.highMeters) / 2 / planet.radius;
    const reach = link.widthMeters + (link.highMeters - link.lowMeters) / 2 + 1;
    const box = (axis: 'x' | 'y' | 'z'): [number, number] => {
      const [a, b] = [link.from[axis] * scale, link.to[axis] * scale];
      return a < b ? [a - reach, b + reach] : [b - reach, a + reach];
    };
    const [x, y, z] = [box('x'), box('y'), box('z')];
    const first = brickAt({x: x[0], y: y[0], z: z[0]}, planet.parameters);
    for (let i = first.i; i * meters <= x[1]; i++) {
      for (let j = first.j; j * meters <= y[1]; j++) {
        for (let k = first.k; k * meters <= z[1]; k++) {
          const id = {level: first.level, i, j, k};
          const name = brickIdToString(id);
          if (seen.has(name)) continue;
          if (!linkEnters(link, id, planet)) continue;
          seen.add(name);
          found.push(id);
        }
      }
    }
  }
  return sortByKeys(found, ({i, j, k}) => [i, j, k]);
}

/**
 * The bricks that natural cavities may open inside a column of ground, in ascending ID order. The
 * ground elsewhere is a heightfield and needs no bricks until someone digs.
 */
export function cavityBricks(bounds: FeatureBounds, planet: Planet): BrickId[] {
  return depositBricks(planet.deposits.filter(({deposit}) => deposit.storage === 'cavity'), bounds, planet);
}
