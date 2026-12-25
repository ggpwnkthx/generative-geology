// The planets this service can generate: a global snapshot and a drainage graph for a profile.
//
// The service does not make either yet; sprints 13 to 15 do. Until then they are data files in a
// directory named by the configuration, read once at startup. Every world of the profile uses them,
// whatever its seed, which decides the detail only. The files are data from outside, so the core
// validates them, and they are opened once here to show that they belong together.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {
  contentHash,
  describePlanet,
  drainageHash,
  openPlanet,
  readDrainageGraph,
  readSnapshot,
  snapshotHash,
  type DrainageGraph,
  type GlobalSnapshot,
  type ProfileName,
} from '@planet/core';

/** What a planet of one profile is opened from. Plain data, so it can be sent to a worker. */
export type PlanetData = {
  readonly profile: ProfileName;
  readonly snapshot: GlobalSnapshot;
  readonly drainage: DrainageGraph;
};

export const SNAPSHOT_FILE = 'snapshot.json';
export const DRAINAGE_FILE = 'drainage.json';

/** Reads a directory with a `snapshot.json` and a `drainage.json`. Throws when they cannot be used. */
export function readPlanetData(directory: string): PlanetData {
  const read = <T>(name: string, parse: (data: unknown) => T): T => {
    const path = join(directory, name);
    try {
      return parse(JSON.parse(readFileSync(path, 'utf8')));
    } catch (error) {
      throw new Error(`cannot use ${path}: ${(error as Error).message}`, {cause: error});
    }
  };
  const snapshot = read(SNAPSHOT_FILE, readSnapshot);
  const drainage = read(DRAINAGE_FILE, readDrainageGraph);
  try {
    openPlanet(describePlanet(new Uint8Array(0), snapshot.profile), snapshot, drainage);
  } catch (error) {
    throw new Error(`the planet data in ${directory} does not fit together: ${(error as Error).message}`, {cause: error});
  }
  return {profile: snapshot.profile, snapshot, drainage};
}

/**
 * Names planet data by its content.
 *
 * A planetId does not cover it: once snapshots are computed they follow from the descriptor, but
 * these are written by hand and can change under a world that was saved.
 */
export function planetDataHash({snapshot, drainage}: PlanetData): string {
  return contentHash(new TextEncoder().encode(`${snapshotHash(snapshot)} ${drainageHash(drainage)}`));
}
