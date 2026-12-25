// The hand-written slice, read and opened the way the service will do it. README.md draws the map.
import {
  DEV_SEED,
  describePlanet,
  normalizeSeed,
  openPlanet,
  readDrainageGraph,
  readSnapshot,
  type DrainageGraph,
  type GlobalSnapshot,
  type Planet,
  type PlanetDescriptor,
} from '../../../src/core/index.ts';
import drainageData from './drainage.json' with {type: 'json'};
import snapshotData from './snapshot.json' with {type: 'json'};
import tunnelData from './tunnels.json' with {type: 'json'};

/** The slice is a `dev` planet of the development seed. */
export const SLICE_DESCRIPTOR: PlanetDescriptor = describePlanet(normalizeSeed(DEV_SEED), 'dev');

export const SLICE_SNAPSHOT: GlobalSnapshot = readSnapshot(snapshotData);
export const SLICE_DRAINAGE: DrainageGraph = readDrainageGraph(drainageData);

/** The parsed JSON as it stands in the files, for tests that change something before reading it. */
export const SLICE_DATA = {snapshot: snapshotData, drainage: drainageData} as const;

/**
 * A tunnel to dig: not part of the planet, but the edits a test or a demo makes on it. A path
 * point is [latitude, longitude, elevation in metres] today.
 */
export type SliceTunnel = {
  readonly name: string;
  readonly radiusMeters: number;
  readonly path: readonly (readonly [number, number, number])[];
};

export const SLICE_TUNNELS = tunnelData.tunnels as unknown as readonly SliceTunnel[];

/** Opens the slice. It takes a few milliseconds and shares nothing with an earlier call. */
export function openSlice(): Planet {
  return openPlanet(SLICE_DESCRIPTOR, SLICE_SNAPSHOT, SLICE_DRAINAGE);
}
