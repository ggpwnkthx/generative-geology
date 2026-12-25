// The viewer: it draws what the service sends and generates nothing.
//
// A page load creates a dev world (unless the URL names one), connects the client to it, fetches the
// sixteen level 2 patches of face 0, verifies their hashes, draws them, and reports what that cost in the
// stats overlay. The debug modes and the camera-path replay are available on a loopback origin only.
import {brickIdToString, brickMeters, DEV_SEED, profileParameters, type PatchId, type ProfileParameters} from '@planet/core';
import {ProductClient, type ProductResult} from '@planet/client';
import {HEADERS, PROTOCOL_VERSION, type ProductRef, type WorldResponse} from '@planet/protocol';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {brickPiece} from '../debug/partition.ts';
import {buildDebugGroup, type DebugTile} from '../debug/scene.ts';
import {DEBUG_MODES, debugAllowed, formatDebugModes, parseDebugModes, toggleDebugMode} from '../debug/modes.ts';
import {FrameTimes} from '../overlay/frame-time.ts';
import {GpuTimer} from '../overlay/gpu-time.ts';
import {formatOverlay, type OverlayStats} from '../overlay/stats.ts';
import {CameraPathPlayer, ORBIT_PATH} from './camera-path.ts';
import {globeGeometry} from './globe.ts';
import {describePlaceholderPlanet} from './placeholder-planet.ts';
import {tileGeometry, tilePlacement, type TileGeometry} from './tiles.ts';

/** The vertices a patch was drawn with on the globe, for the checks. */
type PatchOnGlobe = {readonly id: PatchId; readonly positions: Float32Array};

const params = new URLSearchParams(location.search);
const requestedWorld = params.get('world');
const requestedPath = params.get('path');

// The fixed development seed. Nothing in the viewer generates planet data: the bare globe is a
// stand-in for ground the service cannot generate yet, and the patches it does generate lie on it.
const planet = describePlaceholderPlanet(DEV_SEED);

const container = document.getElementById('app');
const overlayElement = document.getElementById('overlay');
if (container === null || overlayElement === null) throw new Error('index.html is missing #app or #overlay');
const app: HTMLElement = container;
const overlay: HTMLElement = overlayElement;

const renderer = new THREE.WebGLRenderer({antialias: true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(app.clientWidth, app.clientHeight);
app.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070c);

const camera = new THREE.PerspectiveCamera(45, app.clientWidth / app.clientHeight, 0.1, 100);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 0.4;
controls.maxDistance = 12;

/** Points the camera at the globe and the tile sheet, far enough back for both to fit. */
function frameScene(): void {
  const halfWidth = 1.9;
  const halfHeight = 1.4;
  const half = Math.tan((camera.fov * Math.PI) / 360);
  const distance = Math.max(halfHeight / half, halfWidth / (half * camera.aspect)) + 0.6;
  controls.target.set(-1, 0, 0);
  camera.position.set(-1, 0.5, distance);
  controls.update();
}
frameScene();

const GLOBE_CENTER: readonly [number, number, number] = [-1.6, 0, 0];

const globe = new THREE.Mesh(
  new THREE.IcosahedronGeometry(planet.radius, planet.detail),
  new THREE.MeshStandardMaterial({color: planet.color, flatShading: true, roughness: 0.85, metalness: 0.05}),
);
globe.position.set(...GLOBE_CENTER);
scene.add(globe);
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x1a1410, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(4, 3, 5);
scene.add(sun);

function fitCanvas(): void {
  camera.aspect = app.clientWidth / Math.max(1, app.clientHeight);
  camera.updateProjectionMatrix();
  renderer.setSize(app.clientWidth, app.clientHeight);
}
window.addEventListener('resize', fitCanvas);

// The tiles the page has drawn, and the debug group built from them.
const tiles = new THREE.Group();
scene.add(tiles);
let debugGroup: THREE.Group | null = null;
let debugModes = parseDebugModes(params.get('debug'));
let debugUsable = false;
/** What the brick lattice's line in the overlay says; empty while the mode is off. */
let bricksLine = '';
const drawn: DebugTile[] = [];
const drawnProducts: ProductResult[] = [];
const drawnKeys = new Map<string, string>();
const onGlobe: PatchOnGlobe[] = [];

const frameTimes = new FrameTimes();
const gpuTimer = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);

/** Fetches the service's health, which is also what says whether the debug modes may be used. */
async function serviceHealth(): Promise<{debug?: {allowed?: boolean}}> {
  const response = await fetch('./api/health');
  if (!response.ok) throw new Error(`the service answered ${response.status} for its health`);
  return (await response.json()) as {debug?: {allowed?: boolean}};
}

/** Creates the dev world this page draws, unless the URL already names one. */
async function worldFor(): Promise<WorldResponse> {
  if (requestedWorld !== null) {
    const response = await fetch(`./api/worlds/${encodeURIComponent(requestedWorld)}`);
    if (!response.ok) throw new Error(`the service answered ${response.status} for world ${requestedWorld}`);
    return (await response.json()) as WorldResponse;
  }
  const response = await fetch('./api/worlds', {
    method: 'POST',
    // A service with sign-in refuses a POST without the last one, which another site cannot send.
    headers: {'content-type': 'application/json', [HEADERS.request]: '1'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}),
  });
  if (!response.ok) throw new Error(`the service answered ${response.status} while creating a world`);
  return (await response.json()) as WorldResponse;
}

/** The tier a patch's level implies, from the profile's cut-offs. */
function tierOf(level: number, cutOffs: {readonly domain: number; readonly subBasin: number}): DebugTile['tier'] {
  if (level >= cutOffs.subBasin) return 'sub-basin';
  if (level >= cutOffs.domain) return 'domain';
  return 'global';
}

function rebuildDebug(parameters: ProfileParameters): void {
  if (debugGroup !== null) {
    scene.remove(debugGroup);
    debugGroup.traverse(object => {
      if (!(object instanceof THREE.Line || object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      object.material.dispose();
    });
    debugGroup = null;
  }
  bricksLine = '';
  if (!debugUsable || debugModes.length === 0) return;
  debugGroup = buildDebugGroup(debugModes, drawn, planet.radius, parameters, GLOBE_CENTER);
  scene.add(debugGroup);
  if (debugModes.includes('bricks')) {
    const {middle, bricks} = brickPiece(parameters);
    bricksLine =
      `bricks   ${bricks.length} of ${brickMeters(parameters)} m along the ground around ${brickIdToString(middle)}, ` +
      'where faces 0, 1 and 4 meet (ringed on the globe)';
  }
}

function patchMesh(geometry: Omit<TileGeometry, 'bounds'>): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.BufferGeometry()
      .setAttribute('position', new THREE.BufferAttribute(geometry.positions, 3))
      .setAttribute('color', new THREE.BufferAttribute(geometry.colors, 3))
      .setIndex(new THREE.BufferAttribute(geometry.indices, 1)),
    new THREE.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0.02}),
  );
}

/** Fetches one patch, verifies it through the client, and draws it on the globe and on the sheet. */
async function drawTile(client: ProductClient, id: PatchId, cutOffs: {domain: number; subBasin: number}): Promise<void> {
  const ref: ProductRef = {type: 'patch', id, channels: ['height', 'material']};
  const result = await client.getProduct(ref);
  if (result.product.type !== 'patch') return;

  const received = performance.now();
  const placement = tilePlacement(id);
  const geometry = tileGeometry(result.product, placement);
  tiles.add(patchMesh(geometry));
  const globePatch = globeGeometry(result.product, planet.radius);
  globe.add(patchMesh(globePatch));
  renderer.render(scene, camera);
  const drawnAt = performance.now();
  // Building the buffers and the first draw that uploads them is what this sprint can measure; a
  // GPU timer query measures the draw itself when the browser offers one.
  client.recordUpload(result.key, drawnAt - received);

  drawn.push({
    id,
    placement,
    bounds: geometry.bounds,
    tier: tierOf(id.level, cutOffs),
    cacheState: result.source === 'client-cache' ? 'client' : result.source === 'service-cache' ? 'service' : 'generated',
  });
  drawnProducts.push(result);
  onGlobe.push({id, positions: globePatch.positions});
  drawnKeys.set(result.key, `${id.face}.${id.level}.${id.x}.${id.y}`);
}

async function start(): Promise<void> {
  const health = await serviceHealth();
  debugUsable = debugAllowed({hostname: location.hostname, serviceAllows: health.debug?.allowed === true});

  const world = await worldFor();
  const client = new ProductClient({baseUrl: './api', worldId: world.worldId});
  const connected = await client.connect();
  const profile = connected.profile;

  // The stream keeps the client's index current, which is what lets it serve an unedited product
  // from its own cache. It covers the whole world: what is drawn here is a face of the planet.
  client.openEvents();

  // The cut-off levels are profile parameters; the viewer reads them from the core rather than
  // deciding them, because a patch's level alone fixes its tiers.
  const parameters = profileParameters(profile);
  const cutOffs = {domain: parameters.domainCutOffLevel, subBasin: parameters.subBasinCutOffLevel};
  const requested: PatchId[] = [];
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) requested.push({face: 0, level: 2, x, y});
  }
  for (const id of requested) {
    try {
      await drawTile(client, id, cutOffs);
    } catch (error) {
      console.warn(`patch ${id.face}.${id.level}.${id.x}.${id.y} was not drawn: ${(error as Error).message}`);
    }
  }
  rebuildDebug(parameters);
  renderer.render(scene, camera);
  const triangles = renderer.info.render.triangles;

  window.addEventListener('keydown', event => {
    const index = Number.parseInt(event.key, 10) - 1;
    if (!debugUsable || Number.isNaN(index) || index < 0 || index >= DEBUG_MODES.length) return;
    debugModes = toggleDebugMode(debugModes, DEBUG_MODES[index]!);
    rebuildDebug(parameters);
  });

  const player = requestedPath === 'orbit' ? new CameraPathPlayer(ORBIT_PATH) : null;
  if (player !== null) controls.enabled = false;

  renderer.setAnimationLoop(() => {
    const frameStart = performance.now();
    if (player !== null && !player.done) {
      const sample = player.next();
      camera.position.set(...sample.position);
      camera.lookAt(...sample.target);
    } else {
      controls.update();
    }

    gpuTimer.begin();
    renderer.render(scene, camera);
    gpuTimer.end();
    frameTimes.recordCpu(performance.now() - frameStart);
    const measured = gpuTimer.poll();
    if (measured !== null) frameTimes.recordGpu(measured);

    const stats = client.stats();
    const overlayStats: OverlayStats = {
      profile,
      planetId: client.planetId,
      worldRevision: `${client.worldRevision.epoch}.${client.worldRevision.sequence}`,
      visiblePatches: drawn.length,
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
    const debugLine = debugUsable
      ? `debug    ${debugModes.length === 0 ? 'off' : formatDebugModes(debugModes)} (keys 1-${DEBUG_MODES.length})`
      : 'debug    unavailable: the debug modes need a loopback origin';
    const idsLine = debugUsable && debugModes.includes('ids') ? `ids      ${[...drawnKeys.values()].join(' ')}` : '';
    overlay.textContent = [formatOverlay(overlayStats), debugLine, idsLine, bricksLine].filter(line => line !== '').join('\n');
  });

  // The checks read the sprint files and the test fixtures, so they exist in development only; the
  // build drops this branch and everything it would import.
  const checks = document.getElementById('checks');
  if (import.meta.env.DEV && debugUsable && checks !== null) {
    const {startChecks} = await import('../checks/run.ts');
    startChecks(checks, {
      client,
      requested,
      drawn: drawnProducts,
      onGlobe,
      overlayText: () => overlay.textContent ?? '',
      triangles,
    });
    // The panel takes a side of the window, so the canvas and the view are fitted again.
    fitCanvas();
    if (player === null) frameScene();
  }
}

start().catch((error: unknown) => {
  // On the page and in the console: a startup failure the developer cannot see in devtools is a
  // failure they have to guess at.
  console.error('the viewer could not start', error);
  overlay.textContent = `the viewer could not start: ${(error as Error).message}`;
});
