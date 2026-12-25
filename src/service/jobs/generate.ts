// Generation inside a worker: the core's functions, and what they read.
//
// A refinement takes a quarter of a second and everything else a few milliseconds, so refinements
// are jobs of their own, and a job that finds one missing does not make it. It answers with what it
// needs and is sent again. To find out everything it needs in one go, it carries on with a stand-in
// for each sub-basin that is missing, and what it makes that way is thrown away.
import {
  applyEdit,
  cavityBricks,
  cellBounds,
  domainIdToString,
  EditRefusedError,
  encodeProduct,
  openPlanet,
  refineDomain,
  refineSubBasin,
  requestBrick,
  requestFeatures,
  requestPatch,
  subBasinIdToString,
  type DomainRefinement,
  type NaturalBrick,
  type Planet,
  type Product,
  type SubBasinRefinement,
  type VolumeContext,
  type VolumeEdits,
} from '@planet/core';
import type {ProductRef} from '@planet/protocol';
import type {PlanetData} from '../planets.ts';
import type {
  EditJob,
  JobOutcome,
  JobRequest,
  PlaceholderChecksumJob,
  PlanetRef,
  ProductJob,
  RefinementList,
  RefinementTarget,
} from '../workers/protocol.ts';
import {BoundedMap} from './bounded.ts';
import {shareArrays} from './shared-memory.ts';

/** How many planets a worker keeps open. One is opened in a few milliseconds. */
const OPEN_PLANETS = 4;

/** How many natural bricks a worker keeps for a planet, of 164 kB each. Digging reads the same few again and again. */
const NATURAL_BRICKS = 128;

type OpenPlanet = {readonly planet: Planet; readonly naturalBricks: BoundedMap<NaturalBrick>};

/** Thrown to leave a job that cannot go on without a domain. */
class MissingDomain extends Error {}

/** Runs the jobs that need a planet. It keeps planets and natural bricks to save time, and nothing else. */
export class JobPlanets {
  readonly #data: readonly PlanetData[];
  readonly #open = new BoundedMap<OpenPlanet>(OPEN_PLANETS);

  constructor(data: readonly PlanetData[]) {
    this.#data = data;
  }

  run(job: Exclude<JobRequest, PlaceholderChecksumJob>): JobOutcome {
    const open = this.#planet(job.planet);
    const {planet} = open;
    switch (job.kind) {
      case 'refine': {
        const {target, domain} = job;
        if (target.kind === 'domain') return {ok: true, kind: 'refine', value: shareArrays(refineDomain(planet, target.domain))};
        if (domain === null) throw new Error('a sub-basin is refined from its domain, which was not given');
        return {ok: true, kind: 'refine', value: shareArrays(refineSubBasin(planet, target.id, domain))};
      }
      case 'cavities':
        return {ok: true, kind: 'cavities', value: cavityBricks(cellBounds(planet, job.cell), planet)};
      case 'product':
        return product(job, open);
      case 'edit':
        return edit(job, open);
    }
  }

  #planet({planetId, descriptor}: PlanetRef): OpenPlanet {
    const known = this.#open.get(planetId);
    if (known !== undefined) return known;
    const data = this.#data.find(({profile}) => profile === descriptor.parameters.name);
    if (data === undefined) throw new Error(`this service has no planet data for the ${descriptor.parameters.name} profile`);
    const open: OpenPlanet = {
      planet: openPlanet(descriptor, data.snapshot, data.drainage),
      naturalBricks: new BoundedMap(NATURAL_BRICKS),
    };
    this.#open.set(planetId, open);
    return open;
  }
}

function product({ref, edits, refinements}: ProductJob, open: OpenPlanet): JobOutcome {
  return withRefinements(open, edits, refinements, (context, used) => {
    const bytes = encodeProduct(generate(ref, context));
    // The fastest level: it packs these products as well as the slowest does.
    const packed = Bun.gzipSync(new Uint8Array(bytes), {level: 1});
    return {ok: true, kind: 'product', value: {packed, contentHash: sha256(bytes)}, used};
  });
}

/** The core's `contentHash`, from the runtime: ten times as fast, and a third of the time a brick takes otherwise. */
function sha256(bytes: Uint8Array): string {
  return new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
}

function generate(ref: ProductRef, context: VolumeContext): Product {
  switch (ref.type) {
    case 'patch':
      return requestPatch(ref.id, ref.channels, context);
    case 'brick':
      return requestBrick(ref.id, ref.channels, context);
    case 'features':
      return requestFeatures(ref.id, context.planet);
  }
}

function edit({operation, edits, refinements}: EditJob, open: OpenPlanet): JobOutcome {
  return withRefinements(open, edits, refinements, (context, used) => {
    try {
      return {ok: true, kind: 'edit', value: applyEdit(operation, context), used};
    } catch (error) {
      if (error instanceof EditRefusedError) return {ok: true, kind: 'refused', reason: error.message};
      throw error;
    }
  });
}

/** Does something with the given refinements, or finds out which others it needs. */
function withRefinements(
  {planet, naturalBricks}: OpenPlanet,
  edits: VolumeEdits,
  refinements: RefinementList,
  run: (context: VolumeContext, used: readonly string[]) => JobOutcome,
): JobOutcome {
  const given = new Map(refinements);
  const used = new Set<string>();
  const missing = new Map<string, RefinementTarget>();
  const domain = (id: number): DomainRefinement => {
    const name = domainIdToString(id);
    used.add(name);
    const known = given.get(name);
    if (known !== undefined) return known as DomainRefinement;
    missing.set(name, {kind: 'domain', domain: id});
    throw new MissingDomain(name);
  };
  const context: VolumeContext = {
    planet,
    edits,
    refinements: {
      domain,
      subBasin: id => {
        const name = subBasinIdToString(id);
        used.add(name);
        const known = given.get(name);
        if (known !== undefined) return known as SubBasinRefinement;
        missing.set(name, {kind: 'sub-basin', id});
        // The stand-in: the domain's samples cover the sub-basin, and only the heights are wrong.
        const {fields, own, bed, receiver, flow} = domain(id.domain);
        return {id, fields, own, bed, receiver, flow};
      },
    },
    naturalBricks: {
      get: name => naturalBricks.get(name),
      // Once a stand-in has been used, a brick may have been made with it.
      set: (name, brick) => {
        if (missing.size === 0) naturalBricks.set(name, brick);
      },
    },
  };
  const names: string[] = [];
  let outcome: JobOutcome;
  try {
    outcome = run(context, names);
  } catch (error) {
    // Whatever went wrong with a stand-in says nothing about the job.
    if (missing.size === 0) throw error;
    outcome = {ok: true, kind: 'needs', targets: []};
  }
  if (missing.size > 0) return {ok: true, kind: 'needs', targets: [...missing.values()]};
  names.push(...used);
  return outcome;
}
