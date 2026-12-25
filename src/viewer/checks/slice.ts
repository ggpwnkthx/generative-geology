// What sprint 06 shows on screen, as checks that run in the page and in the tests: patches in their
// own cells, both sides of each tier cut-off, joins without a gap, the caves, and digging.
//
// They look at what is drawn, the vertices, and hold it against the plan and the products. Each returns
// what it found and throws when it does not hold.
import {ProductClient, type EditStorage, type EditTabs} from '@planet/client';
import {
  brickIdToString,
  cellAt,
  cellNeighbor,
  cellAncestor,
  fluidCode,
  patchIdToString,
  profileParameters,
  type EdgeDirection,
  type PatchId,
  type Vec3,
} from '@planet/core';
import {tunnelDigs} from '../../../tests/fixtures/slice/digging.ts';
import {Digger} from '../streaming/digging.ts';
import {heightOn} from '../streaming/ground.ts';
import type {Geometry} from '../streaming/patch-geometry.ts';
import {cutOffPairs, patchMeters} from '../streaming/plan.ts';
import {FixedLevelStream} from '../streaming/stream.ts';
import {SliceView} from '../streaming/view.ts';

const EDGES: readonly EdgeDirection[] = ['e', 'n', 'w', 's'];

function must(condition: boolean, failure: string): asserts condition {
  if (!condition) throw new Error(failure);
}

function geometryOf(view: SliceView, name: string): Geometry {
  const drawn = view.patches.get(name);
  must(drawn !== undefined, `patch ${name} is not drawn`);
  return drawn.geometry;
}

/** Where a vertex is on the planet. */
function vertex({anchor, positions}: Geometry, index: number): Vec3 {
  return {x: anchor.x + positions[index * 3]!, y: anchor.y + positions[index * 3 + 1]!, z: anchor.z + positions[index * 3 + 2]!};
}

function distance(a: Vec3, b: Vec3): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
}

function edgeOf(geometry: Geometry, edge: EdgeDirection): Vec3[] {
  const samples = Math.round(Math.sqrt(geometry.positions.length / 3));
  const last = samples - 1;
  return Array.from({length: samples}, (_unused, at) =>
    vertex(geometry, edge === 's' ? at : edge === 'n' ? last * samples + at : at * samples + (edge === 'e' ? last : 0)),
  );
}

/** Every patch lies in its own cell of the partition. */
export function checkPlaces(stream: FixedLevelStream, view: SliceView): string {
  let points = 0;
  for (const [name, {id}] of stream.plan.patches) {
    const geometry = geometryOf(view, name);
    const samples = Math.round(Math.sqrt(geometry.positions.length / 3));
    // Not the outermost vertices: they are on the cell's sides.
    for (let row = 1; row < samples - 1; row += 9) {
      for (let column = 1; column < samples - 1; column += 9) {
        const owner = patchIdToString(cellAt(vertex(geometry, row * samples + column), id.level));
        must(owner === name, `patch ${name} is drawn over cell ${owner}`);
        points++;
      }
    }
  }
  return `${stream.plan.patches.size} patches lie on the planet inside their own cells, at ${points.toLocaleString('en')} vertices`;
}

/** Patches of both sides of each tier cut-off are here, and touch. The levels are the profile's. */
export function checkCutOffs(stream: FixedLevelStream): string {
  const found: string[] = [];
  for (const [below, from] of cutOffPairs(profileParameters('dev'))) {
    const at = (level: number) => stream.loadedPatches.filter(({planned}) => planned.id.level === level);
    must(at(below).length > 0 && at(from).length > 0, `there are no patches on both sides of the cut-off at level ${from}`);
    const joins = at(from).reduce((sum, {planned}) => sum + planned.coarserEdges.size, 0);
    must(joins > 0, `no patch of level ${from} touches one of level ${below}`);
    found.push(`levels ${below} and ${from} meet along ${joins} edges`);
  }
  return found.join(', ');
}

/** Every two patches that touch share the line they meet along, whatever their levels. */
export function checkJoins(stream: FixedLevelStream, view: SliceView): string {
  const {patches} = stream.plan;
  let [same, coarser, worst] = [0, 0, 0];
  for (const [name, {id, coarserEdges}] of patches) {
    for (const edge of EDGES) {
      const next = cellNeighbor(id, edge);
      must(next.kind === 'cell', 'an edge neighbour always exists');
      const own = edgeOf(geometryOf(view, name), edge);
      const towards = coarserEdges.has(edge) ? parentOf(next.id) : next.id;
      // A finer neighbour does the joining, and is looked at from its own side.
      if (!patches.has(patchIdToString(towards))) continue;
      const beyond = geometryOf(view, patchIdToString(towards));
      const theirs = EDGES.flatMap(side => edgeOf(beyond, side));
      // What float32 leaves of a distance from the anchor, for both patches.
      const allowed = 1e-6 * patchMeters(towards.level, profileParameters('dev'));
      own.forEach((point, at) => {
        // Between two samples of a coarser patch, its quad's side runs straight.
        const wanted = coarserEdges.has(edge) && at % 2 === 1 ? middle(own[at - 1]!, own[at + 1]!) : nearest(point, theirs);
        const gap = distance(point, wanted);
        must(gap <= allowed, `patch ${name} is ${gap.toFixed(3)} m from ${patchIdToString(towards)} on its ${edge} edge`);
        worst = Math.max(worst, gap / patchMeters(towards.level, profileParameters('dev')));
      });
      if (coarserEdges.has(edge)) coarser++;
      else same++;
    }
  }
  must(coarser > 0, 'no two levels meet');
  return `${coarser} joins between levels and ${same} within one are closed, to ${worst.toExponential(0)} of a patch`;
}

function parentOf(id: PatchId): PatchId {
  return cellAncestor(id, id.level - 1);
}

function middle(a: Vec3, b: Vec3): Vec3 {
  return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2};
}

function nearest(point: Vec3, others: readonly Vec3[]): Vec3 {
  return others.reduce((best, other) => (distance(point, other) < distance(point, best) ? other : best));
}

function trianglesIn(view: SliceView, name: string): number {
  return (view.bricks.get(name)?.geometry.indices.length ?? 0) / 3;
}

/**
 * How many sides of the walls' triangles no other triangle shares, below the ground. The walls end where
 * a patch goes on; an end further down would be a hole one could look out of.
 */
function holesInWalls(stream: FixedLevelStream, view: SliceView): number {
  // Two bricks round a vertex they share from different anchors, so it is looked up on two grids: the
  // edge of one's squares is the middle of the other's.
  const counts = [new Map<string, number>(), new Map<string, number>()];
  const sides: {from: Vec3; names: string[]}[] = [];
  const name = ({x, y, z}: Vec3, grid: number): string => [x, y, z].map(value => Math.round(value * 1_000 + grid / 2)).join(',');
  for (const {geometry} of view.bricks.values()) {
    const {indices} = geometry;
    for (let index = 0; index < indices.length; index++) {
      const next = index % 3 === 2 ? index - 2 : index + 1;
      const [from, to] = [vertex(geometry, indices[index]!), vertex(geometry, indices[next]!)];
      const names = counts.map((count, grid) => {
        const key = [name(from, grid), name(to, grid)].sort().join(' ');
        count.set(key, (count.get(key) ?? 0) + 1);
        return key;
      });
      sides.push({from, names});
    }
  }
  const open = sides.filter(({names}) => names.every((key, grid) => counts[grid]!.get(key) === 1));
  const {planetRadiusMeters} = profileParameters('dev');
  return open.filter(({from}) => {
    const patch = stream.patch(patchIdToString(cellAt(from, stream.plan.level)));
    const elevation = distance(from, {x: 0, y: 0, z: 0}) - planetRadiusMeters;
    return patch === undefined || elevation < heightOn(patch.product, from) - 2;
  }).length;
}

/** The slice's cavities are drawn: walls around open space, some of it dry and some under water. */
export function checkWalls(stream: FixedLevelStream, view: SliceView): string {
  let [dry, wet, triangles] = [0, 0, 0];
  for (const {id, product} of stream.loadedBricks) {
    const count = trianglesIn(view, brickIdToString(id));
    if (count === 0) continue;
    triangles += count;
    if (product.fluid!.includes(fluidCode('water'))) wet++;
    else dry++;
  }
  must(dry > 0, 'no dry cave is drawn');
  must(wet > 0, 'no flooded cavity is drawn');
  const holes = holesInWalls(stream, view);
  must(holes === 0, `the walls have holes under the ground, along ${holes} sides of triangles`);
  return `walls in ${dry} dry bricks and ${wet} with water, ${triangles.toLocaleString('en')} triangles, closed below the ground`;
}

export type DigCheckOptions = {
  readonly baseUrl: string;
  readonly worldId: string;
  readonly userId: string;
  readonly place: Vec3;
  /** Injected for tests, which have no IndexedDB. */
  readonly storage?: EditStorage;
  readonly tabs?: EditTabs;
};

/** Digs the start of the edge tunnel as the page's key does, and looks at what is drawn before and after. */
export async function checkViewerDig(options: DigCheckOptions): Promise<string> {
  const client = new ProductClient({...options, maxCachedProducts: 4_096, maxCachedBytes: 256 * 1024 * 1024});
  const {profile} = await client.connect();
  const parameters = profileParameters(profile);
  const events: {stream: FixedLevelStream | null} = {stream: null};
  let heard = false;
  const live = client.openEvents({
    onMessage: () => {
      heard = true;
      events.stream?.refresh();
    },
  });
  const digger = await Digger.open({...options, client});
  try {
    await until(() => heard, 'the event stream said nothing');
    const digs = tunnelDigs('Edge tunnel').slice(0, 4);
    const stream = new FixedLevelStream(
      {client, parameters, level: parameters.finestPatchLevel, answersDue: () => digger.waiting > 0},
      options.place,
    );
    events.stream = stream;
    digger.shownBy(stream);
    const view = new SliceView(digs[0]!.centre, parameters);
    const settle = async (): Promise<void> => {
      await until(() => digger.waiting === 0 && stream.settled, 'the slice did not come in 2 minutes');
      while (!view.update(stream, 20).complete) await new Promise(resolve => setTimeout(resolve, 0));
    };
    await settle();
    const hashes = () => new Map([...stream.loadedPatches, ...stream.loadedBricks].map(({result}) => [identityOf(result.key), result.contentHash]));
    const [before, patches, bricks] = [hashes(), new Map(view.patches), new Map(view.bricks)];
    const fetched = client.stats().generationCalls;

    for (const {centre, radiusMeters} of digs) await digger.dig(centre, radiusMeters);
    await settle();
    must(digger.report.applied === digs.length, `${digger.report.applied} of ${digs.length} digs were applied: ${String(digger.report.refused)}`);

    const after = hashes();
    let opened = 0;
    for (const [name, {geometry}] of view.patches) {
      const old = patches.get(name)!.geometry;
      if (geometry.indices.length < old.indices.length) opened++;
      const {result} = stream.patch(name)!;
      // What did not change was not built again: it is the very same mesh.
      must((geometry === old) === (before.get(identityOf(result.key)) === result.contentHash), `patch ${name} was built again for nothing`);
    }
    must(opened > 0, 'the ground did not open where the tunnel starts');
    let walls = 0;
    for (const name of view.bricks.keys()) if (!bricks.has(name)) walls += trianglesIn(view, name);
    must(walls > 0, 'the walls of the tunnel are not drawn');
    must(holesInWalls(stream, view) === 0, 'the walls of the tunnel have holes');
    const changed = [...after].filter(([identity, hash]) => before.get(identity) !== hash).length;
    return (
      `${digs.length} digs through the edit queue changed ${changed} products, opened ${opened} patches and drew ${walls.toLocaleString('en')} ` +
      `triangles of tunnel; ${client.stats().generationCalls - fetched} products had to be fetched besides the answers`
    );
  } finally {
    events.stream?.close();
    digger.close();
    live.close();
  }
}

/** A key without its scope and revision, which change while the product stays. */
function identityOf(key: string): string {
  return /(patch|brick):[^:]+/.exec(key)?.[0] ?? key;
}

async function until(condition: () => boolean, failure: string): Promise<void> {
  const deadline = performance.now() + 120_000;
  while (!condition()) {
    must(performance.now() < deadline, failure);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
