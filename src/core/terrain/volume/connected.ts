// Which open space hangs together.
//
// Cavity networks and digs are the pieces. A natural network is connected in itself and to no other;
// a dig is a sphere; and two pieces are connected when their shapes overlap. That is decided from
// the shapes, without looking at voxels, so a tunnel of any length costs a test per dig. Only a dig that
// a fault passes through looks at voxels, its own: rock on the two sides of it has moved apart.
//
// KNOWN LIMIT. A network counts as one space whatever a younger fault has done to it. Where a fault has
// cut a cavity in two and moved the halves apart, opening one half still takes the water level to the
// other, through solid rock. Sprint 19 owns this: a repair needs a name for the parts of a network,
// which IDs, saved bodies and revisions would have to know. tests/deposits/faulted.test.ts pins what
// happens until then.
import {linkReaches, openDistance, type PlacedDeposit} from '../../deposits/place.ts';
import {length3} from '../../math/roots.ts';
import {offsetRange} from '../faults.ts';
import type {Vec3} from '../../partition/geometry.ts';
import type {Planet} from '../planet.ts';
import {EditRefusedError} from './digs.ts';
import type {DigOperation} from './state.ts';

/**
 * The bound on one connected space: the voxels in the boxes around its digs, each dig counted in
 * full. It is 4 million cubic metres, or 46,000 digs of 2 m radius. An operation that would make a
 * larger space is refused, whatever is in it, so no edit can take unbounded time.
 */
export const MAX_SPACE_VOXELS = 1 << 25;

export type ConnectedSpace = {
  /** Ascending. */
  readonly digs: readonly number[];
  /** In ascending order of their IDs. */
  readonly cavities: readonly PlacedDeposit[];
};

function digVoxels(radiusMeters: number, voxelMeters: number): number {
  const side = Math.floor((2 * radiusMeters) / voxelMeters) + 1;
  return side * side * side;
}

function digsOverlap(a: DigOperation, b: DigOperation): boolean {
  const dx = a.centre.x - b.centre.x;
  const dy = a.centre.y - b.centre.y;
  const dz = a.centre.z - b.centre.z;
  const reach = a.radiusMeters + b.radiusMeters;
  return dx * dx + dy * dy + dz * dz < reach * reach;
}

/** True when a dig opens into a cavity. */
function opensInto(planet: Planet, {centre, radiusMeters}: DigOperation, placed: PlacedDeposit): boolean {
  const distance = length3(centre.x, centre.y, centre.z);
  const elevation = distance - planet.radius;
  const scale = planet.radius / distance;
  const at: Vec3 = {x: centre.x * scale, y: centre.y * scale, z: centre.z * scale};
  const near = placed.links.some(link => linkReaches(link, at, radiusMeters, elevation - radiusMeters, elevation + radiusMeters));
  if (!near) return false;
  if (!offsetRange(placed.faults, at, radiusMeters).parted) {
    return openDistance(placed, placed.at(at.x, at.y, at.z, elevation), elevation) < radiusMeters;
  }
  // The distance at the centre is to the cavity as the centre's side of the fault has it.
  const {voxelMeters} = planet.parameters;
  const range = (c: number): [number, number] => [Math.floor((c - radiusMeters) / voxelMeters), Math.floor((c + radiusMeters) / voxelMeters)];
  const [[a0, a1], [b0, b1], [c0, c1]] = [range(centre.x), range(centre.y), range(centre.z)];
  for (let c = c0; c <= c1; c++) {
    for (let b = b0; b <= b1; b++) {
      for (let a = a0; a <= a1; a++) {
        const [x, y, z] = [(a + 0.5) * voxelMeters, (b + 0.5) * voxelMeters, (c + 0.5) * voxelMeters];
        const [dx, dy, dz] = [x - centre.x, y - centre.y, z - centre.z];
        if (dx * dx + dy * dy + dz * dz >= radiusMeters * radiusMeters) continue;
        const from = length3(x, y, z);
        const s = planet.radius / from;
        const height = from - planet.radius;
        if (openDistance(placed, placed.at(x * s, y * s, z * s, height), height) < 0) return true;
      }
    }
  }
  return false;
}

/**
 * Everything connected to one dig, through any number of other digs and cavities.
 *
 * @throws {EditRefusedError} when the space passes `MAX_SPACE_VOXELS`.
 */
export function connectedSpace(planet: Planet, digs: readonly DigOperation[], start: number): ConnectedSpace {
  const {voxelMeters} = planet.parameters;
  // Digs by the cube of space their centre is in; cubes are as wide as the widest dig.
  let cube = 0;
  for (const {radiusMeters} of digs) if (2 * radiusMeters > cube) cube = 2 * radiusMeters;
  const cubeName = (i: number, j: number, k: number): string => `${i},${j},${k}`;
  const cubeOf = ({x, y, z}: Vec3): [number, number, number] => [Math.floor(x / cube), Math.floor(y / cube), Math.floor(z / cube)];
  const cubes = new Map<string, number[]>();
  digs.forEach(({centre}, i) => {
    const name = cubeName(...cubeOf(centre));
    const list = cubes.get(name);
    if (list === undefined) cubes.set(name, [i]);
    else list.push(i);
  });

  const reached = new Uint8Array(digs.length);
  const cavities: PlacedDeposit[] = [];
  const waiting: number[] = [];
  const open = planet.deposits.filter(({deposit}) => deposit.storage === 'cavity');
  let voxels = 0;
  const reach = (i: number): void => {
    if (reached[i] === 1) return;
    voxels += digVoxels(digs[i]!.radiusMeters, voxelMeters);
    if (voxels > MAX_SPACE_VOXELS) throw new EditRefusedError('this would join more open space than one body may have');
    reached[i] = 1;
    waiting.push(i);
  };
  reach(start);
  for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
    const dig = digs[at]!;
    const [i, j, k] = cubeOf(dig.centre);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (let dk = -1; dk <= 1; dk++) {
          for (const other of cubes.get(cubeName(i + di, j + dj, k + dk)) ?? []) {
            if (reached[other] === 0 && digsOverlap(dig, digs[other]!)) reach(other);
          }
        }
      }
    }
    for (const placed of open) {
      if (cavities.includes(placed) || !opensInto(planet, dig, placed)) continue;
      // The whole network, also what a fault has moved away: the known limit above.
      cavities.push(placed);
      digs.forEach((other, index) => {
        if (reached[index] === 0 && opensInto(planet, other, placed)) reach(index);
      });
    }
  }
  const found: number[] = [];
  reached.forEach((is, i) => {
    if (is === 1) found.push(i);
  });
  return {digs: found, cavities: cavities.sort((a, b) => (a.id < b.id ? -1 : 1))};
}
