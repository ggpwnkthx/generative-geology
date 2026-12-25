#!/usr/bin/env bun
// The sprint 04 demo, in one command: `bun run demo:04`.
//
// It shows what the sprint had to establish, and exits non-zero if any of it is not true on this
// machine:
//
//   1. the projection agrees with PROJ and with the definition at 40 digits, undoes itself, and
//      gives every cell of a level the same area;
//   2. every point on a shared edge or corner has one owner, whichever face it is reached from;
//   3. every neighbour touches its cell and leads back, across face edges too;
//   4. brick IDs survive packing at the extreme coordinates, in 60 bits;
//   5. a smooth surface has no crease across face diagonals or edges;
//   6. the rows, including the partition row, agree under Bun and under Node;
//   7. nothing in the partition reads a clock, an environment variable or a core count;
//   8. the debug modes draw the faces, IDs, neighbours, diagonals and bricks of that partition.

import {spawnSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {
  brickIdToString,
  brickMeters,
  cellAt,
  cellNeighbors,
  patchIdToString,
  projectToFace,
  qscForward,
  RELEASE_PARAMETERS,
} from '@planet/core';
import {
  checkAreas,
  checkBrickIds,
  checkCreases,
  checkNeighbors,
  checkRoundTrip,
  checkSharedPoints,
} from '../../src/viewer/checks/partition.ts';
import {
  brickPiece,
  cellsAt,
  cellStrokes,
  diagonalStrokes,
  faceStrokes,
  neighborLinks,
  SHOWN_LEVEL,
} from '../../src/viewer/debug/partition.ts';
import {DEFINITION_REFERENCE, PROJ_REFERENCE} from '../../tests/partition/reference.ts';
import {scanForbiddenOperations} from '../lint/forbidden-ops/index.ts';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const HARNESS = join(REPO_ROOT, 'tests/cross-runtime/harness.ts');

let failed = false;
const check = (ok: boolean, message: string): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
};

/** Runs one of the checks the viewer's page also runs. */
function shared(run: () => string): void {
  try {
    check(true, run());
  } catch (error) {
    check(false, (error as Error).message);
  }
}

function rowsFrom(command: string, args: string[]): Record<string, string> | null {
  const result = spawnSync(command, args, {encoding: 'utf8'});
  if (result.status !== 0) return null;
  return (JSON.parse(result.stdout) as {rows: Record<string, string>}).rows;
}

function direction(longitude: number, latitude: number): {x: number; y: number; z: number} {
  const [lambda, phi] = [(longitude * Math.PI) / 180, (latitude * Math.PI) / 180];
  return {x: Math.cos(phi) * Math.cos(lambda), y: Math.cos(phi) * Math.sin(lambda), z: Math.sin(phi)};
}

console.log('1. the projection');
let fromProj = 0;
let otherFaces = 0;
for (const [face, longitude, latitude, u, v] of PROJ_REFERENCE) {
  const point = qscForward(direction(longitude, latitude));
  if (point.face !== face) otherFaces++;
  fromProj = Math.max(fromProj, Math.abs(point.u - u), Math.abs(point.v - v));
}
check(
  otherFaces === 0 && fromProj < 1e-13,
  `${PROJ_REFERENCE.length} points have the face and coordinates PROJ gives, to ${fromProj.toExponential(1)}`,
);
let fromDefinition = 0;
for (const [face, x, y, z, u, v] of DEFINITION_REFERENCE) {
  const point = projectToFace({x, y, z}, face);
  fromDefinition = Math.max(fromDefinition, Math.abs(point.u - u), Math.abs(point.v - v));
}
check(
  fromDefinition < 1.8e-15,
  `${DEFINITION_REFERENCE.length} points match the definition at 40 digits, to ${fromDefinition.toExponential(1)}`,
);
shared(checkRoundTrip);
shared(checkAreas);

console.log('');
console.log('2. one owner per point');
shared(checkSharedPoints);

console.log('');
console.log('3. neighbours');
shared(checkNeighbors);
const summit = cellAt(direction(86.925, 27.988), 17);
console.log(`      the finest patch over 27.988° N, 86.925° E is ${patchIdToString(summit)}, and its neighbours are`);
const around = cellNeighbors(summit).map(neighbor => (neighbor.kind === 'cell' ? patchIdToString(neighbor.id) : 'missing'));
console.log(`      ${around.slice(0, 4).join(' ')}`);
console.log(`      ${around.slice(4).join(' ')}`);

console.log('');
console.log('4. brick IDs');
shared(checkBrickIds);

console.log('');
console.log('5. no creases');
shared(checkCreases);

console.log('');
console.log('6. the same rows under two engines');
const bunRows = rowsFrom(process.execPath, [HARNESS]);
const nodeRows = rowsFrom('node', [HARNESS]);
if (bunRows === null) {
  check(false, 'the harness runs under Bun');
} else if (nodeRows === null) {
  console.log('skip  node is not on PATH; CI runs both engines on both architectures');
} else {
  for (const row of Object.keys(bunRows)) check(bunRows[row] === nodeRows[row], `${row} agrees: ${bunRows[row]}`);
}

console.log('');
console.log('7. no clock, environment or core count');
const sources = [
  ...readdirSync(join(REPO_ROOT, 'src/core/partition')).map(name => join(REPO_ROOT, 'src/core/partition', name)),
  join(REPO_ROOT, 'src/viewer/debug/partition.ts'),
  join(REPO_ROOT, 'src/viewer/src/globe.ts'),
];
const findings = sources.flatMap(file => scanForbiddenOperations(readFileSync(file, 'utf8'), relative(REPO_ROOT, file)));
check(findings.length === 0, `${sources.length} files of the partition and its drawing use only allowed operations`);
const probe = scanForbiddenOperations(
  'export const value = Date.now() + Number(process.env.SEED) + navigator.hardwareConcurrency;\n',
  'src/core/partition/fixture.ts',
);
check(probe.length === 3, `the rule still fires on a clock, an environment variable and a core count (${probe.length} findings)`);

console.log('');
console.log('8. the debug modes');
const cells = cellsAt(SHOWN_LEVEL);
const links = neighborLinks(SHOWN_LEVEL);
const piece = brickPiece(RELEASE_PARAMETERS);
const missing = links.filter(link => link.to === null).length;
check(faceStrokes().length > 6 && diagonalStrokes().length === 12, 'six faces with their numbers, and twelve diagonals');
check(
  cells.every(id => cellStrokes(id).every(({points}) => points.every(point => patchIdToString(cellAt(point, id.level)) === patchIdToString(id)))),
  `${cells.length} cells with their IDs, every line inside its own cell`,
);
check(missing === 24, `${links.length - missing} neighbour links, and ${missing} marks where a corner has no diagonal`);
check(
  piece.bricks.length > 0,
  `${piece.bricks.length} bricks of ${brickMeters(RELEASE_PARAMETERS)} m around ${brickIdToString(piece.middle)}, where faces 0, 1 and 4 meet`,
);
console.log('      to see them: bun run dev, then ?debug=faces,ids,neighbors,face-diagonals,bricks or keys 1 to 4 and 8');

console.log('');
if (failed) {
  console.error('the sprint 04 demo found a problem');
  process.exitCode = 1;
} else {
  console.log('the sprint 04 demo passed');
}
