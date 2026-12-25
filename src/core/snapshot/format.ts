// The global snapshot: everything a planet's local generation starts from.
//
// World creation writes one snapshot; local detail reads it and never solves anything global
// again. The slice in tests/fixtures/slice is a snapshot written by hand. The core receives it as
// data and reads no file.
//
// TIME. Step 0 is the start of the history and step `steps` is today. Motion and uplift of step s
// happen between s - 1 and s.
//
// PLACE. A point is [latitude, longitude] in degrees, in the planet-fixed frame. Where something
// *happened* is given in its crust's frame: where that crust stood at the step of the event. The
// plates' rotations carry it to the present; see frames.ts. Elevations of an event are above the
// sea level of today and are carried by the crust's uplift in the same way.
import {CanonicalWriter} from '../encoding/bytes.ts';
import {contentHash} from '../encoding/hash.ts';
import {PROFILE_NAMES} from '../parameters.ts';
import {MATERIAL_NAMES} from '../terrain/materials.ts';
import {
  byKind,
  integer,
  list,
  nullable,
  number,
  oneOf,
  record,
  text,
  tuple,
  type Shape,
  type Shaped,
} from './schema.ts';

export const SNAPSHOT_FORMAT = 1;

/** [latitude, longitude] in degrees. */
export const POINT = tuple(number(-90, 90), number(-180, 180));
export type GeoPoint = Shaped<typeof POINT>;

const METRES = number(-20_000, 20_000);
const LENGTH = number(0, 40_000_000);
const STEP = integer(0, 100_000);
const ID = integer(1);

/**
 * How a plate turns: runs of steps that share one rotation, from the plate's first step to today.
 * A run of one step each is the general case; `rotation` is a quaternion [w, x, y, z] and is
 * normalized when it is read.
 */
const MOTION = list(record([['steps', integer(1)], ['rotation', tuple(number(-1, 1), number(-1, 1), number(-1, 1), number(-1, 1))]]), 1);

const PLATE = record([['id', ID], ['name', text], ['firstStep', STEP], ['motion', MOTION]]);

/**
 * A piece of crust with an ID that never changes. A rift ends its crust and starts two children,
 * which inherit every earlier event. `uplift` is how far its rock rose in each step, recorded
 * separately from the elevation of its surface.
 */
const CRUST = record([
  ['id', ID],
  ['name', text],
  ['parent', nullable(ID)],
  ['plate', ID],
  ['firstStep', STEP],
  ['uplift', list(record([['steps', integer(1)], ['metersPerStep', number(-10_000, 10_000)]]), 1)],
]);

/** (step, ordinal): the ordinal separates events of one step and gives their order. */
const EVENT_ID = record([['step', STEP], ['ordinal', integer()]]);
export type EventId = Shaped<typeof EVENT_ID>;

/** A surface of slip. The rock on the left of the trace went up by the throw, the right down. */
const FAULT = record([
  ['kind', oneOf(['fault'])],
  ['id', EVENT_ID],
  ['crust', ID],
  ['trace', list(POINT, 2)],
  ['throwMeters', number(0, 20_000)],
  /** The offset fades to nothing this far from the trace. */
  ['reachMeters', LENGTH],
]);

/**
 * A split along the great circle through two points. Crust left of the direction from the first
 * to the second becomes `left`, the rest `right`; what opens between them is `fill`.
 */
const RIFT = record([
  ['kind', oneOf(['rift'])],
  ['id', EVENT_ID],
  ['crust', ID],
  ['from', POINT],
  ['to', POINT],
  ['left', ID],
  ['right', ID],
  ['fill', ID],
]);

/** An event that formed deposits; the deposits name it. */
const DEPOSITION = (kind: 'mineralization' | 'solution') =>
  record([['kind', oneOf([kind])], ['id', EVENT_ID], ['crust', ID], ['centre', POINT], ['radiusMeters', LENGTH]]);

const EVENT = byKind(['fault', 'rift', 'mineralization', 'solution'], {
  fault: FAULT,
  rift: RIFT,
  mineralization: DEPOSITION('mineralization'),
  solution: DEPOSITION('solution'),
});

/**
 * A deposit's stable identity. A regional feature's formation cell is not written: it is the cell
 * that holds the anchor, in the event's crust frame.
 */
const DEPOSIT_OWNER = byKind(['feature', 'network'], {
  feature: record([['kind', oneOf(['feature'])], ['event', EVENT_ID], ['family', oneOf(['vein', 'intrusion', 'halo'])], ['index', integer()]]),
  network: record([['kind', oneOf(['network'])], ['event', EVENT_ID], ['domain', ID], ['subBasin', integer()], ['index', integer()]]),
});

const DEPOSIT_SHAPE = byKind(['sheet', 'passages'], {
  /** A slab that follows a trace, such as a vein: vertical, or leaning to the left of the trace. */
  sheet: record([
    ['kind', oneOf(['sheet'])],
    ['trace', list(POINT, 2)],
    ['thicknessMeters', number(0, 1_000)],
    ['dipDegrees', number(1, 90)],
    ['topMeters', METRES],
    ['bottomMeters', METRES],
  ]),
  /** Round passages between nodes; the radius runs linearly from one node to the next. */
  passages: record([
    ['kind', oneOf(['passages'])],
    ['nodes', list(record([['point', POINT], ['elevationMeters', METRES], ['radiusMeters', number(0.5, 1_000)]]), 1)],
    ['links', list(tuple(integer(), integer()))],
  ]),
});

/** What can fill a deposit. */
export const SUBSTANCES = ['air', 'water', 'lava', 'ore', 'calcite', 'basalt'] as const;
export type Substance = (typeof SUBSTANCES)[number];

/**
 * One deposit: a body of ore, a fluid in pores, a flooded cavity and a cave differ only in the
 * values here. The present state follows from the fill history and is not written.
 */
const DEPOSIT = record([
  ['name', text],
  ['owner', DEPOSIT_OWNER],
  ['crust', ID],
  /** Where it formed: this decides the formation cell. */
  ['anchor', POINT],
  ['host', oneOf(MATERIAL_NAMES)],
  ['storage', oneOf(['solid', 'pore', 'cavity'])],
  ['shape', DEPOSIT_SHAPE],
  /** In order of step. A level of null fills the whole shape; levels are elevations at that step. */
  ['fill', list(record([['step', STEP], ['substance', oneOf(SUBSTANCES)], ['levelMeters', nullable(METRES)]]), 1)],
]);

/** One sample of the global model, about one global spacing from the next. */
const GLOBAL_SAMPLE = record([
  ['id', integer()],
  ['point', POINT],
  ['elevationMeters', METRES],
  ['crustAgeSteps', STEP],
]);

const SNAPSHOT = record([
  ['format', integer(SNAPSHOT_FORMAT, SNAPSHOT_FORMAT)],
  ['name', text],
  ['profile', oneOf(PROFILE_NAMES)],
  /** Steps of history; the last one is the present. */
  ['steps', integer(1, 100_000)],
  ['seaLevelMeters', METRES],
  /** The elevation and crust age where no sample is near. */
  ['background', record([['elevationMeters', METRES], ['crustAgeSteps', STEP]])],
  /** Two points along the spreading ridge. Seabed hills are drawn out along that direction. */
  ['ridge', tuple(POINT, POINT)],
  ['samples', list(GLOBAL_SAMPLE, 1)],
  ['plates', list(PLATE, 1)],
  ['crusts', list(CRUST, 1)],
  /** Rock layers from the top down, each reaching down to `baseMeters` today, faults undone. */
  ['strata', list(record([['material', oneOf(MATERIAL_NAMES)], ['baseMeters', number(-1e9, 20_000)]]), 1)],
  /** The rock that fills a rift, whatever the depth. */
  ['riftFill', oneOf(MATERIAL_NAMES)],
  ['events', list(EVENT)],
  ['deposits', list(DEPOSIT)],
]);

export type Plate = Shaped<typeof PLATE>;
export type Crust = Shaped<typeof CRUST>;
export type FaultEvent = Shaped<typeof FAULT>;
export type RiftEvent = Shaped<typeof RIFT>;
export type CrustEvent = Shaped<typeof EVENT>;
export type DepositOwner = Shaped<typeof DEPOSIT_OWNER>;
export type DepositShape = Shaped<typeof DEPOSIT_SHAPE>;
export type DepositDescriptor = Shaped<typeof DEPOSIT>;
export type GlobalSample = Shaped<typeof GLOBAL_SAMPLE>;
export type GlobalSnapshot = Shaped<typeof SNAPSHOT>;

/**
 * Checks the shape of snapshot data and returns it typed. How the parts refer to one another is
 * checked by `openPlanet`, which needs all of them anyway.
 *
 * @throws {SnapshotError} naming the first value that does not fit.
 */
export function readSnapshot(data: unknown): GlobalSnapshot {
  return SNAPSHOT.read(data, 'snapshot');
}

/** The canonical bytes of a value of a shape. */
export function canonicalBytes<T>(shape: Shape<T>, value: T): Uint8Array {
  const writer = new CanonicalWriter();
  shape.write(writer, value);
  return writer.finish();
}

/** SHA-256 of the canonical bytes of a snapshot, as hexadecimal. */
export function snapshotHash(snapshot: GlobalSnapshot): string {
  return contentHash(canonicalBytes(SNAPSHOT, snapshot));
}
