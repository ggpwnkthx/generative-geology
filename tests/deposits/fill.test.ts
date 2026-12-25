// What a fill history leaves in a deposit, whatever the deposit is.
import {describe, expect, test} from 'bun:test';
import {
  MATERIAL_NAMES,
  FLUID_NAMES,
  fluidAt,
  hardenedLevel,
  presentFill,
  solidAt,
  type DepositDescriptor,
} from '@planet/core';

const still = (): number => 0;
const history = (...entries: [number, DepositDescriptor['fill'][number]['substance'], number | null][]): DepositDescriptor['fill'] =>
  entries.map(([step, substance, levelMeters]) => ({step, substance, levelMeters}));
const material = (code: number): string => MATERIAL_NAMES[code]!;
const fluid = (code: number): string => FLUID_NAMES[code]!;

describe('a fill history', () => {
  test('without a level fills the whole shape, and air without a level empties it', () => {
    const full = presentFill(history([1, 'water', null]), still);
    expect([fluid(fluidAt(full, -1e6)), fluid(fluidAt(full, 1e6))]).toEqual(['water', 'water']);
    const drained = presentFill(history([1, 'water', null], [2, 'air', null]), still);
    expect([drained.fluid, fluid(fluidAt(drained, -1e6))]).toEqual([0, 'none']);
  });

  test('drains to a level, but air does not raise what already stands lower', () => {
    const half = presentFill(history([1, 'water', null], [2, 'air', 10]), still);
    expect([10, 10.01].map(elevation => fluid(fluidAt(half, elevation)))).toEqual(['water', 'none']);
    const lower = presentFill(history([1, 'water', 5], [2, 'air', 10]), still);
    expect([5, 5.01].map(elevation => fluid(fluidAt(lower, elevation)))).toEqual(['water', 'none']);
  });

  test('keeps what hardened in order, whatever flows in later', () => {
    const state = presentFill(history([1, 'calcite', 3], [2, 'ore', 8], [3, 'lava', null], [4, 'water', null]), still);
    expect([2, 3, 4, 8].map(elevation => material(solidAt(state, elevation)))).toEqual(['calcite', 'calcite', 'ore', 'ore']);
    expect([solidAt(state, 8.5), hardenedLevel(state), fluid(fluidAt(state, 9))]).toEqual([0, 8, 'water']);
  });

  test('is carried up by the rock from the step each entry came in', () => {
    const risen = presentFill(history([1, 'calcite', 3], [5, 'water', 10]), step => (step === 1 ? 100 : 40));
    expect([hardenedLevel(risen), risen.fluidLevelMeters]).toEqual([103, 50]);
  });
});
