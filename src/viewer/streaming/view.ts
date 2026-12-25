// The stream's products as meshes, drawn relative to the camera.
//
// The scene's axes stand at the place the page opened on: x east, y up, z south, in metres, so the
// camera controls work as on flat ground. The renderer's camera never leaves the origin. Each mesh sits
// at its anchor less the eye, both planet-fixed doubles, before anything is rounded to float32.
import {
  brickIdToString,
  brickMeters,
  brickOffset,
  brickOrigin,
  cellAt,
  cellCenter,
  patchIdToString,
  scaleVector,
  tangentFrame,
  type ProfileParameters,
  type Vec3,
} from '@planet/core';
import * as THREE from 'three';
import {brickGeometry, type BrickLookup} from './brick-geometry.ts';
import {wallsUnder} from './ground.ts';
import {patchGeometry, type Geometry} from './patch-geometry.ts';
import type {FixedLevelStream} from './stream.ts';

/** An object of the scene whose own coordinates are planet-fixed metres from an anchor. */
export type Placed = {readonly object: THREE.Object3D; readonly anchor: Vec3};

type Drawn = {
  readonly signature: string;
  /** Null for a brick with nothing to see in it. */
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material> | null;
  readonly geometry: Geometry;
};

export class SliceView {
  readonly scene = new THREE.Scene();
  /** The camera that is drawn with: at the origin, turned like the one the controls move. */
  readonly camera: THREE.PerspectiveCamera;
  readonly #parameters: ProfileParameters;
  /** Holds everything in planet-fixed axes, and turns them into the scene's. */
  readonly #planet = new THREE.Group();
  readonly #toScene = new THREE.Matrix4();
  readonly #origin: Vec3;
  readonly #patches = new Map<string, Drawn>();
  readonly #bricks = new Map<string, Drawn>();
  #debug: readonly Placed[] = [];
  #eye: Vec3;
  #seen = -1;
  #revision = 0;
  /** What is still to be built for the stream's present version. */
  #pending: {readonly key: string | null; readonly meters: number; readonly build: () => void}[] = [];
  readonly #ground = new THREE.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: 0.95});
  readonly #walls = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });

  /** `origin` is the planet-fixed position the scene's axes stand at. */
  constructor(origin: Vec3, parameters: ProfileParameters) {
    this.#origin = origin;
    this.#eye = origin;
    this.#parameters = parameters;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5e7);
    const {a: east, b: north, up} = tangentFrame(origin);
    this.#toScene.set(east.x, east.y, east.z, 0, up.x, up.y, up.z, 0, -north.x, -north.y, -north.z, 0, 0, 0, 0, 1);
    this.#planet.setRotationFromMatrix(this.#toScene);
    this.scene.add(this.#planet);
    this.scene.background = new THREE.Color(0x0a1220);
    this.scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x6b5f55, 1.6));
    const sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
    sun.position.set(-3, 4, 2);
    this.scene.add(sun);
  }

  /** The planet-fixed position of a point in the scene's axes. */
  toPlanet(point: THREE.Vector3): Vec3 {
    const [x, y, z] = new THREE.Vector3().copy(point).applyMatrix4(new THREE.Matrix4().copy(this.#toScene).transpose()).toArray();
    return {x: this.#origin.x + x, y: this.#origin.y + y, z: this.#origin.z + z};
  }

  /** The scene's coordinates of a planet-fixed position. */
  toScene({x, y, z}: Vec3): THREE.Vector3 {
    return new THREE.Vector3(x - this.#origin.x, y - this.#origin.y, z - this.#origin.z).applyMatrix4(this.#toScene);
  }

  /** Looks from where a camera in the scene's axes stands. */
  lookFrom(camera: THREE.PerspectiveCamera): void {
    this.camera.quaternion.copy(camera.quaternion);
    this.camera.aspect = camera.aspect;
    this.camera.fov = camera.fov;
    this.camera.updateProjectionMatrix();
    this.#eye = this.toPlanet(camera.position);
    for (const {mesh, geometry} of [...this.#patches.values(), ...this.#bricks.values()]) {
      if (mesh !== null) this.#place(mesh, geometry.anchor);
    }
    for (const {object, anchor} of this.#debug) this.#place(object, anchor);
  }

  /** Lets the ground be seen through, to look at the bricks under it. */
  set clearGround(clear: boolean) {
    this.#revision++;
    this.#ground.transparent = clear;
    this.#ground.opacity = clear ? 0.25 : 1;
    this.#ground.depthWrite = !clear;
    this.#ground.needsUpdate = true;
  }

  get clearGround(): boolean {
    return this.#ground.transparent;
  }

  /** What the debug modes draw, in place of what they drew before. */
  set debug(placed: readonly Placed[]) {
    this.#revision++;
    for (const {object} of this.#debug) {
      this.#planet.remove(object);
      object.traverse(part => {
        if (!(part instanceof THREE.Line || part instanceof THREE.Mesh)) return;
        part.geometry.dispose();
        part.material.dispose();
      });
    }
    this.#debug = placed;
    for (const {object, anchor} of placed) {
      this.#planet.add(object);
      this.#place(object, anchor);
    }
  }

  /** What each patch is drawn with, by its text ID. */
  get patches(): ReadonlyMap<string, {readonly geometry: Geometry}> {
    return this.#patches;
  }

  /** What each brick is drawn with. One that holds no wall has no triangles. */
  get bricks(): ReadonlyMap<string, {readonly geometry: Geometry}> {
    return this.#bricks;
  }

  /** Goes up whenever something in the scene is added, removed or drawn otherwise. The camera is not in it. */
  get revision(): number {
    return this.#revision;
  }

  /** How many meshes are still to be built from what has come. */
  get unbuilt(): number {
    return this.#pending.length;
  }

  /** The planet-fixed position a pointer is over, in normalized device coordinates, or null for the sky. */
  pick(x: number, y: number): Vec3 | null {
    this.scene.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const meshes = (drawn: ReadonlyMap<string, Drawn>): THREE.Mesh[] => [...drawn.values()].flatMap(({mesh}) => mesh ?? []);
    // Through ground that can be seen through, the walls under it are what is pointed at.
    const [walls, ground] = [meshes(this.#bricks), meshes(this.#patches)];
    const hit = this.clearGround
      ? (ray.intersectObjects(walls, false)[0] ?? ray.intersectObjects(ground, false)[0])
      : ray.intersectObjects([...walls, ...ground], false)[0];
    if (hit === undefined) return null;
    const offset = this.toPlanet(hit.point);
    // The hit is measured from the eye, which is the origin of what is drawn.
    return {
      x: offset.x - this.#origin.x + this.#eye.x,
      y: offset.y - this.#origin.y + this.#eye.y,
      z: offset.z - this.#origin.z + this.#eye.z,
    };
  }

  /**
   * Builds the meshes of what the stream has that is not drawn yet, for about `budgetMs`, and at least
   * one. Returns the keys of the products it built, and whether everything is drawn.
   */
  update(stream: FixedLevelStream, budgetMs: number): {readonly built: readonly string[]; readonly complete: boolean} {
    if (stream.version !== this.#seen) {
      this.#seen = stream.version;
      this.#pending = this.#changes(stream);
    }
    const built: string[] = [];
    const start = performance.now();
    for (let next = this.#pending.shift(); next !== undefined; next = this.#pending.shift()) {
      next.build();
      if (next.key !== null) built.push(next.key);
      if (performance.now() - start >= budgetMs) break;
    }
    return {built, complete: this.#pending.length === 0};
  }

  /** What has to be built or removed so that the meshes are what the stream has. */
  #changes(stream: FixedLevelStream): {key: string | null; meters: number; build: () => void}[] {
    const {patches} = stream.plan;
    const radius = this.#parameters.planetRadiusMeters;
    const work: {key: string | null; meters: number; build: () => void}[] = [];

    // The walls of a brick are drawn with it, or with the one before it along an axis: see
    // brick-geometry.ts. The service names bricks beyond every wall, so those need no look.
    const bricks = new Map(stream.loadedBricks.map(({id}) => [brickIdToString(id), id]));
    for (const name of [...this.#bricks.keys()]) if (!bricks.has(name)) this.#set(this.#bricks, name, null);
    const drawsWall = wallsUnder(name => stream.patch(name)?.product, stream.plan.level, radius);
    const size = brickMeters(this.#parameters);
    for (const [name, id] of bricks) {
      // A brick is drawn from itself, the bricks beyond its high sides and the patches over it.
      const from: (readonly ['patch' | 'brick', string])[] = [];
      const low = brickOrigin(id, this.#parameters);
      for (let corner = 0; corner < 8; corner++) {
        const step = [corner & 1, (corner >> 1) & 1, corner >> 2] as const;
        from.push(['brick', brickIdToString(brickOffset(id, ...step))]);
        // Twice as far as the brick, since its walls reach into the ones beyond.
        const place = {x: low.x + 2 * step[0] * size, y: low.y + 2 * step[1] * size, z: low.z + 2 * step[2] * size};
        from.push(['patch', patchIdToString(cellAt(place, stream.plan.level))]);
      }
      if (from.some(([type, needed]) => stream.isComing(type, needed))) continue;
      const signature = from
        .map(([type, needed]) => (type === 'patch' ? stream.patch(needed) : stream.brick(needed))?.result.contentHash ?? '-')
        .join(' ');
      if (this.#bricks.get(name)?.signature === signature) continue;
      const key = stream.brick(name)?.result.key ?? null;
      work.push({
        key,
        meters: this.#fromEye(low),
        build: () => {
          const lookup: BrickLookup = (...step) => stream.brick(brickIdToString(brickOffset(id, ...step)))?.product;
          this.#set(this.#bricks, name, {signature, geometry: brickGeometry(id, this.#parameters, lookup, drawsWall), material: this.#walls});
        },
      });
    }

    // Old ground stays until all of the new has come, so that moving never opens a hole.
    const loaded = stream.loadedPatches;
    if (loaded.length === patches.size) {
      for (const name of [...this.#patches.keys()]) if (!patches.has(name)) this.#set(this.#patches, name, null);
    }
    for (const {planned, product, result} of loaded) {
      const name = patchIdToString(planned.id);
      const signature = [result.contentHash, ...planned.coarserEdges, ...planned.coarserCorners].join(' ');
      if (this.#patches.get(name)?.signature === signature) continue;
      const openings = stream.showsBricks && planned.id.level === stream.plan.level;
      work.push({
        key: result.key,
        meters: this.#fromEye(scaleVector(cellCenter(planned.id), radius)),
        build: () => {
          const geometry = patchGeometry(product, planned, radius, openings);
          this.#set(this.#patches, name, {signature, geometry, material: this.#ground});
        },
      });
    }
    // What is near comes first.
    return work.sort((a, b) => a.meters - b.meters);
  }

  #fromEye({x, y, z}: Vec3): number {
    return Math.hypot(x - this.#eye.x, y - this.#eye.y, z - this.#eye.z);
  }

  #set(
    list: Map<string, Drawn>,
    name: string,
    next: {signature: string; geometry: Geometry; material: THREE.Material} | null,
  ): void {
    this.#revision++;
    const mesh = list.get(name)?.mesh ?? null;
    if (mesh !== null) {
      this.#planet.remove(mesh);
      mesh.geometry.dispose();
    }
    if (next === null) {
      list.delete(name);
      return;
    }
    const {signature, geometry, material} = next;
    if (geometry.indices.length === 0) {
      list.set(name, {signature, geometry, mesh: null});
      return;
    }
    const buffers = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.BufferAttribute(geometry.positions, 3))
      .setAttribute('color', new THREE.BufferAttribute(geometry.colors, 3))
      .setIndex(new THREE.BufferAttribute(geometry.indices, 1));
    const added = new THREE.Mesh(buffers, material);
    this.#planet.add(added);
    this.#place(added, geometry.anchor);
    list.set(name, {signature, geometry, mesh: added});
  }

  #place(object: THREE.Object3D, anchor: Vec3): void {
    object.position.set(anchor.x - this.#eye.x, anchor.y - this.#eye.y, anchor.z - this.#eye.z);
  }
}

/** The planet-fixed position over a direction at an elevation. */
export function positionAt(direction: Vec3, elevationMeters: number, parameters: ProfileParameters): Vec3 {
  return scaleVector(direction, parameters.planetRadiusMeters + elevationMeters);
}
