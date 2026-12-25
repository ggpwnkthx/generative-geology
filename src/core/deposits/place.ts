// Where deposits lie today.
//
// Every deposit goes through here whatever it is: a vein, a cave and a flooded cavity differ only in
// what their descriptors say. A deposit is never moved. A place of today is carried back to the
// crust and the step the deposit formed in, by the plates' rotations, and looked up there.
import type {Vec3} from '../partition/geometry.ts';
import {depositId} from '../snapshot/deposits.ts';
import type {DepositDescriptor, EventId, GlobalSnapshot} from '../snapshot/format.ts';
import type {Frames} from '../snapshot/frames.ts';
import {faultOffset} from '../terrain/materials.ts';
import type {PresentFault} from '../terrain/planet.ts';
import {hardenedLevel, presentFill, type FillState} from './fill.ts';
import {frameShape, type FrameShape} from './shape.ts';

/** One straight part of a deposit as it would lie on one piece of crust today. */
export type PresentLink = {
  readonly crust: number;
  /** At the planet's radius, in metres. */
  readonly from: Vec3;
  readonly to: Vec3;
  readonly widthMeters: number;
  readonly lowMeters: number;
  readonly highMeters: number;
};

/** What a deposit is at one place: how far outside its shape the place is, and its contents there. */
export type DepositAt = {readonly distanceMeters: number; readonly fill: FillState};

export type PlacedDeposit = {
  /** The stable ID as text; one ID, however many pieces of crust hold it today. */
  readonly id: string;
  readonly deposit: DepositDescriptor;
  readonly shape: FrameShape;
  /** Conservative: they include parts that a rift has given to another piece of crust. */
  readonly links: readonly PresentLink[];
  /** False when no piece of it holds a fluid today. */
  readonly holdsFluid: boolean;
  /** Null where today's crust was never part of the deposit's. */
  readonly at: (x: number, y: number, z: number, elevationMeters: number) => DepositAt | null;
};

/** True when one event came after another. */
function isLater(a: EventId, b: EventId): boolean {
  return a.step > b.step || (a.step === b.step && a.ordinal > b.ordinal);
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
  let slip = 0;
  for (const {throwMeters} of later) slip += throwMeters;

  const fills = new Map<number, FillState>();
  const links: PresentLink[] = [];
  let holdsFluid = false;
  for (const {crust: piece, carry} of frames.placements(crust, event.step)) {
    const fill = presentFill(deposit.fill, step => frames.upliftSince(piece, step));
    fills.set(piece, fill);
    if (fill.fluid !== 0) holdsFluid = true;
    const uplift = frames.upliftSince(piece, event.step);
    for (const {from, to, widthMeters, lowMeters, highMeters} of shape.links) {
      links.push({
        crust: piece,
        from: carry(from),
        to: carry(to),
        widthMeters,
        lowMeters: lowMeters + uplift - slip,
        highMeters: highMeters + uplift + slip,
      });
    }
  }
  return {
    id: depositId(deposit, formationCellLevel),
    deposit,
    shape,
    links,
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
  // The straight line passes under the curved ground by at most length² / 8 radii; a metre covers
  // what height above the radius adds.
  const sag = squared / (8 * Math.sqrt(from.x * from.x + from.y * from.y + from.z * from.z));
  const reach = widthMeters + within + sag + 1;
  return ex * ex + ey * ey + ez * ez <= reach * reach;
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
