// Worlds in one file, so that they survive a restart. For development and the fixtures.
//
// It is not the durable store of BUILD_PLAN.md, "Persist durably", which sprints 21 and 22 bring:
// the file is written as a whole, up to a second after a change, so a crash can lose what was
// answered in that second. Deleting a world is the exception and is on the disk before it is
// answered, because a deleted world must not come back. Accounts are not in here.
//
// What is written is what cannot be computed again: worlds with their owners, the log of edits with
// what each one changed, the fluid bodies, the rejections and the tombstones. The index is rebuilt
// from the log, and products are generated. Everything read is data from outside and is checked; one
// thing wrong with it and the service does not start, and the file is left as it is.
import {closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync} from 'node:fs';
import {dirname} from 'node:path';
import {
  describePlanet,
  digBricks,
  GENERATOR_VERSION,
  isBrickId,
  isPatchId,
  isProfileName,
  networkIdFromString,
  networkIdToString,
  planetId as planetIdOf,
  type BrickId,
  type FluidBody,
  type PatchId,
  type ProfileName,
  type ProfileParameters,
} from '@planet/core';
import {
  decodeBase64,
  encodeBase64,
  formatRevision,
  isId,
  isRevision,
  isSupportedEditSchemaVersion,
  parseBrickId,
  parseOperation,
  parseProductIdentity,
  revisionEquals,
} from '@planet/protocol';
import {recordEdit} from '../edits/index.ts';
import type {AppliedEdit, WorldState} from '../edits/state.ts';
import {newWorldState, type WorldStore} from '../edits/world.ts';
import type {StoredBytes} from '../limits/storage.ts';
import type {Tombstone, TombstoneStore} from './tombstones.ts';

/** The version of the file's layout. A file with another one is refused. */
export const WORLD_FILE_FORMAT = 1;

/** How long after a change the file is written, with every other change made meanwhile. */
const SAVE_DELAY_MS = 1_000;

/** The hash of the planet data each profile has: see `planetDataHash`. */
export type PlanetHashes = ReadonlyMap<ProfileName, string>;

/** Thrown when a file is not one this service can go on from. */
export class WorldFileError extends Error {
  constructor(path: string, reason: string) {
    super(`cannot use the worlds in ${path}: ${reason}`);
    this.name = 'WorldFileError';
  }
}

export type SavedWorlds = {
  readonly worlds: readonly {readonly state: WorldState; readonly storedBytes: number}[];
  readonly tombstones: readonly Tombstone[];
};

type Stores = {readonly worlds: WorldStore; readonly tombstones: TombstoneStore; readonly storedBytes: StoredBytes};

export class WorldFile {
  readonly #path: string;
  readonly #planets: PlanetHashes;
  readonly #stores: Stores;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(path: string, planets: PlanetHashes, stores: Stores) {
    this.#path = path;
    this.#planets = planets;
    this.#stores = stores;
  }

  /** Something changed: the file is written soon. */
  changed(): void {
    this.#timer ??= setTimeout(() => {
      this.#timer = null;
      try {
        this.save();
      } catch (error) {
        // The worlds are still here, and the next change tries again.
        console.error(`the worlds could not be saved: ${(error as Error).message}`);
      }
    }, SAVE_DELAY_MS);
  }

  /** Writes the file now. When this returns it is on the disk; when it throws, the old one is. */
  save(): void {
    const {worlds, tombstones, storedBytes} = this.#stores;
    const data = {
      format: WORLD_FILE_FORMAT,
      planets: Object.fromEntries(this.#planets),
      worlds: worlds.states().map(state => writeWorld(state, storedBytes.count(state))),
      tombstones: tombstones.all(),
    };
    writeAtomically(this.#path, JSON.stringify(data));
    // Only now: a save that failed leaves the one that is planned to try again.
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }
}

/** Replaces a file as a whole: whatever happens, there is the old one or the new one under its name. */
function writeAtomically(path: string, text: string): void {
  const beside = `${path}.tmp`;
  const file = openSync(beside, 'w', 0o600);
  try {
    const bytes = Buffer.from(text);
    for (let at = 0; at < bytes.length; ) at += writeSync(file, bytes, at);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(beside, path);
  // The new name has to reach the disk as well.
  const directory = openSync(dirname(path), 'r');
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

function writeWorld({world, applied, outcomes, edits}: WorldState, storedBytes: number): object {
  const rejected = [...outcomes].flatMap(([editId, {outcome, schemaVersion}]) =>
    outcome.status === 'rejected' ? [{editId, schemaVersion, reason: outcome.reason}] : [],
  );
  return {
    worldId: world.worldId,
    ownerId: world.ownerId,
    profile: world.profile,
    generatorVersion: world.descriptor.generatorVersion,
    seed: encodeBase64(world.descriptor.seed),
    planetId: world.planetId,
    storedBytes,
    // Which bricks a dig takes follows from the dig alone.
    edits: [...applied.values()].map(({bricks: _bricks, ...edit}) => edit),
    bodies: edits.bodies,
    rejected,
  };
}

/** Reads the file, or returns null when there is none. Throws `WorldFileError` for one that is not right. */
export function readWorldFile(path: string, planets: PlanetHashes): SavedWorlds | null {
  if (!existsSync(path)) return null;
  try {
    return readSaved(JSON.parse(readFileSync(path, 'utf8')), planets);
  } catch (error) {
    throw new WorldFileError(path, (error as Error).message);
  }
}

type Fields = Readonly<Record<string, unknown>>;

function check(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(what);
}

function object(value: unknown, what: string): Fields {
  check(typeof value === 'object' && value !== null && !Array.isArray(value), `${what} is not an object`);
  return value as Fields;
}

function list<T>(value: unknown, what: string, read: (entry: unknown) => T): T[] {
  check(Array.isArray(value), `${what} is not a list`);
  return value.map(read);
}

function count(value: unknown, what: string): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0, `${what} is not a count`);
  return value;
}

function id(value: unknown, what: string): string {
  check(isId(value), `${what} is not an identifier`);
  return value;
}

function text(value: unknown, what: string): string {
  check(typeof value === 'string', `${what} is not text`);
  return value;
}

function readSaved(data: unknown, planets: PlanetHashes): SavedWorlds {
  const file = object(data, 'the file');
  check(file['format'] === WORLD_FILE_FORMAT, `its format is ${JSON.stringify(file['format'])}, not ${WORLD_FILE_FORMAT}`);
  const hashes = object(file['planets'], 'the planet data');

  const tombstones = list(file['tombstones'], 'the tombstones', entry => {
    const tombstone = object(entry, 'a tombstone');
    return {
      worldId: id(tombstone['worldId'], 'a deleted world'),
      ownerId: text(tombstone['ownerId'], 'the owner of a deleted world'),
      deletedAt: count(tombstone['deletedAt'], 'the time a world was deleted'),
    };
  });
  const taken = new Set<string>();
  const claim = (worldId: string): void => {
    check(!taken.has(worldId), `world ${worldId} is there twice, or is deleted as well`);
    taken.add(worldId);
  };
  for (const {worldId} of tombstones) claim(worldId);

  const worlds = list(file['worlds'], 'the worlds', entry => {
    const world = readWorld(object(entry, 'a world'));
    const {worldId, profile} = world.state.world;
    claim(worldId);
    // Null when the world was saved by a service that could not generate its planet.
    const saved = hashes[profile] ?? null;
    check(
      saved === null || saved === planets.get(profile),
      `world ${worldId} was made with other planet data for the ${profile} profile than this service has`,
    );
    return world;
  });
  return {worlds, tombstones};
}

function readWorld(fields: Fields): SavedWorlds['worlds'][number] {
  const worldId = id(fields['worldId'], 'a world');
  try {
    const profile = fields['profile'];
    check(typeof profile === 'string' && isProfileName(profile), 'its profile is unknown');
    check(
      fields['generatorVersion'] === GENERATOR_VERSION,
      `it needs generator ${JSON.stringify(fields['generatorVersion'])}, and this is ${GENERATOR_VERSION}`,
    );
    const seed = decodeBase64(text(fields['seed'], 'its seed'));
    check(seed !== null, 'its seed is not base64');
    const descriptor = describePlanet(seed, profile);
    const planetId = planetIdOf(descriptor);
    check(fields['planetId'] === planetId, 'its planetId is not the one of its seed and profile');
    const {parameters} = descriptor;
    const ownerId = text(fields['ownerId'], 'its owner');
    check(ownerId !== '', 'it has no owner');

    const state = newWorldState({worldId, ownerId, descriptor, planetId, profile, dev: profile === 'dev'});
    for (const entry of list(fields['edits'], 'its edits', edit => readEdit(object(edit, 'an edit'), parameters))) {
      const {epoch, sequence} = state.head.revision;
      check(!state.outcomes.has(entry.editId), `edit ${entry.editId} is there twice`);
      check(
        revisionEquals(entry.revision, {epoch, sequence: sequence + 1}),
        `revision ${formatRevision(entry.revision)} comes after ${epoch}.${sequence}`,
      );
      recordEdit(state, entry);
      state.head = {revision: entry.revision, latestEditId: entry.editId};
    }
    const digs = [...state.applied.values()].map(({operation}) => operation);
    state.edits = {digs, bodies: readBodies(fields['bodies'], state)};
    for (const entry of list(fields['rejected'], 'its rejections', value => object(value, 'a rejection'))) {
      const editId = id(entry['editId'], 'a rejected edit');
      check(!state.outcomes.has(editId), `edit ${editId} is there twice`);
      state.outcomes.set(editId, {
        outcome: {status: 'rejected', reason: text(entry['reason'], 'the reason of a rejection')},
        schemaVersion: schemaVersion(entry['schemaVersion']),
      });
    }
    return {state, storedBytes: count(fields['storedBytes'], 'its size')};
  } catch (error) {
    throw new Error(`world ${worldId}: ${(error as Error).message}`, {cause: error});
  }
}

function schemaVersion(value: unknown): number {
  check(isSupportedEditSchemaVersion(value), `the edit schema version ${JSON.stringify(value)} is unknown`);
  return value;
}

function readEdit(fields: Fields, parameters: ProfileParameters): AppliedEdit {
  const editId = id(fields['editId'], 'an edit');
  const revision = fields['revision'];
  check(isRevision(revision), `edit ${editId} has no revision`);
  const operation = parseOperation(fields['operation']);
  check(operation.ok, `edit ${editId} is unreadable`);
  return {
    editId,
    revision,
    schemaVersion: schemaVersion(fields['schemaVersion']),
    operation: operation.value,
    // This refuses a dig that could never have been applied.
    bricks: digBricks(operation.value, parameters),
    fluidBricks: list(fields['fluidBricks'], `the fluid of edit ${editId}`, readBrick),
    patches: list(fields['patches'], `the patches of edit ${editId}`, entry => readPatch(entry, parameters)),
  };
}

function readBrick(value: unknown): BrickId {
  const brick = parseBrickId(value);
  check(brick !== null && isBrickId(brick), 'an edit changed a brick that does not exist');
  return brick;
}

function readPatch(value: unknown, {finestPatchLevel}: ProfileParameters): PatchId {
  const identity = parseProductIdentity({type: 'patch', id: value});
  check(
    identity?.type === 'patch' && isPatchId(identity.id) && identity.id.level <= finestPatchLevel,
    'an edit opened a patch that does not exist',
  );
  return identity.id;
}

function readBodies(value: unknown, {applied}: WorldState): FluidBody[] {
  const names = new Set([...applied.values()].map(({revision}) => formatRevision(revision)));
  const digs = new Set<number>();
  const networks = new Set<string>();
  return list(value, 'its fluid bodies', entry => {
    const body = object(entry, 'a fluid body');
    const {fluid, levelMeters, volumeM3} = body;
    const name = text(body['id'], 'the ID of a fluid body');
    // Each edit leaves at most one.
    check(names.delete(name), `the fluid body ${name} is not one an edit made`);
    check(fluid === 'water' || fluid === 'lava', `the fluid body ${name} holds an unknown fluid`);
    check(typeof levelMeters === 'number' && Number.isFinite(levelMeters), `the fluid body ${name} has no level`);
    check(
      volumeM3 === null || (typeof volumeM3 === 'number' && Number.isFinite(volumeM3) && volumeM3 >= 0),
      `the fluid body ${name} has no volume`,
    );
    let last = -1;
    const ownDigs = list(body['digs'], `the digs of the fluid body ${name}`, position => {
      const dig = count(position, 'a dig');
      check(dig > last && dig < applied.size && !digs.has(dig), `the digs of the fluid body ${name} are not in order`);
      last = dig;
      digs.add(dig);
      return dig;
    });
    const ownNetworks = list(body['networks'], `the cavities of the fluid body ${name}`, network => {
      const cavity = networkIdToString(networkIdFromString(text(network, 'a cavity')));
      check(!networks.has(cavity), `two fluid bodies hold the cavity ${cavity}`);
      networks.add(cavity);
      return cavity;
    });
    return {id: name, fluid, levelMeters, volumeM3, networks: ownNetworks, digs: ownDigs};
  });
}
