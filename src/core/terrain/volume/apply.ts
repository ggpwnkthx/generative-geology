// `applyEdit` of the geology API: what an operation changes.
//
// The rule for fluids is BUILD_PLAN.md, milestone 9. When digging opens a cavity that holds fluid,
// joins cavities, or opens the bed of the sea or a river, all the connected space is one body with
// one resting level:
//
//   - if any part of it reaches down to the water table, that is the level;
//   - otherwise it keeps its volume, but stands no higher than its lowest opening to the surface.
//
// Nothing flows: the level is where the fluid comes to rest.
import type {BrickId, PatchId} from '../../encoding/products.ts';
import {brickBounds} from '../../deposits/features.ts';
import type {PlacedDeposit} from '../../deposits/place.ts';
import {riverInfluence} from '../../drainage/river.ts';
import {highestWaterTable, waterTable} from '../../drainage/water-table.ts';
import {length3} from '../../math/roots.ts';
import {sortByKeys} from '../../math/sort.ts';
import {brickCenter, brickMeters, brickOrigin} from '../../partition/bricks.ts';
import {scaleVector, tangentFrame, unitVector, type Vec3} from '../../partition/geometry.ts';
import {BRICK_LEVEL, brickIdToString, patchIdToString} from '../../partition/ids.ts';
import {cellAncestor, cellAt} from '../../partition/quadtree.ts';
import {fluidCode} from '../materials.ts';
import {levelSpacing, type Planet} from '../planet.ts';
import {tiersOfLevel} from '../tiers.ts';
import {patchPoints, sampleSurfaceLod} from '../surface/sample.ts';
import {depositBricks, storedBrick} from './bricks.ts';
import {connectedSpace, type ConnectedSpace} from './connected.ts';
import {digBricks} from './digs.ts';
import {latticeGround, openWaterLevel} from './ground.ts';
import {SPACE_CAVITY, SPACE_SKY, type NaturalBrick} from './natural.ts';
import {NO_EDITS, type DigOperation, type FluidBody, type VolumeContext, type VolumeEdits, type VolumeOperation} from './state.ts';

/** A cavity network whose level an operation changed. */
export type FluidLevel = {readonly network: string; readonly levelMeters: number};

export type EditResult = {
  /** The bricks whose rock the operation takes: exactly `digBricks` of it. */
  readonly bricks: readonly BrickId[];
  /**
   * The bricks in which fluid came, went or changed: exactly those with a voxel that differs. They
   * can lie far from the operation and can also be in `bricks`.
   */
  readonly fluidBricks: readonly BrickId[];
  /** The render patches, at every level, on which an opening in the ground appeared or grew. */
  readonly patches: readonly PatchId[];
  /** The body of the space the operation is in, still without a name; null where nothing holds fluid. */
  readonly body: Omit<FluidBody, 'id'> | null;
  /** The bodies that `body` takes the place of, ascending. */
  readonly replaces: readonly string[];
  readonly fluidLevels: readonly FluidLevel[];
};

/** Bins per voxel of a table of volume by height. */
const BINS_PER_VOXEL = 32;

/** Elevation of a planet-fixed position. */
function elevationOf(planet: Planet, {x, y, z}: Vec3): number {
  return length3(x, y, z) - planet.radius;
}

/** The water table at a position at the planet's radius. */
function tableAt(planet: Planet, {x, y, z}: Vec3): number {
  return waterTable(planet, riverInfluence(planet.rivers, x, y, z, 0));
}

/**
 * The level the water table gives a space, or null when no part of the space reaches down to it.
 *
 * The table differs a little from place to place. The first part that reaches it decides, cavities
 * in order of ID before digs in order of age, so digging on from a body keeps its level.
 *
 * What counts is where a cavity is. Its links say that only while nothing has happened to it: they
 * allow for all that younger faults, a rift or minerals may have done. Otherwise its open voxels decide.
 */
function tableLevel(context: VolumeContext, space: ConnectedSpace, digs: readonly DigOperation[]): number | null {
  const {planet} = context;
  for (const cavity of space.cavities) {
    if (cavity.linksExact) {
      for (const {crust, from, lowMeters} of cavity.links) {
        if (planet.frames.crustAt(from) !== crust) continue;
        const level = tableAt(planet, from);
        if (lowMeters <= level) return level;
      }
      continue;
    }
    let found: number | null = null;
    let brick: BrickId | null = null;
    let highest = -Infinity;
    visitVoxels(context, digs, [], [cavity], [cavity], ({position, elevation}, id) => {
      if (found !== null) return true;
      if (id !== brick) {
        brick = id;
        const {centre, radiusMeters, lowMeters} = brickBounds(planet, id);
        highest = highestWaterTable(planet, centre, radiusMeters);
        if (lowMeters > highest) return true;
      }
      if (elevation > highest) return false;
      const level = tableAt(planet, scaleVector(unitVector(position), planet.radius));
      if (elevation <= level) found = level;
      return found !== null;
    });
    if (found !== null) return found;
  }
  for (const i of space.digs) {
    const {centre, radiusMeters} = digs[i]!;
    const level = tableAt(planet, scaleVector(unitVector(centre), planet.radius));
    if (elevationOf(planet, centre) - radiusMeters <= level) return level;
  }
  return null;
}

/** One voxel of a space. `cavity` is the index in `planet.deposits`, or -1 in a dug voxel. */
type Voxel = {position: Vec3; elevation: number; cavity: number; dig: number; naturalFluid: number; sky: boolean; openWater: boolean};

/**
 * Visits every voxel of some digs and cavities once, brick by brick in ascending ID order. A dug
 * voxel that lies in a cavity belongs to the cavity: `known` names every cavity the digs may open,
 * so that such a voxel is not visited as a dug one. The visitor returns true when it needs no more
 * of the current brick.
 */
function visitVoxels(
  context: VolumeContext,
  digs: readonly DigOperation[],
  digIndexes: readonly number[],
  cavities: readonly PlacedDeposit[],
  known: readonly PlacedDeposit[],
  visit: (voxel: Voxel, brick: BrickId) => boolean,
): void {
  const {planet} = context;
  const {brickVoxels, voxelMeters} = planet.parameters;
  const meters = brickMeters(planet.parameters);
  type Entry = {readonly id: BrickId; readonly digs: number[]; natural: boolean};
  const entries = new Map<string, Entry>();
  const list: Entry[] = [];
  const entryOf = (id: BrickId): Entry => {
    const name = brickIdToString(id);
    let entry = entries.get(name);
    if (entry === undefined) {
      entry = {id, digs: [], natural: false};
      entries.set(name, entry);
      list.push(entry);
    }
    return entry;
  };
  const everywhere = {radiusMeters: Infinity, centre: {x: 0, y: 0, z: 0}, lowMeters: -Infinity, highMeters: Infinity};
  for (const id of depositBricks(cavities, everywhere, planet)) entryOf(id).natural = true;
  for (const index of digIndexes) {
    const {centre, radiusMeters} = digs[index]!;
    const first = (c: number): number => Math.floor((c - radiusMeters) / meters);
    const last = (c: number): number => Math.floor((c + radiusMeters) / meters);
    for (let i = first(centre.x); i <= last(centre.x); i++) {
      for (let j = first(centre.y); j <= last(centre.y); j++) {
        for (let k = first(centre.z); k <= last(centre.z); k++) entryOf({level: BRICK_LEVEL, i, j, k}).digs.push(index);
      }
    }
  }
  for (const id of known === cavities ? [] : depositBricks(known, everywhere, planet)) {
    const entry = entries.get(brickIdToString(id));
    if (entry !== undefined) entry.natural = true;
  }
  const wanted = new Set(cavities.map(placed => planet.deposits.indexOf(placed)));
  const seen = new Uint8Array(brickVoxels * brickVoxels * brickVoxels);
  const voxel: Voxel = {position: {x: 0, y: 0, z: 0}, elevation: 0, cavity: -1, dig: -1, naturalFluid: 0, sky: false, openWater: false};

  for (const entry of sortByKeys(list, ({id}) => [id.i, id.j, id.k])) {
    const {id} = entry;
    const origin = brickOrigin(id, planet.parameters);
    const natural: NaturalBrick | null = entry.natural ? storedBrick(id, context) : null;
    const at = (index: number): Vec3 => {
      const a = index % brickVoxels;
      const b = Math.floor(index / brickVoxels) % brickVoxels;
      const c = Math.floor(index / (brickVoxels * brickVoxels));
      return {x: origin.x + (a + 0.5) * voxelMeters, y: origin.y + (b + 0.5) * voxelMeters, z: origin.z + (c + 0.5) * voxelMeters};
    };
    let done = false;
    if (natural !== null && cavities.length > 0) {
      for (let index = 0; index < seen.length && !done; index++) {
        const cavity = natural.space[index]! - SPACE_CAVITY;
        if (!wanted.has(cavity)) continue;
        voxel.position = at(index);
        voxel.elevation = elevationOf(planet, voxel.position);
        voxel.cavity = cavity;
        voxel.dig = -1;
        voxel.naturalFluid = natural.fluid[index]!;
        voxel.sky = false;
        voxel.openWater = false;
        done = visit(voxel, id);
      }
    }
    if (done || entry.digs.length === 0) continue;
    seen.fill(0);
    const centre = scaleVector(unitVector(brickCenter(id, planet.parameters)), planet.radius);
    const probe = latticeGround(context, centre, meters);
    for (const dig of entry.digs) {
      const {centre: middle, radiusMeters} = digs[dig]!;
      const range = (c: number, from: number): [number, number] => {
        const low = Math.floor((c - radiusMeters - from) / voxelMeters);
        const high = Math.floor((c + radiusMeters - from) / voxelMeters);
        return [low < 0 ? 0 : low, high >= brickVoxels ? brickVoxels - 1 : high];
      };
      const [a0, a1] = range(middle.x, origin.x);
      const [b0, b1] = range(middle.y, origin.y);
      const [c0, c1] = range(middle.z, origin.z);
      for (let c = c0; c <= c1 && !done; c++) {
        for (let b = b0; b <= b1 && !done; b++) {
          for (let a = a0; a <= a1 && !done; a++) {
            const index = (c * brickVoxels + b) * brickVoxels + a;
            if (seen[index] === 1) continue;
            const px = origin.x + (a + 0.5) * voxelMeters;
            const py = origin.y + (b + 0.5) * voxelMeters;
            const pz = origin.z + (c + 0.5) * voxelMeters;
            const dx = px - middle.x;
            const dy = py - middle.y;
            const dz = pz - middle.z;
            if (dx * dx + dy * dy + dz * dz >= radiusMeters * radiusMeters) continue;
            seen[index] = 1;
            const space = natural === null ? 0 : natural.space[index]!;
            // A cavity's own voxels have had their turn.
            if (space >= SPACE_CAVITY) continue;
            const distance = length3(px, py, pz);
            const elevation = distance - planet.radius;
            const scale = planet.radius / distance;
            const ground = probe.at(px, py, pz, px * scale, py * scale, pz * scale, elevation);
            voxel.position = {x: px, y: py, z: pz};
            voxel.elevation = elevation;
            voxel.cavity = -1;
            voxel.dig = dig;
            voxel.naturalFluid = 0;
            voxel.sky =
              natural === null ? ground === 'above' || (ground !== 'below' && ground.height < elevation) : space === SPACE_SKY;
            voxel.openWater = voxel.sky && elevation <= openWaterLevel(context, ground);
            done = visit(voxel, id);
          }
        }
      }
      if (done) break;
    }
  }
}

/** Where a volume comes to rest in a space that is cut off from the water table. */
function restingLevel(
  context: VolumeContext,
  digs: readonly DigOperation[],
  space: ConnectedSpace,
  bodies: readonly FluidBody[],
): {levelMeters: number; volumeM3: number} {
  const {planet} = context;
  const {voxelMeters} = planet.parameters;
  const cubic = voxelMeters * voxelMeters * voxelMeters;
  const bin = voxelMeters / BINS_PER_VOXEL;
  const inBody = new Set(bodies.flatMap(({networks}) => networks));
  const counts = new Map<number, number>();
  const bins: number[] = [];
  let volumeM3 = 0;
  for (const body of bodies) volumeM3 += body.volumeM3 ?? 0;
  let opening = Infinity;
  visitVoxels(context, digs, space.digs, space.cavities, space.cavities, ({elevation, cavity, naturalFluid, sky}) => {
    if (sky) {
      if (elevation < opening) opening = elevation;
      return false;
    }
    if (naturalFluid !== 0 && !inBody.has(planet.deposits[cavity]!.id)) volumeM3 += cubic;
    const at = Math.floor(elevation / bin);
    const count = counts.get(at);
    if (count === undefined) bins.push(at);
    counts.set(at, (count ?? 0) + 1);
    return false;
  });

  // The table of volume by height, read from the bottom until the fluid is used up.
  const cap = opening - voxelMeters / 2;
  const sorted = sortByKeys(bins, at => [at]);
  let levelMeters = (sorted[0] ?? 0) * bin;
  let held = 0;
  for (const at of sorted) {
    const next = held + counts.get(at)! * cubic;
    const top = (at + 1) * bin;
    if (top > cap) return {levelMeters: cap < levelMeters ? cap : levelMeters, volumeM3: held};
    if (next > volumeM3) return {levelMeters, volumeM3};
    held = next;
    levelMeters = top;
  }
  return {levelMeters, volumeM3: held};
}

/** The bricks with a voxel whose fluid differs once `body` has taken the place of the bodies before. */
function changedFluid(
  context: VolumeContext,
  digs: readonly DigOperation[],
  space: ConnectedSpace,
  before: readonly FluidBody[],
  body: Omit<FluidBody, 'id'>,
): BrickId[] {
  const {planet} = context;
  const ofDig = new Map<number, FluidBody>();
  const ofNetwork = new Map<string, FluidBody>();
  for (const old of before) {
    for (const i of old.digs) ofDig.set(i, old);
    for (const id of old.networks) ofNetwork.set(id, old);
  }
  const same = (old: FluidBody | undefined): boolean => old?.fluid === body.fluid && old.levelMeters === body.levelMeters;
  const digsLeft = space.digs.filter(i => {
    const old = ofDig.get(i);
    const {centre, radiusMeters} = digs[i]!;
    const bottom = elevationOf(planet, centre) - radiusMeters;
    // Dry before and dry now.
    if (bottom > body.levelMeters && (old === undefined || bottom > old.levelMeters)) return false;
    return !same(old);
  });
  const cavities = space.cavities.filter(({id, holdsFluid, links}) => {
    const old = ofNetwork.get(id);
    // Only to pass over what cannot have changed: links reach lower than the cavity, never less low.
    const dry = (level: number): boolean => links.every(({lowMeters}) => lowMeters > level);
    if (dry(body.levelMeters) && (old === undefined ? !holdsFluid : dry(old.levelMeters))) return false;
    return !same(old);
  });
  const holds = ({fluid, levelMeters}: Omit<FluidBody, 'id'>, elevation: number): number =>
    elevation <= levelMeters ? fluidCode(fluid) : 0;
  // Open space that met fluid was part of its body, so only the newest dig can overlap what a body
  // held already.
  const newest = digs.length - 1;
  const {centre: middle, radiusMeters: width} = digs[newest]!;
  const overlapped = space.digs.filter(i => {
    const {centre, radiusMeters} = digs[i]!;
    return ofDig.has(i) && length3(centre.x - middle.x, centre.y - middle.y, centre.z - middle.z) < width + radiusMeters;
  });
  const holderAt = (dig: number, {x, y, z}: Vec3): FluidBody | undefined => {
    if (dig !== newest) return ofDig.get(dig);
    const over = overlapped.find(i => {
      const {centre, radiusMeters} = digs[i]!;
      return length3(x - centre.x, y - centre.y, z - centre.z) < radiusMeters;
    });
    return over === undefined ? undefined : ofDig.get(over);
  };
  const changed: BrickId[] = [];
  visitVoxels(context, digs, digsLeft, cavities, space.cavities, ({position, elevation, cavity, dig, naturalFluid, sky}, brick) => {
    if (sky) return false;
    const old = cavity >= 0 ? ofNetwork.get(planet.deposits[cavity]!.id) : holderAt(dig, position);
    const was = old === undefined ? naturalFluid : holds(old, elevation);
    if (was === holds(body, elevation)) return false;
    changed.push(brick);
    return true;
  });
  return changed;
}

/** The patches of every level on whose samples a dig opens the ground. */
function openedPatches(context: VolumeContext, edits: VolumeEdits, dig: DigOperation): PatchId[] {
  const {planet} = context;
  const {radius, parameters} = planet;
  const {centre, radiusMeters} = dig;
  // Cells around the dig, from a grid of places finer than any corner of a cell that it can touch.
  const {a, b, up} = tangentFrame(centre);
  const spacing = 0.4;
  const steps = Math.floor((radiusMeters + 1) / spacing) + 1;
  const finest = new Map<string, PatchId>();
  const cells: PatchId[] = [];
  for (let i = -steps; i <= steps; i++) {
    for (let j = -steps; j <= steps; j++) {
      const s = (i * spacing) / radius;
      const t = (j * spacing) / radius;
      const cell = cellAt({x: up.x + a.x * s + b.x * t, y: up.y + a.y * s + b.y * t, z: up.z + a.z * s + b.z * t}, parameters.finestPatchLevel);
      const name = patchIdToString(cell);
      if (finest.has(name)) continue;
      finest.set(name, cell);
      cells.push(cell);
    }
  }
  const after: VolumeContext = {...context, edits: {...edits, digs: [...edits.digs, dig]}};
  const opened: PatchId[] = [];
  const reach = (radiusMeters * 1.01) / radius;
  for (let level = parameters.finestPatchLevel; level >= 0; level--) {
    const authoritative = level === parameters.finestPatchLevel;
    if (!authoritative && levelSpacing(tiersOfLevel(level, parameters).quadLevel, radius) > 2 * radiusMeters) break;
    const seen = new Set<string>();
    for (const cell of cells) {
      const id = cellAncestor(cell, level);
      const name = patchIdToString(id);
      if (seen.has(name)) continue;
      seen.add(name);
      const points = patchPoints(id, parameters.patchQuads).filter(({x, y, z}) => {
        const dx = x - up.x;
        const dy = y - up.y;
        const dz = z - up.z;
        return dx * dx + dy * dy + dz * dz < reach * reach;
      });
      if (points.length === 0) continue;
      const was = sampleSurfaceLod(points, level, ['material'], context).material!;
      const is = sampleSurfaceLod(points, level, ['material'], after).material!;
      if (was.some((code, i) => code !== is[i])) opened.push(id);
    }
  }
  return sortByKeys(opened, ({level, face, x, y}) => [level, face, x, y]);
}

/**
 * Works out what an operation changes, given every edit made before it. It changes nothing itself:
 * `withEdit` gives the state after it.
 *
 * Give the context a refinement store and a store of natural bricks: one edit can read many bricks of
 * one sub-basin. `context.edits` must hold every dig and body of the world, because open space can connect over any
 * distance up to the bound in connected.ts. The result is a pure function of the planet, those edits
 * and the operation.
 *
 * @throws {EditRefusedError} for an operation `digBricks` refuses, or one that joins too much space.
 */
export function applyEdit(operation: VolumeOperation, context: VolumeContext): EditResult {
  const {planet, edits = NO_EDITS} = context;
  const bricks = digBricks(operation, planet.parameters);
  const patches = openedPatches(context, edits, operation);

  const digs = [...edits.digs, operation];
  const space = connectedSpace(planet, digs, digs.length - 1);
  const networks = space.cavities.map(({id}) => id);
  const inSpace = new Set(space.digs);
  const before = edits.bodies.filter(
    body => body.networks.some(id => networks.includes(id)) || body.digs.some(i => inSpace.has(i)),
  );
  const known = new Set(before.flatMap(body => body.networks));

  // What holds fluid: a body, a cavity that was closed until now, or the sea or a river.
  let water = before.some(({fluid}) => fluid === 'water');
  let lava = before.some(({fluid}) => fluid === 'lava');
  visitVoxels(context, digs, [], space.cavities.filter(({id, holdsFluid}) => holdsFluid && !known.has(id)), [], ({naturalFluid}) => {
    if (naturalFluid === fluidCode('water')) water = true;
    else if (naturalFluid !== 0) lava = true;
    return water && lava;
  });
  if (!water) {
    visitVoxels(context, digs, [digs.length - 1], [], [], ({openWater}) => {
      if (openWater) water = true;
      return water;
    });
  }
  const none = {bricks, fluidBricks: [], patches, body: null, replaces: [], fluidLevels: []};
  if (!water && !lava) return none;

  // Where both meet the body counts as water; the slice has no lava, and sprint 19 decides.
  const table = water ? tableLevel(context, space, digs) : null;
  const rest = table === null ? restingLevel(context, digs, space, before) : {levelMeters: table, volumeM3: null};
  const body: Omit<FluidBody, 'id'> = {fluid: water ? 'water' : 'lava', ...rest, networks, digs: space.digs};
  const levelBefore = new Map(before.flatMap(old => old.networks.map(id => [id, old.levelMeters] as const)));
  return {
    bricks,
    fluidBricks: changedFluid(context, digs, space, before, body),
    patches,
    body,
    replaces: before.map(({id}) => id).sort((a, b) => (a < b ? -1 : 1)),
    fluidLevels: networks
      .filter(id => levelBefore.get(id) !== body.levelMeters)
      .map(network => ({network, levelMeters: body.levelMeters})),
  };
}

/** The state after an operation whose result is known. `bodyId` names the result's body, if it has one. */
export function withEdit(edits: VolumeEdits, operation: VolumeOperation, result: EditResult, bodyId: string): VolumeEdits {
  const bodies = edits.bodies.filter(({id}) => !result.replaces.includes(id));
  return {
    digs: [...edits.digs, operation],
    bodies: result.body === null ? bodies : [...bodies, {id: bodyId, ...result.body}],
  };
}
