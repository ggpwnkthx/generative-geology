// The viewer: it draws what the service sends and generates nothing.
//
// A page load creates a dev world (unless the URL names one), connects the client to it, streams the
// ground and the bricks around one place at a fixed level (../streaming), draws them where they are on
// the planet, and reports what that cost in the stats overlay. Digging goes through the edit queue.
// The debug modes and the camera-path replay are available on a loopback origin only.
import {
  cellAt,
  cellPoint,
  patchIdToString,
  DEV_SEED,
  PATCH_CHANNELS,
  pointDirection,
  profileParameters,
  unitVector,
  type ProfileParameters,
  type Vec3,
} from '@planet/core';
import {ProductClient} from '@planet/client';
import {HEADERS, PROTOCOL_VERSION, type WorldResponse} from '@planet/protocol';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {debugObjects} from '../debug/scene.ts';
import {DEBUG_MODES, debugAllowed, formatDebugModes, parseDebugModes, toggleDebugMode} from '../debug/modes.ts';
import {FrameTimes} from '../overlay/frame-time.ts';
import {GpuTimer} from '../overlay/gpu-time.ts';
import {formatOverlay, type OverlayStats} from '../overlay/stats.ts';
import {Digger, DIG_INTERVAL_MS} from '../streaming/digging.ts';
import {heightOn} from '../streaming/ground.ts';
import {groundDistance, REACH_METERS} from '../streaming/plan.ts';
import {FixedLevelStream} from '../streaming/stream.ts';
import {positionAt, SliceView} from '../streaming/view.ts';
import {CameraPathPlayer, ORBIT_PATH} from './camera-path.ts';
import {formatPlace, parseLevel, parsePlace} from './place.ts';

const params = new URLSearchParams(location.search);
const requestedWorld = params.get('world');
const requestedPath = params.get('path');
const BASE_URL = './api';

/**
 * The time a frame may spend on building meshes, in milliseconds: half of what the last one took, within
 * these bounds. A slow graphics card then does not make the ground come slowly as well.
 */
const BUILD_MS = {least: 8, most: 100};

const container = document.getElementById('app');
const overlayElement = document.getElementById('overlay');
if (container === null || overlayElement === null) throw new Error('index.html is missing #app or #overlay');
const app: HTMLElement = container;
const overlay: HTMLElement = overlayElement;

// Logarithmic depth: one picture holds a cave wall at arm's length and the planet's far side.
const renderer = new THREE.WebGLRenderer({antialias: true, logarithmicDepthBuffer: true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
app.append(renderer.domElement);

/** The camera the controls move, in the scene's axes. What is drawn is drawn from the origin: see view.ts. */
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5e7);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 1;
controls.maxDistance = 4e7;

/** What the last frame showed. Resizing the canvas empties it. */
let shown = '';

function fitCanvas(): void {
  shown = '';
  camera.aspect = app.clientWidth / Math.max(1, app.clientHeight);
  camera.updateProjectionMatrix();
  renderer.setSize(app.clientWidth, app.clientHeight);
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

const frameTimes = new FrameTimes();
const gpuTimer = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);

/** Reads JSON from the service, or says what it was asked for and answered. */
async function readService<T>(path: string, what: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, init);
  if (!response.ok) throw new Error(`the service answered ${response.status} for ${what}`);
  return (await response.json()) as T;
}

/** The dev world this page draws: a new one, unless the URL already names one. */
function worldFor(): Promise<WorldResponse> {
  if (requestedWorld !== null) return readService(`/worlds/${encodeURIComponent(requestedWorld)}`, `world ${requestedWorld}`);
  return readService('/worlds', 'a new world', {
    method: 'POST',
    // A service with sign-in refuses a POST without the last one, which another site cannot send.
    headers: {'content-type': 'application/json', [HEADERS.request]: '1'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}),
  });
}

/** The height of the ground at a place, from the patch of the fixed level over it. */
async function groundHeight(client: ProductClient, place: Vec3, level: number): Promise<number> {
  const {product} = await client.getProduct({type: 'patch', id: cellAt(place, level), channels: PATCH_CHANNELS});
  if (product.type !== 'patch') throw new Error('the service answered something else for a patch');
  return heightOn(product, place);
}

/** The sample of the finest patches nearest to a place, so that the scene stands on ground that is drawn. */
function snapped(place: Vec3, level: number, {patchQuads}: ProfileParameters): Vec3 {
  return cellPoint(cellAt(place, Math.min(28, level + Math.round(Math.log2(patchQuads)))), 0, 0);
}

async function start(): Promise<void> {
  const [health, session] = await Promise.all([
    readService<{debug?: {allowed?: boolean}}>('/health', 'its health'),
    readService<{userId: string}>('/auth/session', 'who is signed in'),
  ]);
  const debugUsable = debugAllowed({hostname: location.hostname, serviceAllows: health.debug?.allowed === true});

  const world = await worldFor();
  // Room for everything around a place, so that nothing on screen is ever fetched twice.
  const client = new ProductClient({
    baseUrl: BASE_URL,
    worldId: world.worldId,
    maxCachedProducts: 4_096,
    maxCachedBytes: 256 * 1024 * 1024,
  });
  const {profile} = await client.connect();
  const parameters = profileParameters(profile);
  const level = parseLevel(params.get('level'), parameters);
  const {point, elevation} = parsePlace(params.get('at'));
  const place = snapped(pointDirection(point), level, parameters);

  // The stream of events keeps the client's index current, which is what says that a product is edited,
  // and which bricks are. Its snapshot has to be there before anything is asked for by key.
  let stream: FixedLevelStream | null = null;
  await new Promise<void>((resolve, reject) => {
    client.openEvents({
      onMessage: message => {
        if (message.type === 'snapshot') resolve();
        if (message.type === 'snapshot' || message.type === 'revision') stream?.refresh();
      },
      onClose: reason => reject(new Error(`the event stream closed: ${reason}`)),
    });
  });

  const digger = await Digger.open({baseUrl: BASE_URL, client, userId: session.userId});
  const origin = positionAt(place, elevation ?? (await groundHeight(client, place, level)), parameters);
  const view = new SliceView(origin, parameters);
  stream = new FixedLevelStream({client, parameters, level, answersDue: () => digger.waiting > 0}, place);
  const streaming = stream;
  digger.shownBy(streaming);

  // From the west and above, over the river's gorge, looking at the cave's mouth in its east wall.
  // A coarser level is looked at from as much further away as its patches are larger.
  camera.position.set(-75, 45, 50).multiplyScalar(2 ** (parameters.finestPatchLevel - level)).clampLength(0, 2e7);
  controls.target.set(0, 0, 0);
  controls.update();
  view.clearGround = params.get('ground') === 'clear';

  // Moving the point the camera turns around moves what is streamed. Turning and zooming do not.
  controls.addEventListener('end', () => {
    const under = unitVector(view.toPlanet(controls.target));
    if (groundDistance(under, streaming.plan.centre, parameters) > REACH_METERS / 2) streaming.moveTo(under);
  });

  let debugModes = parseDebugModes(params.get('debug'));
  let debugDrawn = '';
  const drawDebug = (): void => {
    const modes = debugUsable ? debugModes : [];
    // Built anew when the modes change, or what they outline.
    const state = `${formatDebugModes(modes)} ${modes.length === 0 ? '' : streaming.version}`;
    if (state === debugDrawn) return;
    debugDrawn = state;
    const patches = streaming.loadedPatches.flatMap(({planned: {id}, result}) => {
      const drawn = view.patches.get(patchIdToString(id));
      return drawn === undefined ? [] : [{id, geometry: drawn.geometry, source: result.source}];
    });
    view.debug = debugObjects(modes, patches, streaming.loadedBricks.map(({id}) => id), parameters);
  };

  const pointer = new THREE.Vector2(0, 0);
  renderer.domElement.addEventListener('pointermove', event => {
    const {left, top, width, height} = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - left) / width) * 2 - 1, 1 - ((event.clientY - top) / height) * 2);
  });
  let dugAt = -Infinity;
  const digAtPointer = (): void => {
    const now = performance.now();
    // Holding the key repeats it, faster than an edit may follow another.
    if (now - dugAt < DIG_INTERVAL_MS) return;
    const centre = view.pick(pointer.x, pointer.y);
    if (centre === null) return;
    dugAt = now;
    digger.dig(centre, undefined, now).catch((error: unknown) => console.error('the dig was not stored', error));
  };

  window.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'd') digAtPointer();
    if (event.key === 'g') view.clearGround = !view.clearGround;
    const mode = DEBUG_MODES[Number.parseInt(event.key, 10) - 1];
    if (debugUsable && mode !== undefined) debugModes = toggleDebugMode(debugModes, mode);
  });

  const player = requestedPath === 'orbit' ? new CameraPathPlayer(ORBIT_PATH) : null;
  if (player !== null) controls.enabled = false;

  let triangles = 0;
  let complete = false;
  let lastStart = performance.now();
  const overlayText = (): string => {
    const stats = client.stats();
    const {patches, bricks, failed} = streaming.status;
    const overlayStats: OverlayStats = {
      profile,
      planetId: client.planetId,
      worldRevision: `${client.worldRevision.epoch}.${client.worldRevision.sequence}`,
      visiblePatches: view.patches.size,
      frame: frameTimes.summary(),
      cold: stats.cold,
      warm: stats.warm,
      // The queue depth and the busy workers are what the stream says the service is doing.
      queueDepth: stats.jobs.filter(job => job.state === 'queued').length,
      workersBusy: stats.jobs.filter(job => job.state === 'running').length,
      bytesResident: stats.bytesResident,
      cacheHitRate: stats.cacheHitRate,
      generationCalls: stats.generationCalls,
      bytesSent: stats.bytesSent,
      bytesReceived: stats.bytesReceived,
    };
    const dug = digger.report;
    const lines = [
      formatOverlay(overlayStats),
      `ground   level ${level} around ${formatPlace(streaming.plan.centre)} · ${patches.loaded} of ${patches.wanted} patches · ` +
        (streaming.showsBricks ? `${bricks.loaded} of ${bricks.wanted} bricks` : `no bricks above level ${parameters.finestPatchLevel}`) +
        // What has come is not on screen before its mesh is built.
        (view.unbuilt === 0 ? '' : ` · ${view.unbuilt} still to draw`) +
        (failed === 0 ? '' : ` · ${failed} FAILED`),
      `digs     ${dug.applied} applied · ${dug.waiting} waiting` +
        (dug.lastMs === null
          ? ''
          : ` · the last drawn after ${dug.lastMs.toFixed(0)} ms, from ${dug.lastProducts} products in ${(dug.lastBytes / 1024).toFixed(0)} KB packed`) +
        (dug.refused === null ? '' : ` · ${dug.refused}`),
      debugUsable
        ? `debug    ${debugModes.length === 0 ? 'off' : formatDebugModes(debugModes)} (keys 1-${DEBUG_MODES.length})`
        : 'debug    unavailable: the debug modes need a loopback origin',
      `keys     d digs at the pointer · g ${view.clearGround ? 'closes' : 'sees through'} the ground · right-drag moves`,
      `world    ${world.worldId}`,
    ];
    return lines.join('\n');
  };

  renderer.setAnimationLoop(() => {
    const frameStart = performance.now();
    if (player !== null && !player.done) {
      const sample = player.next();
      camera.position.set(...sample.position);
      camera.lookAt(...sample.target);
    } else if (player === null) {
      controls.update();
    }
    camera.updateMatrixWorld();

    const update = view.update(streaming, Math.min(BUILD_MS.most, Math.max(BUILD_MS.least, (frameStart - lastStart) / 2)));
    lastStart = frameStart;
    complete = update.complete;
    if (complete) drawDebug();
    // A picture that would come out the same is not drawn again: a page left open costs nothing.
    const showing = [view.revision, ...camera.matrixWorld.elements].join(' ');
    if (showing !== shown) {
      shown = showing;
      view.lookFrom(camera);
      gpuTimer.begin();
      renderer.render(view.scene, view.camera);
      gpuTimer.end();
      const drawnAt = performance.now();
      triangles = renderer.info.render.triangles;
      // Building the buffers and the draw that uploads them is what can be measured here, shared out over
      // the products of the frame; a GPU timer query measures the draw itself when the browser offers one.
      for (const key of update.built) client.recordUpload(key, (drawnAt - frameStart) / update.built.length);
      frameTimes.recordCpu(drawnAt - frameStart);
    }
    if (complete && streaming.settled) digger.drawn(performance.now());

    const measured = gpuTimer.poll();
    if (measured !== null) frameTimes.recordGpu(measured);
    const text = overlayText();
    if (overlay.textContent !== text) overlay.textContent = text;
  });

  // The checks read the sprint files and the test fixtures, so they exist in development only; the
  // build drops this branch and everything it would import.
  const checks = document.getElementById('checks');
  if (import.meta.env.DEV && debugUsable && checks !== null) {
    const {startChecks} = await import('../checks/run.ts');
    startChecks(checks, {
      client,
      stream: streaming,
      view,
      digger,
      ready: () => complete && streaming.settled,
      overlayText: () => overlay.textContent ?? '',
      triangles: () => triangles,
    });
    // The panel takes a side of the window, so the canvas is fitted again.
    fitCanvas();
  }
}

start().catch((error: unknown) => {
  // On the page and in the console: a startup failure the developer cannot see in devtools is a
  // failure they have to guess at.
  console.error('the viewer could not start', error);
  overlay.textContent = `the viewer could not start: ${(error as Error).message}`;
});
