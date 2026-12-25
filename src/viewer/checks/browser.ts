// The checks this page runs itself, in the browser's own engine, against the live service.
//
// Each returns what it found and throws when an acceptance item does not hold. Checks that edit
// create worlds of their own, so nothing here changes the world on screen. The viewer still
// generates nothing: products come from the service, and the kernel runs only on test vectors.
import {ProductClient} from '@planet/client';
import {
  BRICK_CHANNELS,
  cellAt,
  contentHash,
  DEV_SEED,
  encodeProduct,
  decodeProduct,
  GENERATOR_VERSION,
  pointDirection,
  randomUnit,
  selfTest,
  SELFTEST_HASH,
  sumInTotalOrder,
  type ProfileName,
} from '@planet/core';
import {EDIT_SCHEMA_VERSION, HEADERS, identityText, PROTOCOL_VERSION, refText, type EditRequest, type ProductRef, type WorldResponse} from '@planet/protocol';
import {ENCODING_FIXTURES, harnessRows} from '../../../tests/cross-runtime/rows.ts';
import {CAMERA_PATHS, pathHash} from '../../../tests/fixtures/camera-paths/index.ts';
import {OPENED, OPENING, WIDENING} from '../../../tests/fixtures/slice/sites.ts';
import {evaluateVector, VECTORS} from '../../../tests/numerics/vectors.ts';
import {CameraPathPlayer} from '../src/camera-path.ts';
import type {Digger} from '../streaming/digging.ts';
import type {FixedLevelStream} from '../streaming/stream.ts';
import type {SliceView} from '../streaming/view.ts';
import {checkAreas, checkBrickIds, checkCreases, checkNeighbors, checkRoundTrip, checkSharedPoints} from './partition.ts';
import {checkCutOffs, checkJoins, checkPlaces, checkViewerDig, checkWalls} from './slice.ts';

/** What the page has on screen, for the checks that are about the page itself. */
export type Shown = {
  readonly client: ProductClient;
  readonly stream: FixedLevelStream;
  readonly view: SliceView;
  readonly digger: Digger;
  /** True when everything around the place has come and is drawn. */
  readonly ready: () => boolean;
  readonly overlayText: () => string;
  /** Triangles in the last frame, as the renderer counted them. */
  readonly triangles: () => number;
};

export type PageContext = {
  readonly baseUrl: string;
  readonly shown: Shown;
  /** The rows Bun computed on the host; rejects when the host runner cannot be reached. */
  readonly hostRows: () => Promise<Readonly<Record<string, string>>>;
};

export type PageCheck = {readonly id: string; readonly run: (context: PageContext) => Promise<string> | string};

function must(condition: boolean, failure: string): asserts condition {
  if (!condition) throw new Error(failure);
}

function throws(action: () => unknown): boolean {
  try {
    action();
    return false;
  } catch {
    return true;
  }
}

/** The same items in another order. A fixed shuffle, so a failure can be repeated. */
function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items];
  let state = 12345;
  for (let index = result.length - 1; index > 0; index--) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    const other = state % (index + 1);
    [result[index], result[other]] = [result[other]!, result[index]!];
  }
  return result;
}

const patch = (level: number, x: number, y: number): ProductRef => ({
  type: 'patch',
  id: {face: 0, level, x, y},
  channels: ['height', 'material'],
});

/** Face 0 at levels 0 to 2, which is what the page draws and the two levels above it. */
const COARSE_PATCHES: readonly ProductRef[] = [0, 1, 2].flatMap(level =>
  Array.from({length: 4 ** level}, (_unused, at) => patch(level, at % 2 ** level, Math.floor(at / 2 ** level))),
);

/** The patches around the place the checks dig, at the finest levels: those it opens, and as many it does not. */
const DUG_PATCHES: readonly ProductRef[] = [15, 16, 17].flatMap(level =>
  Array.from({length: 16}, (_unused, at) => {
    const cells = 2 ** (OPENED.level - level);
    return patch(level, OPENED.x / cells + (at % 4) - 2, OPENED.y / cells + Math.floor(at / 4) - 2);
  }),
);

async function createWorld(baseUrl: string, profile: ProfileName): Promise<WorldResponse> {
  const response = await fetch(`${baseUrl}/worlds`, {
    method: 'POST',
    // A service with sign-in refuses a POST without the last one, which another site cannot send.
    headers: {'content-type': 'application/json', [HEADERS.request]: '1'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile}),
  });
  must(response.ok, `the service answered ${response.status} while creating a ${profile} world`);
  return (await response.json()) as WorldResponse;
}

async function newClient(baseUrl: string): Promise<ProductClient> {
  const world = await createWorld(baseUrl, 'dev');
  const client = new ProductClient({baseUrl, worldId: world.worldId});
  await client.connect();
  return client;
}

type Edit = Omit<EditRequest, 'protocolVersion' | 'worldId'>;
const START = {kind: 'revision', revision: {epoch: 0, sequence: 0}} as const;
const dig = (editId: string, predecessor: Edit['predecessor'], operation = OPENING): Edit => ({
  editId,
  predecessor,
  schemaVersion: EDIT_SCHEMA_VERSION,
  operation,
});

async function until(condition: () => boolean, failure: string, withinMs = 5_000): Promise<void> {
  const deadline = performance.now() + withinMs;
  while (!condition()) {
    must(performance.now() < deadline, failure);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

/** Waits for the ground around the place the page opened on. The repository's checks may be running beside it. */
async function drawnAround({stream, ready}: Shown): Promise<void> {
  await until(ready, 'the slice was not on screen in 2 minutes', 120_000);
  must(stream.status.failed === 0, `${stream.status.failed} products could not be had`);
}

/** Everything a client can observe in one short conversation, apart from the random world id. */
async function conversation(baseUrl: string, withStream: boolean): Promise<string> {
  const client = await newClient(baseUrl);
  const stream = withStream ? client.openEvents() : null;
  try {
    if (withStream) await until(() => client.indexLoaded, 'the event stream delivered no snapshot in 5 s');
    const before = await client.getProduct(patch(OPENED.level, OPENED.x, OPENED.y), {refresh: true});
    const edit = await client.postEdit(dig('edit-1', START));
    const after = await client.getProduct(patch(OPENED.level, OPENED.x, OPENED.y), {refresh: true});
    return JSON.stringify({
      before: [before.key, before.contentHash],
      outcome: edit.outcome,
      revision: edit.worldRevision,
      changes: edit.indexChanges,
      rebuilt: edit.rebuiltProducts.map(product => product.contentHash),
      after: after.contentHash,
    });
  } finally {
    stream?.close();
  }
}

export const PAGE_CHECKS: readonly PageCheck[] = [
  {
    id: 'service',
    async run({baseUrl}) {
      const response = await fetch(`${baseUrl}/health`);
      const health = (await response.json()) as {status?: string; workers?: {size?: number}};
      must(response.ok && health.status === 'ok', `the service reports ${String(health.status)}`);
      return `the service is ok with ${health.workers?.size} workers`;
    },
  },
  {
    id: 'self-test',
    run() {
      const result = selfTest();
      must(result.ok, result.ok ? '' : result.reason);
      return `this browser reproduces the golden hash ${SELFTEST_HASH}`;
    },
  },
  {
    id: 'self-test-refuses',
    run() {
      must(!selfTest({expectedHash: '0'.repeat(32)}).ok, 'a wrong kernel hash was accepted');
      must(!selfTest({littleEndian: false}).ok, 'a big-endian host was accepted');
      return 'a wrong hash and a big-endian host are both refused';
    },
  },
  {
    id: 'runtime-rows',
    async run({hostRows}) {
      const here = harnessRows() as Record<string, string>;
      const there = await hostRows();
      const names = Object.keys(here);
      must(names.length > 0 && names.length === Object.keys(there).length, 'the two runtimes report different rows');
      const different = names.filter(name => here[name] !== there[name]);
      must(different.length === 0, `this browser and Bun disagree on ${different.join(', ')}`);
      return `this browser and Bun agree on ${names.join(', ')}`;
    },
  },
  {
    id: 'kernel-zero',
    run() {
      const bad = VECTORS.filter(vector => Object.is(evaluateVector(vector), -0));
      must(bad.length === 0, `${bad.length} vectors return -0`);
      return `none of ${VECTORS.length} kernel vectors returns -0`;
    },
  },
  {
    id: 'random-order',
    run() {
      const seed = new TextEncoder().encode(DEV_SEED);
      const at = (index: number): number =>
        randomUnit({seed, generatorVersion: GENERATOR_VERSION, featureKind: 1, ownerId: 7n, index});
      const indices = Array.from({length: 2000}, (_unused, index) => index);
      const inOrder = indices.map(at);
      for (const index of shuffled(indices)) must(at(index) === inOrder[index], `value ${index} depends on call order`);
      must(new Set(inOrder).size > 1990, 'the values repeat');
      return '2,000 values are the same in order and shuffled';
    },
  },
  {
    id: 'reduce-order',
    run() {
      const values = Array.from({length: 2000}, (_unused, index) => (index % 2 === 0 ? 1 : -1) * 1.1 ** (index % 300));
      const expected = sumInTotalOrder(values);
      must(sumInTotalOrder(shuffled(values)) === expected, 'the sum depends on insertion order');
      must(sumInTotalOrder([...values].reverse()) === expected, 'the sum depends on insertion order');
      return '2,000 values sum identically in three insertion orders';
    },
  },
  {
    id: 'encoding',
    run() {
      for (const product of ENCODING_FIXTURES) {
        const bytes = encodeProduct(product);
        must(contentHash(encodeProduct(decodeProduct(bytes))) === contentHash(bytes), 'a product changed in a round trip');
      }
      const base = ENCODING_FIXTURES.find(product => product.type === 'patch' && product.quads === 1);
      must(base?.type === 'patch', 'the patch fixture is missing');
      for (const value of [NaN, -0]) {
        const height = new Float64Array(4).fill(value);
        must(throws(() => encodeProduct({...base, height})), `the encoder accepted ${Object.is(value, -0) ? '-0' : 'NaN'}`);
      }
      return `${ENCODING_FIXTURES.length} products round-trip; NaN and -0 are refused`;
    },
  },
  {
    id: 'world',
    async run({shown}) {
      await drawnAround(shown);
      const {stream, view} = shown;
      const [patches, bricks] = [stream.loadedPatches, stream.loadedBricks];
      must(patches.length === stream.plan.patches.size, `${patches.length} of ${stream.plan.patches.size} patches came`);
      must(view.patches.size === patches.length, `${view.patches.size} of ${patches.length} patches are drawn`);
      for (const {product, result} of [...patches, ...bricks]) {
        // Encoding what is on screen again ties the picture, not only the download, to the hash.
        must(contentHash(encodeProduct(product)) === result.contentHash, `${result.key} is not what the service hashed`);
      }
      must(shown.triangles() > 10_000, `the last frame drew ${shown.triangles()} triangles`);
      return (
        `${patches.length} patches and ${bricks.length} bricks around the place, every hash matching the service's; ` +
        `${shown.triangles().toLocaleString('en')} triangles in view`
      );
    },
  },
  {
    id: 'volume',
    async run({baseUrl}) {
      // A client of its own: the overlay reports what the world on screen cost, not what this did.
      const client = await newClient(baseUrl);
      // The bricks are those of the slice's caves.
      const caves = await client.cavityBricks(cellAt(pointDirection([0.86, 45]), 12));
      must(caves.length >= 48, `the service names ${caves.length} bricks with caves`);
      const refs: ProductRef[] = [
        ...COARSE_PATCHES,
        ...caves.slice(0, 48).map(id => ({type: 'brick', id, channels: BRICK_CHANNELS}) as const),
      ];
      let bytes = 0;
      // A few at a time: the service refuses work beyond its queue, and the page is drawing too.
      const queue = [...refs];
      const worker = async (): Promise<void> => {
        for (let ref = queue.shift(); ref !== undefined; ref = queue.shift()) {
          bytes += (await client.getProduct(ref)).bytes.length;
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      return `all ${COARSE_PATCHES.length} patches and 48 bricks verified, ${(bytes / 1048576).toFixed(1)} MB`;
    },
  },
  {
    id: 'edit-retry',
    async run({baseUrl}) {
      const client = await newClient(baseUrl);
      const first = await client.postEdit(dig('edit-1', START));
      const again = await client.postEdit(dig('edit-1', START));
      must(first.outcome.status === 'applied', `the first edit was ${first.outcome.status}`);
      must(JSON.stringify(again.outcome) === JSON.stringify(first.outcome), 'the retry got a different outcome');
      must(again.worldRevision.sequence === 1, 'the retry was applied again');
      const orphan = await client.postEdit(dig('edit-2', {kind: 'edit', editId: 'never-sent'}, WIDENING));
      must(orphan.outcome.status === 'retry', `an edit with no predecessor was ${orphan.outcome.status}`);
      const repaired = await client.postEdit(dig('edit-2', {kind: 'edit', editId: 'edit-1'}, WIDENING));
      must(repaired.outcome.status === 'applied', 'an outcome was recorded for the orphan edit');
      return 'a retry is applied once; an orphan edit is retryable and leaves no record';
    },
  },
  {
    id: 'dig-keys',
    async run({baseUrl}) {
      const client = await newClient(baseUrl);
      const patches = [...COARSE_PATCHES, ...DUG_PATCHES];
      // Side by side: one after another, each would wait for a frame of the page.
      const before = await Promise.all(patches.map(ref => client.getProduct(ref)));
      const edit = await client.postEdit(dig('edit-1', START));
      const listed = new Set(edit.indexChanges.flatMap(change => (change.kind === 'product' ? [identityText(change.identity)] : [])));
      // Asked of the service again, so an unlisted product that did change would be caught.
      const after = await Promise.all(patches.map(ref => client.getProduct(ref, {refresh: true})));
      let changed = 0;
      for (const [index, ref] of patches.entries()) {
        const [old, now] = [before[index]!, after[index]!];
        const rekeyed = listed.has(identityText({type: ref.type, id: ref.id} as Parameters<typeof identityText>[0]));
        must((now.key !== old.key) === rekeyed, `${refText(ref)}: its key disagrees with the edit's list`);
        must((now.contentHash !== old.contentHash) === rekeyed, `${refText(ref)}: its content disagrees with its key`);
        if (rekeyed) changed++;
      }
      must(changed > 0 && changed < patches.length, `the dig changed ${changed} of ${patches.length} patches`);
      return `a dig changed ${changed} patches and left the other ${patches.length - changed} identical`;
    },
  },
  {
    id: 'profiles',
    async run({baseUrl}) {
      const [dev, release] = await Promise.all([createWorld(baseUrl, 'dev'), createWorld(baseUrl, 'release')]);
      must(dev.seed === release.seed && dev.planetId !== release.planetId, 'dev and release share a planetId');
      const exported = await fetch(`${baseUrl}/worlds/${encodeURIComponent(dev.worldId)}/export`);
      must(exported.status === 403, `exporting a dev world answered ${exported.status}, not 403`);
      return 'one seed gives two planetIds, and the dev world cannot be exported';
    },
  },
  {
    id: 'overlay',
    async run({shown}) {
      await until(() => shown.overlayText().includes('cold'), 'the overlay never reported latency');
      const text = shown.overlayText();
      for (const part of ['queue', 'generation', 'transfer', 'upload']) must(text.includes(`${part} `), `the overlay omits ${part}`);
      const {cold, warm} = shown.client.stats();
      must(cold.count + warm.count > 0, 'no fetch was timed');
      return `the overlay splits ${cold.count} cold and ${warm.count} warm fetches`;
    },
  },
  {
    id: 'camera-paths',
    run() {
      for (const path of CAMERA_PATHS) {
        const player = new CameraPathPlayer(path);
        const play = (): string => JSON.stringify(Array.from({length: path.frames}, () => player.next()));
        const first = play();
        player.reset();
        must(play() === first, `${path.name} replays differently`);
        must(pathHash(path) === pathHash(path), `${path.name} hashes differently`);
      }
      return `${CAMERA_PATHS.length} paths replay identically`;
    },
  },
  {
    id: 'stream',
    async run({baseUrl}) {
      const [quiet, watched] = await Promise.all([conversation(baseUrl, false), conversation(baseUrl, true)]);
      must(quiet === watched, 'an open event stream changed the answers');
      return 'the same conversation gets the same answers with a stream open and without';
    },
  },
  {
    id: 'globe',
    async run({shown}) {
      await drawnAround(shown);
      return checkPlaces(shown.stream, shown.view);
    },
  },
  {
    id: 'slice-cut-offs',
    async run({shown}) {
      await drawnAround(shown);
      return `${checkCutOffs(shown.stream)}; ${checkJoins(shown.stream, shown.view)}`;
    },
  },
  {
    id: 'slice-caves',
    async run({shown}) {
      await drawnAround(shown);
      return checkWalls(shown.stream, shown.view);
    },
  },
  {
    id: 'viewer-dig',
    async run({baseUrl, shown}) {
      // In a world of its own, seen by a stream and a view like those of the page.
      const {worldId} = await createWorld(baseUrl, 'dev');
      const session = (await (await fetch(`${baseUrl}/auth/session`)).json()) as {userId: string};
      return checkViewerDig({baseUrl, worldId, userId: session.userId, place: shown.stream.plan.centre});
    },
  },
  {id: 'partition-round-trip', run: checkRoundTrip},
  {id: 'partition-areas', run: checkAreas},
  {id: 'partition-neighbors', run: checkNeighbors},
  {id: 'partition-shared-points', run: checkSharedPoints},
  {id: 'partition-creases', run: checkCreases},
  {id: 'brick-ids', run: checkBrickIds},
];
