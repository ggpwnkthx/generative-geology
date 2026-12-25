// What is checked about an edit before anything is done for it: how far it reaches, where it is, and
// how much work it makes.
import {BRICK_LEVEL, MAX_BRICK_INDEX, MIN_BRICK_INDEX, type BrickId, type ProfileParameters} from '@planet/core';
import type {EditOperation} from '@planet/protocol';
import {HALO_BRICKS} from '../edits/dependencies.ts';

/** True when every brick within `reach` of this one is on the lattice (docs/contracts/partition.md, "Bricks"). */
function onLattice({level, i, j, k}: BrickId, reach: number): boolean {
  return level === BRICK_LEVEL && [i, j, k].every(at => at - reach >= MIN_BRICK_INDEX && at + reach <= MAX_BRICK_INDEX);
}

/**
 * Why an edit can never be applied, or null when it can.
 *
 * The limit on reach is about digs. A fluid level names the bricks its body fills, which lie as far
 * apart as the cavity goes, and the protocol limits how many there are.
 */
export function editRefusal(operation: EditOperation, {maxEditReachBricks}: ProfileParameters): string | null {
  if (operation.kind === 'dig') {
    if (operation.reach > maxEditReachBricks) return `a dig may reach at most ${maxEditReachBricks} bricks`;
    return onLattice(operation.brick, operation.reach) ? null : 'the dig reaches beyond the brick lattice';
  }
  return operation.bricks.every(brick => onLattice(brick, 0)) ? null : 'the fluid body lies beyond the brick lattice';
}

/** How many products an edit may change, which is what the time it takes to apply goes with. */
export function editWork(operation: EditOperation): number {
  if (operation.kind === 'dig') return (2 * (operation.reach + HALO_BRICKS) + 1) ** 3;
  return operation.bricks.length * (2 * HALO_BRICKS + 1) ** 3;
}
