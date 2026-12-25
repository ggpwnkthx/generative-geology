// Where deposits lie today.
//
// Every deposit goes through here whatever it is: a vein, a cave and a flooded cavity differ only in
// what their descriptors say. A deposit is never moved. A place of today is carried back to the
// crust and the step the deposit formed in, by the plates' rotations, and looked up there.
import {length3} from '../math/roots.ts';
import type {Vec3} from '../partition/geometry.ts';
import {depositId} from '../snapshot/deposits.ts';
import type {DepositDescriptor, EventId, GlobalSnapshot} from '../snapshot/format.ts';
import type {Frames} from '../snapshot/frames.ts';
import {offsetRange} from '../terrain/faults.ts';
import {faultOffset} from '../terrain/materials.ts';
import type {PresentFault} from '../terrain/planet.ts';
import {hardenedLevel, presentFill, type FillState} from './fill.ts';
import {frameShape, type FrameShape} from './shape.ts';

/**
 * One straight part of a deposit as it would lie on one piece of crust today. It is made for finding
 * what may be near: `linkReaches` reads it. Where the deposit really is, `PlacedDeposit.at` says.
 */
export type PresentLink = {
  readonly crust: number;
  /** At the planet's radius, in metres. */
  readonly from: Vec3;
  readonly to: Vec3;
  readonly widthMeters: number;
  /** Conservative: they allow for all that younger faults may have done anywhere along the part. */
  readonly lowMeters: number;
  readonly highMeters: number;
  /** Where it would lie if no younger fault had moved it. */
  readonly unmovedLowMeters: number;
  readonly unmovedHighMeters: number;
  /** The younger faults that reach it. */
  readonly faults: readonly PresentFault[];
  /** True when they moved its places so differently that a search does well to ask at each place. */
  readonly uneven: boolean;
};

/** Faults that moved the whole of a part alike, to within this, are not asked about place by place. */
const EVEN_METERS = 1;

/** What a deposit is at one place: how far outside its shape the place is, and its contents there. */
export type DepositAt = {readonly distanceMeters: number; readonly fill: FillState};

export type PlacedDeposit = {
  /** The stable ID as text; one ID, however many pieces of crust hold it today. */
  readonly id: string;
  readonly deposit: DepositDescriptor;
  readonly shape: FrameShape;
  /** Conservative: they include parts that a rift has given to another piece of crust. */
  readonly links: readonly PresentLink[];
  /**
   * True when the links are not conservative but exact: the deposit lies on one piece of crust, no
   * younger fault has moved it and nothing has hardened in it.
   */
  readonly linksExact: boolean;
  /** The younger faults that reach any part of it. */
  readonly faults: readonly PresentFault[];
  /** False when no piece of it holds a fluid today. */
  readonly holdsFluid: boolean;
  /** Null where today's crust was never part of the deposit's. */
  readonly at: (x: number, y: number, z: number, elevationMeters: number) => DepositAt | null;
};

/** True when one event came after another. */
function isLater(a: EventId, b: EventId): boolean {
  return a.step > b.step || (a.step === b.step && a.ordinal > b.ordinal);
}

/**
 * A straight part of a deposit for finding it. `lowMeters` and `highMeters` are its elevations
 * today if no fault younger than the deposit had moved it; `later` are those faults.
 */
export function presentLink(
  crust: number,
  from: Vec3,
  to: Vec3,
  widthMeters: number,
  lowMeters: number,
  highMeters: number,
  later: readonly PresentFault[],
): PresentLink {
  const middle = {x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, z: (from.z + to.z) / 2};
  const half = length3(to.x - from.x, to.y - from.y, to.z - from.z) / 2;
  const reach = half + widthMeters + lineSag(from, to) + 1;
  const faults = later.filter(fault => {
    const {low, high} = offsetRange([fault], middle, reach);
    return low !== 0 || high !== 0;
  });
  const moved = offsetRange(faults, middle, reach);
  return {
    crust,
    from,
    to,
    widthMeters,
    lowMeters: lowMeters + moved.low,
    highMeters: highMeters + moved.high,
    unmovedLowMeters: lowMeters,
    unmovedHighMeters: highMeters,
    faults,
    uneven: moved.high - moved.low > EVEN_METERS,
  };
}

/** How far the straight line between two places passes under the curved ground, at most. */
function lineSag(from: Vec3, to: Vec3): number {
  const [dx, dy, dz] = [to.x - from.x, to.y - from.y, to.z - from.z];
  return (dx * dx + dy * dy + dz * dz) / (8 * Math.sqrt(from.x * from.x + from.y * from.y + from.z * from.z));
}

function placeDeposit(
  deposit: DepositDescriptor,
  frames: Frames,
  faults: readonly PresentFault[],
  radius: number,
  formationCellLevel: number,
): PlacedDeposit {
  const {crust, owner} = deposit;
  const {event} = owner;
  const shape = frameShape(deposit.shape, radius);
  // A fault moves the rock that was there before it, deposits included.
  const later = faults.filter(fault => isLater(fault.event, event));

  const fills = new Map<number, FillState>();
  const links: PresentLink[] = [];
  let holdsFluid = false;
  const placements = frames.placements(crust, event.step);
  let hardened = false;
  for (const {crust: piece, carry} of placements) {
    const fill = presentFill(deposit.fill, step => frames.upliftSince(piece, step));
    if (fill.solids.length > 0) hardened = true;
    fills.set(piece, fill);
    if (fill.fluid !== 0) holdsFluid = true;
    const uplift = frames.upliftSince(piece, event.step);
    for (const {from, to, widthMeters, lowMeters, highMeters} of shape.links) {
      links.push(presentLink(piece, carry(from), carry(to), widthMeters, lowMeters + uplift, highMeters + uplift, later));
    }
  }
  const reaching = later.filter(fault => links.some(link => link.faults.includes(fault)));
  return {
    id: depositId(deposit, formationCellLevel),
    deposit,
    shape,
    links,
    linksExact: placements.length === 1 && reaching.length === 0 && !hardened,
    faults: reaching,
    holdsFluid,
    at: (x, y, z, elevation) => {
      const then = frames.toCrustFrame({x, y, z}, crust, event.step);
      if (then === null) return null;
      const slipped = later.length === 0 ? 0 : faultOffset(later, x, y, z);
      const {x: tx, y: ty, z: tz} = then.direction;
      return {distanceMeters: shape.distance(tx, ty, tz, elevation - then.upliftMeters - slipped), fill: fills.get(then.crust)!};
    },
  };
}

/** Prepares every deposit of a snapshot, in order of age and then of ID. */
export function placeDeposits(
  snapshot: GlobalSnapshot,
  frames: Frames,
  faults: readonly PresentFault[],
  radius: number,
  formationCellLevel: number,
): PlacedDeposit[] {
  const placed = snapshot.deposits.map(deposit => placeDeposit(deposit, frames, faults, radius, formationCellLevel));
  return placed.sort((a, b) => {
    const [first, second] = [a.deposit.owner.event, b.deposit.owner.event];
    if (isLater(first, second)) return 1;
    if (isLater(second, first)) return -1;
    return a.id < b.id ? -1 : 1;
  });
}

/**
 * The signed distance to the open space of a cavity: Infinity where there is none, because the
 * deposit is no cavity, its crust is not here, or minerals have filled it.
 */
export function openDistance({deposit}: PlacedDeposit, found: DepositAt | null, elevationMeters: number): number {
  if (found === null || deposit.storage !== 'cavity') return Infinity;
  const hardened = hardenedLevel(found.fill) - elevationMeters;
  return hardened > found.distanceMeters ? hardened : found.distanceMeters;
}

/**
 * True when a part of a deposit may come within `within` metres of a place at the planet's radius,
 * between two elevations.
 */
export function linkReaches(link: PresentLink, at: Vec3, within: number, lowMeters: number, highMeters: number): boolean {
  const {from, to, widthMeters} = link;
  if (link.lowMeters > highMeters || link.highMeters < lowMeters) return false;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const squared = dx * dx + dy * dy + dz * dz;
  const px = at.x - from.x;
  const py = at.y - from.y;
  const pz = at.z - from.z;
  let t = squared > 0 ? (px * dx + py * dy + pz * dz) / squared : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = px - dx * t;
  const ey = py - dy * t;
  const ez = pz - dz * t;
  // A metre covers what height above the radius adds.
  const reach = widthMeters + within + lineSag(from, to) + 1;
  if (ex * ex + ey * ey + ez * ez > reach * reach) return false;
  if (!link.uneven) return true;
  // The link's own bounds allow for what happened anywhere along it. Only what did here counts.
  const moved = offsetRange(link.faults, at, within);
  return link.unmovedLowMeters + moved.low <= highMeters && link.unmovedHighMeters + moved.high >= lowMeters;
}

/** The deposits that may come within `within` metres of a place, in order of age. */
export function depositsNear(
  deposits: readonly PlacedDeposit[],
  at: Vec3,
  within: number,
  lowMeters: number,
  highMeters: number,
): PlacedDeposit[] {
  return deposits.filter(({links}) => links.some(link => linkReaches(link, at, within, lowMeters, highMeters)));
}
