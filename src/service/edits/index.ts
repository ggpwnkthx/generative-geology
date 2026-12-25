// The edited-product index: what a product's revision is, and what a client may load.
//
// BUILD_PLAN.md, "Service protocol": the service keeps an edited-product index for each world —
// the product revision of every edited product, plus the edited bricks, around which the client
// widens its own culling bounds. It can be rebuilt from the revisions stored with the edits: one
// function writes it, `recordEdit`, and loading a saved world calls it for each edit in the log.
import {NO_EDITS, type BrickId, type VolumeEdits} from '@planet/core';
import {
  identityText,
  type BrickBox,
  type EditedBrick,
  type EditedProduct,
  type EditedProductIndex,
  type IndexChange,
  type ProductIdentity,
  type Revision,
} from '@planet/protocol';
import {brickKey, brickProductsReading, bricksReadByBrick, HALO_BRICKS} from './dependencies.ts';
import type {AppliedEdit, EditedState, WorldState} from './state.ts';

/** Ascending text order. Never `localeCompare`: the order must not depend on a locale. */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when a brick lies inside an area, or no further outside it than a number of bricks. */
export function insideArea(brick: BrickId, area: BrickBox, beyond = 0): boolean {
  return (
    brick.i >= area.i0 - beyond &&
    brick.i <= area.i1 + beyond &&
    brick.j >= area.j0 - beyond &&
    brick.j <= area.j1 + beyond &&
    brick.k >= area.k0 - beyond &&
    brick.k <= area.k1 + beyond
  );
}

/** The products that read what an edit changed, in ascending order of their text. */
export function productsChangedBy({bricks, fluidBricks, patches}: Pick<AppliedEdit, 'bricks' | 'fluidBricks' | 'patches'>): ProductIdentity[] {
  const identities: ProductIdentity[] = [
    ...brickProductsReading([...bricks, ...fluidBricks]).map(id => ({type: 'brick', id}) as const),
    ...patches.map(id => ({type: 'patch', id}) as const),
  ];
  return identities
    .map(identity => ({identity, text: identityText(identity)}))
    .sort((a, b) => byText(a.text, b.text))
    .map(({identity}) => identity);
}

/**
 * Takes an edit into a world's log and index, and returns what that changed in the index.
 *
 * The edits must come in the order they were applied. The volume edits and the head are the
 * caller's to replace.
 */
export function recordEdit(state: WorldState, edit: AppliedEdit): IndexChange[] {
  const {editId, revision, schemaVersion} = edit;
  const position = state.applied.size;
  state.applied.set(editId, edit);
  state.outcomes.set(editId, {outcome: {status: 'applied', revision}, schemaVersion});

  const changes: IndexChange[] = [];
  for (const identity of productsChangedBy(edit)) {
    state.products.set(identityText(identity), {identity, revision});
    changes.push({kind: 'product', identity, revision});
  }
  for (const id of edit.patches) append(state.patches, identityText({type: 'patch', id}), position);
  for (const key of new Set([...edit.bricks, ...edit.fluidBricks].map(brickKey))) append(state.changes, key, position);
  for (const brick of edit.bricks) {
    const key = brickKey(brick);
    const digs = state.bricks.get(key)?.digs ?? [];
    digs.push(position);
    state.bricks.set(key, {brick, revision, digs});
    changes.push({kind: 'brick', brick, revision});
  }
  return changes;
}

function append(lists: Map<string, number[]>, key: string, position: number): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [position]);
  else list.push(position);
}

/** The world as it is now, for whoever needs it to stay that way: see `EditedState`. */
export function editedState({world, edits, bricks, patches, changes}: WorldState): EditedState {
  return {world, edits, bricks, patches, changes};
}

/**
 * The position of the last dig that changed a product's own bytes, or null when none did.
 *
 * Not every new key means new bytes. The key of a brick product covers its halo, for what is built
 * from the two together, but the product itself holds its own brick only.
 */
export function lastChange({edits, patches, changes}: EditedState, identity: ProductIdentity): number | null {
  if (identity.type === 'features') return null;
  const positions = identity.type === 'patch' ? patches.get(identityText(identity)) : changes.get(brickKey(identity.id));
  return positions?.findLast(position => position < edits.digs.length) ?? null;
}

/**
 * The revision that keys a product: the newest edit that changed something it reads, or null when
 * none did — an unedited product, which uses the planet key.
 */
export function productRevision(state: WorldState, identity: ProductIdentity): Revision | null {
  return state.products.get(identityText(identity))?.revision ?? null;
}

/** The part of a world's edits that a product reads, in application order. */
export function editsFor({edits, bricks, patches}: EditedState, identity: ProductIdentity): VolumeEdits {
  if (identity.type === 'features') return NO_EDITS;
  const positions = new Set<number>();
  const take = (digs: readonly number[] | undefined): void => {
    for (const position of digs ?? []) if (position < edits.digs.length) positions.add(position);
  };
  if (identity.type === 'patch') take(patches.get(identityText(identity)));
  else for (const brick of bricksReadByBrick(identity.id)) take(bricks.get(brickKey(brick))?.digs);

  const kept = [...positions].sort((a, b) => a - b);
  const digs = kept.map(position => edits.digs[position]!);
  // The openings of a patch show no fluid.
  if (identity.type === 'patch') return {digs, bodies: []};
  const newPosition = new Map(kept.map((position, at) => [position, at] as const));
  const bodies = edits.bodies.flatMap(body => {
    const own = body.digs.flatMap(position => newPosition.get(position) ?? []);
    return own.length > 0 || body.networks.length > 0 ? [{...body, digs: own}] : [];
  });
  return {digs, bodies};
}

/**
 * The edited-product index for an area, or for the whole world when no area is named.
 *
 * A brick product is listed when it reads anything inside the area, and a brick when it lies inside
 * and has been dug. Edited patches are listed whatever the area: there are few, since only an
 * opening in the ground makes one, and a coarse patch lies over places far from each other.
 */
export function indexFor(state: WorldState, area: BrickBox | null): EditedProductIndex {
  const products: EditedProduct[] = [];
  for (const [, product] of [...state.products].sort(([a], [b]) => byText(a, b))) {
    const {identity} = product;
    if (area !== null && identity.type === 'brick' && !insideArea(identity.id, area, HALO_BRICKS)) continue;
    products.push(product);
  }
  const bricks: EditedBrick[] = [];
  for (const [, {brick, revision}] of [...state.bricks].sort(([a], [b]) => byText(a, b))) {
    if (area === null || insideArea(brick, area)) bricks.push({brick, revision});
  }
  return {products, bricks};
}
