#!/usr/bin/env bun
// What one service process makes of a fixed world and fixed edits, and whether two agree.
//
//   bun tests/service/instance.ts export out/instance.json
//   bun tests/service/instance.ts compare <two-instances-x64/instance.json> <two-instances-arm64/instance.json>
//
// `export` starts the service as its own process, with a folder of its own, uses it over HTTP as a
// client would, and writes down the hash of everything it was sent. One machine has one
// architecture, so the milestone's comparison of x64 with ARM64 is made in CI: each of two runners
// exports, and `compare` needs one report of each. two-instances.test.ts compares two processes here.
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {BRICK_CHANNELS, PATCH_CHANNELS, brickAt, cellAt, DEV_PARAMETERS, type Vec3} from '@planet/core';
import {formatRevision, HEADERS, identityText, refOf, refText, type ProductRef, type Revision} from '@planet/protocol';
import {at, tunnelDigs} from '../fixtures/slice/digging.ts';
import {place} from '../fixtures/slice/places.ts';
import {PLANET_DATA} from './digging.ts';
import {Player} from './player.ts';

const MAIN = resolve(import.meta.dir, '../../src/service/main.ts');

export type InstanceReport = {
  readonly rt: string;
  readonly arch: string;
  readonly planetId: string;
  /** The hash of every product by its name, with its revision where the edits changed it. */
  readonly products: Readonly<Record<string, string>>;
  /** Names of the unedited products that the instance did not generate itself; there must be none. */
  readonly notGenerated: readonly string[];
};

/** Starts the service in a process and a folder of its own, and resolves once it listens. */
async function startInstance(): Promise<{url: string; stop(): Promise<void>}> {
  const folder = mkdtempSync(join(tmpdir(), 'instance-'));
  const child = Bun.spawn([process.execPath, MAIN], {
    cwd: folder,
    // Nothing of this process's own configuration, and nowhere to find what another instance made.
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: folder,
      TMPDIR: folder,
      PGS_PORT: '0',
      PGS_WORKERS: '2',
      PGS_PLANET_DATA: PLANET_DATA,
      PGS_WORLD_FILE: join(folder, 'worlds.json'),
      // The digs come as fast as they are answered.
      PGS_LIMIT_EDIT_WORK_BURST: '100000',
      PGS_LIMIT_REQUEST_BURST: '100000',
    },
    stdout: 'pipe',
    stderr: 'inherit',
  });
  const stop = async (): Promise<void> => {
    child.kill('SIGTERM');
    await child.exited;
    rmSync(folder, {recursive: true, force: true});
  };
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let output = '';
  for (;;) {
    const url = /service listening on (\S+) /.exec(output)?.[1];
    if (url !== undefined) return {url, stop};
    const {value, done} = await reader.read();
    if (done) {
      await stop();
      throw new Error(`the service did not start: ${output}`);
    }
    output += decoder.decode(value, {stream: true});
  }
}

/** Unedited products: both sides of each cut-off, the shore, the caves, the vein. */
function naturalProducts(): ProductRef[] {
  const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = DEV_PARAMETERS;
  const patch = (point: Vec3, level: number): ProductRef => ({type: 'patch', id: cellAt(point, level), channels: PATCH_CHANNELS});
  const levels = [domainCutOffLevel - 1, domainCutOffLevel, subBasinCutOffLevel - 1, subBasinCutOffLevel, 12, finestPatchLevel];
  return [
    ...[...new Set(levels)].map(level => patch(place(0.86, 45.0005), level)),
    patch(place(1.8, 45), 13),
    patch(place(-0.45, 45.02), 13),
    ...[at(0.86, 45.00045, 231), at(0.8602248, 45.0017988, 196.5), at(2.62, 45.5, 320)].map(
      (point): ProductRef => ({type: 'brick', id: brickAt(point, DEV_PARAMETERS), channels: BRICK_CHANNELS}),
    ),
    ...[place(0.8602, 45.0017), place(2.62, 45.5)].map((point): ProductRef => ({type: 'features', id: cellAt(point, 12), channels: ['features']})),
  ];
}

/** Runs one instance from nothing to its report. */
export async function instanceReport(): Promise<InstanceReport> {
  const {url, stop} = await startInstance();
  try {
    const player = await Player.join(url);
    const products: Record<string, string> = {};
    const notGenerated: string[] = [];
    const take = async (ref: ProductRef, revision: Revision | null): Promise<void> => {
      const name = revision === null ? refText(ref) : `${refText(ref)} at ${formatRevision(revision)}`;
      const response = await player.fetch(ref, revision);
      if (response.status !== 200) throw new Error(`${name}: ${response.status} ${await response.text()}`);
      // Of the bytes that arrived, not of what the service says about them.
      products[name] = new Bun.CryptoHasher('sha256').update(await response.arrayBuffer()).digest('hex');
      if (products[name] !== response.headers.get(HEADERS.productHash)) throw new Error(`${name}: the bytes are not what their hash says`);
      if (revision === null && response.headers.get(HEADERS.productSource) !== 'generated') notGenerated.push(name);
    };

    await Promise.all(naturalProducts().map(ref => take(ref, null)));
    // The portal of the edge tunnel opens the ground, and the shaft joins the two cavities.
    for (const operation of [...tunnelDigs('Edge tunnel').slice(0, 3), ...tunnelDigs('Joining shaft')]) await player.dig(operation);
    const edited = (await player.index()).products;
    const waiting = [...edited];
    await Promise.all(
      Array.from({length: 16}, async () => {
        for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
          await take(refOf(next.identity, next.identity.type === 'patch' ? PATCH_CHANNELS : BRICK_CHANNELS), next.revision);
        }
      }),
    );
    const patches = edited.filter(({identity}) => identity.type === 'patch').map(({identity}) => identityText(identity));
    if (patches.length === 0) throw new Error('the portal opened no patch');
    return {
      rt: `bun ${Bun.version}`,
      arch: process.arch,
      planetId: player.world.planetId,
      products: Object.fromEntries(Object.entries(products).sort(([a], [b]) => (a < b ? -1 : 1))),
      notGenerated,
    };
  } finally {
    await stop();
  }
}

/** Everything in which two reports disagree, or that one lacks; empty when they are identical. */
export function differences(a: InstanceReport, b: InstanceReport): string[] {
  const found: string[] = [];
  if (a.planetId !== b.planetId) found.push(`the planetId differs: ${a.planetId} and ${b.planetId}`);
  const names = new Set([...Object.keys(a.products), ...Object.keys(b.products)]);
  if (names.size === 0) found.push('neither report has a product');
  for (const name of names) {
    const [one, other] = [a.products[name] ?? 'absent', b.products[name] ?? 'absent'];
    if (one !== other || one === 'absent') found.push(`${name} differs: ${one} and ${other}`);
  }
  for (const {arch, notGenerated} of [a, b]) {
    for (const name of notGenerated) found.push(`${name} was not generated by the ${arch} instance itself`);
  }
  return found;
}

/**
 * Compares the reports of an x64 and an ARM64 runner. Each file lies in a folder named
 * `two-instances-<arch>`, as CI names its artifacts, and the name must be what the report says, so
 * that a mislabelled runner cannot pass for the other architecture.
 */
export function compareArchitectures(files: readonly string[]): string[] {
  const problems: string[] = [];
  const reports = new Map<string, InstanceReport>();
  for (const file of files) {
    let report: InstanceReport;
    try {
      report = JSON.parse(readFileSync(file, 'utf8')) as InstanceReport;
      if (typeof report.products !== 'object' || !Array.isArray(report.notGenerated)) throw new Error('not an instance report');
    } catch (error) {
      problems.push(`${file}: ${(error as Error).message}`);
      continue;
    }
    const folder = basename(dirname(file));
    if (folder !== `two-instances-${report.arch}`) problems.push(`${file}: reported arch "${report.arch}" does not match the artifact name`);
    reports.set(report.arch, report);
  }
  const [x64, arm64] = [reports.get('x64'), reports.get('arm64')];
  if (x64 === undefined) problems.push('no report from x64 — the comparison is incomplete');
  if (arm64 === undefined) problems.push('no report from arm64 — the comparison is incomplete');
  if (x64 !== undefined && arm64 !== undefined) problems.push(...differences(x64, arm64));
  return problems;
}

if (import.meta.main) {
  const [command, ...files] = process.argv.slice(2);
  if (command === 'export' && files.length === 1) {
    const report = await instanceReport();
    mkdirSync(dirname(resolve(files[0]!)), {recursive: true});
    writeFileSync(files[0]!, `${JSON.stringify(report, null, 1)}\n`);
    console.log(`${Object.keys(report.products).length} products from ${report.rt} on ${report.arch}`);
  } else if (command === 'compare' && files.length > 0) {
    const problems = compareArchitectures(files);
    for (const problem of problems) console.error(`  - ${problem}`);
    if (problems.length > 0) process.exit(1);
    console.log('an x64 and an ARM64 instance, which shared nothing, made the same products');
  } else {
    console.error('usage: bun tests/service/instance.ts export <file> | compare <file> <file>');
    process.exit(2);
  }
}
