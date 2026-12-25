#!/usr/bin/env bun
// Times patches and bricks in one process, with the refinements they read ready, and packs them as the
// service does.
//
//   bun tests/measure/products.ts
import {
  BRICK_CHANNELS,
  PATCH_CHANNELS,
  cavityBricks,
  cellAt,
  cellBounds,
  cellNeighbors,
  encodeProduct,
  requestBrick,
  requestPatch,
  type Product,
} from '@planet/core';
import {volumeContext} from '../fixtures/slice/digging.ts';
import {place} from '../fixtures/slice/places.ts';
import {report, timed} from './clock.ts';

const context = volumeContext();
const {planet} = context;
const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = planet.parameters;
const CAVES = place(0.86, 45.00055);
type Run = {name: string; first: boolean; wallMs: number; cpuMs: number; packMs: number; bytes: number; packedBytes: number};
const runs: Run[] = [];

function measure(name: string, first: boolean, make: () => Product): void {
  const {value, wallMs, cpuMs} = timed(make);
  const packed = timed(() => {
    const bytes = encodeProduct(value);
    const hash = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
    return {bytes: bytes.length, packed: Bun.gzipSync(new Uint8Array(bytes), {level: 1}).length, hash};
  });
  runs.push({name, first, wallMs, cpuMs, packMs: packed.wallMs, bytes: packed.value.bytes, packedBytes: packed.value.packed});
}

// The cell over the caves and its eight neighbours, from the coarsest level on. The levels around the
// cut-offs are read by many sub-basins, and there one cell with three of its neighbours is enough.
const levels = [2, domainCutOffLevel - 1, domainCutOffLevel, subBasinCutOffLevel - 1, subBasinCutOffLevel, 12, finestPatchLevel];
for (const level of levels) {
  const middle = cellAt(CAVES, level);
  const around = cellNeighbors(middle).flatMap(next => (next.kind === 'cell' ? [next.id] : []));
  const cells = [middle, ...around.slice(0, level === subBasinCutOffLevel ? 1 : 8)];
  for (const id of cells) requestPatch(id, PATCH_CHANNELS, context); // Makes the refinements, and warms the engine up.
  for (let round = 0; round < (cells.length < 4 ? 8 : 2); round++) {
    for (const id of cells) measure(`patch ${level}`, false, () => requestPatch(id, PATCH_CHANNELS, context));
  }
}

const bricks = cavityBricks(cellBounds(planet, cellAt(CAVES, planet.parameters.formationCellLevel)), planet);
bricks.forEach((id, i) => {
  const {naturalBricks: _none, ...fresh} = context;
  measure('brick', i === 0, () => requestBrick(id, BRICK_CHANNELS, fresh));
});
report({runs, bricks: bricks.length});
