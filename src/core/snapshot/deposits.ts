// What a snapshot's deposits refer to, and what they are called.
import {cellAt} from '../partition/quadtree.ts';
import type {DepositDescriptor, EventId, GlobalSnapshot} from './format.ts';
import {pointDirection} from './frames.ts';
import {featureIdToString, networkIdToString} from './ids.ts';
import {SnapshotError} from './schema.ts';

function sameEvent(a: EventId, b: EventId): boolean {
  return a.step === b.step && a.ordinal === b.ordinal;
}

/**
 * The stable ID of a deposit, as text: a cavity network's, or a regional feature's with the
 * formation cell its anchor lies in. A feature that a rift has split keeps its one ID.
 */
export function depositId(deposit: DepositDescriptor, formationCellLevel: number): string {
  const {owner} = deposit;
  if (owner.kind === 'network') return networkIdToString(owner);
  const formationCell = cellAt(pointDirection(deposit.anchor), formationCellLevel);
  return featureIdToString({event: owner.event, formationCell, family: owner.family, index: owner.index});
}

/**
 * Checks that events and deposits refer to what exists.
 *
 * It looks at the snapshot alone. That a network lies in the domain its ID names is checked against the
 * drainage graph, by `assertNetworkDomains` when a planet is opened; its sub-basin only where
 * `assertNetworkSubBasins` is called. Both are in drainage/networks.ts.
 *
 * @throws {SnapshotError} for two events with one ID, a deposit without its event or on another
 * crust, a fill history out of order or before the deposit formed, or a passage to no node.
 */
export function assertDeposits(snapshot: GlobalSnapshot, formationCellLevel: number): void {
  const {events, deposits, steps} = snapshot;
  events.forEach((event, i) => {
    if (event.id.step > steps) throw new SnapshotError(`event ${i} happens after the last step`);
    if (events.findIndex(other => sameEvent(other.id, event.id)) !== i) {
      throw new SnapshotError(`two events are both (${event.id.step}, ${event.id.ordinal})`);
    }
  });
  const ids = new Set<string>();
  for (const deposit of deposits) {
    const where = `deposit "${deposit.name}"`;
    const {owner, shape, fill} = deposit;
    const event = events.find(candidate => sameEvent(candidate.id, owner.event));
    if (event?.kind !== (owner.kind === 'network' ? 'solution' : 'mineralization')) {
      throw new SnapshotError(`${where} names no event that could have formed it`);
    }
    if (event.crust !== deposit.crust) throw new SnapshotError(`${where} is on another crust than its event`);
    if (owner.kind === 'network' && deposit.storage !== 'cavity') throw new SnapshotError(`${where} is a network but no cavity`);
    const id = depositId(deposit, formationCellLevel);
    if (ids.has(id)) throw new SnapshotError(`${where} has the ID of another deposit`);
    ids.add(id);
    fill.forEach((entry, i) => {
      if (entry.step > steps || entry.step < (fill[i - 1]?.step ?? owner.event.step)) {
        throw new SnapshotError(`${where} has a fill history out of order`);
      }
    });
    if (shape.kind === 'passages') {
      for (const link of shape.links) {
        if (link[0] >= shape.nodes.length || link[1] >= shape.nodes.length || link[0] === link[1]) {
          throw new SnapshotError(`${where} links to a node that does not exist`);
        }
      }
    } else if (!(shape.topMeters > shape.bottomMeters)) {
      throw new SnapshotError(`${where} has its top below its bottom`);
    }
  }
}
