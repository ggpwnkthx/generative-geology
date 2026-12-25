// What a surface query needs besides its own arguments: the planet and a source of refinements.
//
// The core keeps no cache. `surfaceContext(planet)` runs a refinement job each time a call needs
// one; a caller that passes a store keeps the results, and may drop them at any time. Either way
// every value is the same, because a job is a pure function of the planet and an ID.
import {refineDomain} from '../../drainage/refine-domain.ts';
import {refineSubBasin} from '../../drainage/refine-sub-basin.ts';
import type {DomainRefinement, Refinements, SubBasinRefinement} from '../../drainage/refinement.ts';
import {subBasinIdToString, domainIdToString} from '../../snapshot/ids.ts';
import type {Planet} from '../planet.ts';
import type {VolumeEdits} from '../volume/state.ts';

export type SurfaceContext = {
  readonly planet: Planet;
  readonly refinements: Refinements;
  /**
   * The digging done so far, none when absent. It never moves the ground's height. It opens the
   * ground, which a surface sample shows as the material `void`.
   */
  readonly edits?: VolumeEdits;
};

/**
 * Where a caller keeps refinements of one planet, by the text form of their ID. A `Map` will do.
 * `get` may forget anything, and must otherwise return what was set under that ID.
 */
export type RefinementStore = {
  readonly get: (id: string) => DomainRefinement | SubBasinRefinement | undefined;
  readonly set: (id: string, refinement: DomainRefinement | SubBasinRefinement) => unknown;
};

/** The core's own refinement jobs, through a caller's store when there is one. */
export function refinementsOf(planet: Planet, store?: RefinementStore): Refinements {
  const domain = (id: number): DomainRefinement => {
    const name = domainIdToString(id);
    const known = store?.get(name);
    if (known !== undefined) return known as DomainRefinement;
    const refined = refineDomain(planet, id);
    store?.set(name, refined);
    return refined;
  };
  return {
    domain,
    subBasin: id => {
      const name = subBasinIdToString(id);
      const known = store?.get(name);
      if (known !== undefined) return known as SubBasinRefinement;
      const refined = refineSubBasin(planet, id, domain(id.domain));
      store?.set(name, refined);
      return refined;
    },
  };
}

export function surfaceContext(planet: Planet, store?: RefinementStore): SurfaceContext {
  return {planet, refinements: refinementsOf(planet, store)};
}
