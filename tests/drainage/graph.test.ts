// The drainage graph: what it says about the slice, and that a contradictory one is refused.
import {describe, expect, test} from 'bun:test';
import {
  MIN_SAMPLES_PER_DOMAIN,
  SnapshotError,
  domainAt,
  domainIdFromString,
  domainIdToString,
  drainageHash,
  networkIdFromString,
  networkIdToString,
  readDrainageGraph,
  subBasinAt,
  subBasinIdFromString,
  subBasinIdToString,
} from '@planet/core';
import {SLICE_DATA, SLICE_DRAINAGE, openSlice} from '../fixtures/slice/index.ts';
import {LOWLAND, UPLAND, place, sliceContext} from '../fixtures/slice/places.ts';

type Draft = {
  rivers: {nodes: {bedMeters: number}[]}[];
  domains: {
    kind: string;
    drainsTo: number | null;
    samples: {sample: number; downstream: number | null}[];
    inflows: {river: number; node: number}[];
    outlet: {river: number; node: number};
  }[];
};

/** The slice's graph with one thing changed. */
function altered(change: (draft: Draft) => void): unknown {
  const draft = structuredClone(SLICE_DATA.drainage) as unknown as Draft;
  change(draft);
  return draft;
}

describe('the slice graph', () => {
  test('has two adjacent domains that join at one node of one river, the lower one coastal', () => {
    const [upland, lowland] = SLICE_DRAINAGE.domains;
    expect(SLICE_DRAINAGE.domains.length).toBe(2);
    expect([upland!.kind, upland!.drainsTo]).toEqual(['inland', LOWLAND]);
    expect([lowland!.kind, lowland!.drainsTo]).toEqual(['coastal', null]);
    expect(lowland!.inflows).toEqual([upland!.outlet]);
    for (const domain of SLICE_DRAINAGE.domains) expect(domain.samples.length).toBe(MIN_SAMPLES_PER_DOMAIN);
  });

  test('hashes by content', () => {
    expect(drainageHash(readDrainageGraph(structuredClone(SLICE_DATA.drainage)))).toBe(drainageHash(SLICE_DRAINAGE));
    const other = readDrainageGraph(altered(draft => void (draft.rivers[0]!.nodes[0]!.bedMeters += 1)));
    expect(drainageHash(other)).not.toBe(drainageHash(SLICE_DRAINAGE));
  });
});

describe('refused graphs', () => {
  const cases: [string, (draft: Draft) => void, RegExp][] = [
    ['a river that climbs', d => void (d.rivers[0]!.nodes[3]!.bedMeters = 900), /does not fall/],
    ['a sample in two domains', d => void (d.domains[0]!.samples[0]!.sample = d.domains[1]!.samples[0]!.sample), /two domains/],
    ['water that runs in a circle', d => void (d.domains[1]!.samples[1]!.downstream = d.domains[1]!.samples[0]!.sample), /circle/],
    ['water that leaves to nowhere', d => void (d.domains[0]!.samples[0]!.downstream = 9999), /no domain/],
    ['a join only one side knows', d => void (d.domains[1]!.inflows = []), /does not take in/],
    ['a join at different nodes', d => void (d.domains[1]!.inflows[0]!.node = 6), /does not take in/],
    ['an inland domain that drains to the sea', d => void (d.domains[0]!.drainsTo = null), /coastal/],
    ['too few samples to outline a domain', d => void d.domains[0]!.samples.pop(), /fewer than/],
    ['an unknown field', d => void Object.assign(d, {extra: 1}), /unknown field/],
  ];
  for (const [name, change, message] of cases) {
    test(name, () => {
      expect(() => readDrainageGraph(altered(change))).toThrow(SnapshotError);
      expect(() => readDrainageGraph(altered(change))).toThrow(message);
    });
  }
});

describe('identifiers', () => {
  test('places resolve to a domain and a sub-basin, and open sea to neither', () => {
    const {planet, refinements} = sliceContext();
    expect(domainAt(planet, place(3.4, 45))).toBe(UPLAND);
    expect(domainAt(planet, place(0.6, 45))).toBe(LOWLAND);
    // The coastal domain reaches past the shore at about -0.45, and ends before the deep sea.
    expect(domainAt(planet, place(-0.9, 45))).toBe(LOWLAND);
    expect(domainAt(planet, place(-3, 45))).toBeNull();
    expect(domainAt(planet, place(-10, -100))).toBeNull();
    expect(subBasinAt(planet, refinements, place(-3, 45))).toBeNull();
    expect(subBasinAt(planet, refinements, place(0.6, 45))?.domain).toBe(LOWLAND);
  });

  test('resolving needs no refinement of the other domain', () => {
    const planet = openSlice();
    const asked: number[] = [];
    const {refinements} = sliceContext();
    const watched = {...refinements, domain: (id: number) => (asked.push(id), refinements.domain(id))};
    subBasinAt(planet, watched, place(0.6, 45));
    expect(asked).toEqual([LOWLAND]);
  });

  test('each ID has one text form, and every other text is refused', () => {
    expect(domainIdToString(2)).toBe('d00000002');
    expect(domainIdFromString('d00000002')).toBe(2);
    const id = {domain: 2, subBasin: 131};
    expect(subBasinIdToString(id)).toBe('s000000020083');
    expect(subBasinIdFromString('s000000020083')).toEqual(id);
    const network = {...id, event: {step: 118, ordinal: 3}, index: 7};
    expect(networkIdToString(network)).toBe('n00000002008300076000030007');
    expect(networkIdFromString(networkIdToString(network))).toEqual(network);
    for (const text of ['d00000000', 'd2', 's00000002', 'd0000000A', 'D00000002', 'd00000002 ']) {
      expect(() => (text.startsWith('s') ? subBasinIdFromString(text) : domainIdFromString(text))).toThrow();
    }
    expect(() => subBasinIdToString({domain: 2, subBasin: 65536})).toThrow();
    expect(() => domainIdToString(0)).toThrow();
  });
});
