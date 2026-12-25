// The edited-product index: what a product's revision is, and what a client may load.
//
// BUILD_PLAN.md, "Service protocol": the service keeps an edited-product index for each world —
// the product revision of every edited product, plus the edited bricks, around which the client
// widens its own culling bounds. It can be rebuilt from the revisions stored with the edits, which
// is exactly what this module does: every answer is derived from the world's edit state rather than
// kept in a second structure that could drift from it.
import type {BrickId} from '@planet/core';
import {
  compareRevisions,
  identityText,
  type BrickBox,
  type EditedBrick,
  type EditedProduct,
  type EditedProductIndex,
  type IndexChange,
  type ProductIdentity,
  type Revision,
} from '@planet/protocol';
import {brickKey, bricksReadBy, identitiesReading, parseBrickKey} from './dependencies.ts';
import type {EditedState, ProductEdits, WorldState} from './state.ts';

/** Ascending text order. Never `localeCompare`: the order must not depend on a locale. */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The canonical keys of the bricks a product reads, including its halo. */
function readSet(identity: ProductIdentity): Set<string> {
  return new Set(bricksReadBy(identity).map(brickKey));
}

/** True when a brick lies inside an area. */
export function insideArea(brick: BrickId, area: BrickBox): boolean {
  return (
    brick.i >= area.i0 &&
    brick.i <= area.i1 &&
    brick.j >= area.j0 &&
    brick.j <= area.j1 &&
    brick.k >= area.k0 &&
    brick.k <= area.k1
  );
}

/**
 * The revision that keys a product: the newest edit revision among the edited bricks and fluid
 * bodies it reads, or null when it reads none — an unedited product, which uses the planet key.
 */
export function productRevision(state: WorldState, identity: ProductIdentity): Revision | null {
  const read = readSet(identity);
  let newest: Revision | null = null;
  for (const key of read) {
    const entry = state.bricks.get(key);
    if (entry !== undefined && (newest === null || compareRevisions(entry.revision, newest) > 0)) {
      newest = entry.revision;
    }
  }
  for (const body of state.fluids.values()) {
    if (!body.bricks.some(brick => read.has(brickKey(brick)))) continue;
    if (newest === null || compareRevisions(body.revision, newest) > 0) newest = body.revision;
  }
  return newest;
}

/** The edited state a product reads, in the order the generator must apply it. */
export function editsFor(state: EditedState, identity: ProductIdentity): ProductEdits {
  const read = readSet(identity);
  const digs = state.digLog
    .filter(record => record.bricks.some(brick => read.has(brickKey(brick))))
    .map(record => record.operation);
  const fluids = [...state.fluids.values()]
    .filter(body => body.bricks.some(brick => read.has(brickKey(brick))))
    .sort((a, b) => byText(a.body, b.body))
    .map(body => ({body: body.body, level: body.level, bricks: body.bricks}));
  return {digs, fluids};
}

/** Every product identity that reads one of these bricks, deduplicated and in a stable order. */
export function identitiesReadingBricks(bricks: readonly BrickId[]): ProductIdentity[] {
  const identities = new Map<string, ProductIdentity>();
  for (const brick of bricks) {
    for (const identity of identitiesReading(brick)) {
      identities.set(identityText(identity), identity);
    }
  }
  return [...identities.entries()].sort(([a], [b]) => byText(a, b)).map(([, identity]) => identity);
}

/**
 * The index changes an edit made: every product that now has a new revision, and every brick the
 * edit touched.
 */
export function indexChangesFor(state: WorldState, bricks: readonly BrickId[]): IndexChange[] {
  const changes: IndexChange[] = [];
  for (const identity of identitiesReadingBricks(bricks)) {
    const revision = productRevision(state, identity);
    if (revision !== null) changes.push({kind: 'product', identity, revision});
  }
  const edited = new Map<string, BrickId>();
  for (const brick of bricks) {
    if (state.bricks.has(brickKey(brick))) edited.set(brickKey(brick), brick);
  }
  for (const [key, brick] of [...edited.entries()].sort(([a], [b]) => byText(a, b))) {
    const entry = state.bricks.get(key);
    if (entry !== undefined) changes.push({kind: 'brick', brick, revision: entry.revision});
  }
  return changes;
}

/**
 * The edited-product index for an area, or for the whole world when no area is named.
 *
 * A product is listed when it reads anything inside the area and has a revision; a brick is listed
 * when it lies inside the area and has been edited.
 */
export function indexFor(state: WorldState, area: BrickBox | null): EditedProductIndex {
  const touched: BrickId[] = [...state.bricks.keys()].map(parseBrickKey);
  for (const body of state.fluids.values()) touched.push(...body.bricks);

  const products: EditedProduct[] = [];
  for (const identity of identitiesReadingBricks(touched)) {
    const revision = productRevision(state, identity);
    if (revision === null) continue;
    if (area !== null && !bricksReadBy(identity).some(brick => insideArea(brick, area))) continue;
    products.push({identity, revision});
  }

  const editedBricks: EditedBrick[] = [];
  for (const [key, entry] of [...state.bricks.entries()].sort(([a], [b]) => byText(a, b))) {
    const brick = parseBrickKey(key);
    if (area !== null && !insideArea(brick, area)) continue;
    editedBricks.push({brick, revision: entry.revision});
  }

  return {products, bricks: editedBricks};
}
