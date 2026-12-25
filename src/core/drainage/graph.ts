// The global drainage graph: which samples each domain groups, how water crosses them, and the
// rivers it follows.
//
// The graph fixes everything a domain needs from outside: where a river comes in and goes out, at
// what elevation, and with how much water. A domain is refined from that alone, so its upstream
// neighbours are never solved on demand. Where a river passes from one domain to the next is one
// node of one river, named by both, so the two cannot disagree about it.
import {contentHash} from '../encoding/hash.ts';
import {POINT, canonicalBytes, type GlobalSnapshot} from '../snapshot/format.ts';
import {SnapshotError, integer, list, nullable, number, oneOf, record, text, type Shaped} from '../snapshot/schema.ts';

export const DRAINAGE_FORMAT = 1;

const ID = integer(1);

/** A node of a river, by its position in the river's list. */
const RIVER_NODE_REF = record([['river', ID], ['node', integer()]]);

const RIVER = record([
  ['id', ID],
  ['name', text],
  [
    'nodes',
    list(
      record([
        ['point', POINT],
        /** The river's bed; the water stands `depthMeters` above it. Beds fall from node to node. */
        ['bedMeters', number(-20_000, 20_000)],
        ['depthMeters', number(0, 1_000)],
        ['halfWidthMeters', number(1, 10_000)],
        /** From the middle of the river to where its valley side meets the land around. */
        ['valleyMeters', number(10, 50_000)],
        ['dischargeM3s', number(0, 1e7)],
      ]),
      2,
    ),
  ],
]);

const DOMAIN = record([
  ['id', ID],
  ['name', text],
  /** A coastal domain reaches the sea and includes the seabed beside it. */
  ['kind', oneOf(['inland', 'coastal'])],
  /** The domain its outlet leads to; null when that is the sea. */
  ['drainsTo', nullable(ID)],
  ['runoffMetersPerYear', number(0.001, 100)],
  /** The global samples it groups, each with the one its water goes to; null for the sea. */
  ['samples', list(record([['sample', integer()], ['downstream', nullable(integer())]]), 1)],
  ['inflows', list(RIVER_NODE_REF)],
  ['outlet', RIVER_NODE_REF],
]);

const GRAPH = record([
  ['format', integer(DRAINAGE_FORMAT, DRAINAGE_FORMAT)],
  ['rivers', list(RIVER)],
  ['domains', list(DOMAIN)],
]);

export type River = Shaped<typeof RIVER>;
export type RiverNodeRef = Shaped<typeof RIVER_NODE_REF>;
export type DrainageDomain = Shaped<typeof DOMAIN>;
export type DrainageGraph = Shaped<typeof GRAPH>;

/** The fewest global samples that can outline a domain (docs/numbers.md, "Profiles"). */
export const MIN_SAMPLES_PER_DOMAIN = 16;

/**
 * Checks a drainage graph and returns it typed.
 *
 * @throws {SnapshotError} when it has the wrong shape, or when its parts contradict one another:
 * a sample in two domains, water that runs in a circle or leaves other than at the outlet, a river
 * that climbs, or two domains that disagree about where they join.
 */
export function readDrainageGraph(data: unknown): DrainageGraph {
  const graph = GRAPH.read(data, 'drainage');
  const rivers = new Map<number, River>();
  for (const river of graph.rivers) {
    if (rivers.has(river.id)) throw new SnapshotError(`river ${river.id} is listed twice`);
    rivers.set(river.id, river);
    for (let i = 1; i < river.nodes.length; i++) {
      if (!(river.nodes[i]!.bedMeters < river.nodes[i - 1]!.bedMeters)) {
        throw new SnapshotError(`river ${river.id} does not fall between nodes ${i - 1} and ${i}`);
      }
    }
    for (const node of river.nodes) {
      if (!(node.valleyMeters > node.halfWidthMeters)) {
        throw new SnapshotError(`river ${river.id} has a valley narrower than its channel`);
      }
    }
  }
  const nodeOf = (ref: RiverNodeRef, where: string): number => {
    const node = rivers.get(ref.river)?.nodes[ref.node];
    if (node === undefined) throw new SnapshotError(`${where}: there is no node ${ref.node} on river ${ref.river}`);
    return node.bedMeters;
  };

  const domains = new Map<number, DrainageDomain>();
  const domainOfSample = new Map<number, number>();
  const downstream = new Map<number, number | null>();
  for (const domain of graph.domains) {
    if (domains.has(domain.id)) throw new SnapshotError(`domain ${domain.id} is listed twice`);
    domains.set(domain.id, domain);
    if (domain.samples.length < MIN_SAMPLES_PER_DOMAIN) {
      throw new SnapshotError(`domain ${domain.id} has fewer than ${MIN_SAMPLES_PER_DOMAIN} samples to outline it`);
    }
    if ((domain.kind === 'coastal') !== (domain.drainsTo === null)) {
      throw new SnapshotError(`domain ${domain.id} must be coastal exactly when it drains to the sea`);
    }
    for (const entry of domain.samples) {
      if (domainOfSample.has(entry.sample)) throw new SnapshotError(`sample ${entry.sample} is in two domains`);
      domainOfSample.set(entry.sample, domain.id);
      downstream.set(entry.sample, entry.downstream);
    }
  }
  for (const domain of graph.domains) {
    const where = `domain ${domain.id}`;
    const outletBed = nodeOf(domain.outlet, where);
    for (const inflow of domain.inflows) {
      if (!(nodeOf(inflow, where) > outletBed)) throw new SnapshotError(`${where}: an inflow is not above the outlet`);
      const source = graph.domains.filter(
        other =>
          other.drainsTo === domain.id && other.outlet.river === inflow.river && other.outlet.node === inflow.node,
      );
      if (source.length !== 1) throw new SnapshotError(`${where}: an inflow is not the outlet of one upstream domain`);
    }
    if (domain.drainsTo !== null) {
      const {outlet} = domain;
      const next = domains.get(domain.drainsTo);
      if (!next?.inflows.some(inflow => inflow.river === outlet.river && inflow.node === outlet.node)) {
        throw new SnapshotError(`${where}: domain ${domain.drainsTo} does not take in its outlet`);
      }
    }
    let exits = 0;
    for (const entry of domain.samples) {
      const {downstream: next} = entry;
      const target = next === null ? null : domainOfSample.get(next);
      if (target === undefined) throw new SnapshotError(`${where}: sample ${entry.sample} drains to a sample in no domain`);
      if (target !== domain.id) {
        if (target !== domain.drainsTo) throw new SnapshotError(`${where}: sample ${entry.sample} drains to the wrong domain`);
        exits++;
      }
      let at: number | null = entry.sample;
      for (let steps = 0; at !== null; steps++) {
        if (steps > domainOfSample.size) throw new SnapshotError(`${where}: water from sample ${entry.sample} runs in a circle`);
        at = downstream.get(at) ?? null;
      }
    }
    if (exits === 0 || (domain.drainsTo !== null && exits !== 1)) {
      throw new SnapshotError(`${where} must leave through one sample, or reach the sea`);
    }
  }
  return graph;
}

/** Checks a graph against the snapshot whose samples it names. @throws {SnapshotError} */
export function assertGraphMatches(graph: DrainageGraph, snapshot: GlobalSnapshot): void {
  const known = new Set(snapshot.samples.map(sample => sample.id));
  for (const domain of graph.domains) {
    for (const {sample} of domain.samples) {
      if (!known.has(sample)) throw new SnapshotError(`domain ${domain.id} names sample ${sample}, which does not exist`);
    }
  }
}

/** SHA-256 of the canonical bytes of a graph, as hexadecimal. */
export function drainageHash(graph: DrainageGraph): string {
  return contentHash(canonicalBytes(GRAPH, graph));
}
