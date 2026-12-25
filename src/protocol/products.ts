// Product references and cache keys.
//
// BUILD_PLAN.md, "Cache keys": a product that no edit has touched is keyed by
// (planetId, type, ID, channels); a product an edit has touched is keyed by
// (worldId, type, ID, channels, product revision). The two key types carry distinct prefixes so
// they cannot be confused, and nothing outside the key may change a product's bytes.
//
// The text form is canonical: one key has exactly one spelling, so a key can be compared, logged
// and used as a map entry without a second normalization step. Ids therefore use plain decimal
// digits with no leading zeros, and channels appear in the encoding's own order.
import {
  CHANNELS,
  channelsOfType,
  isChannel,
  isProductType,
  type BrickId,
  type Channel,
  type PatchId,
  type Product,
  type ProductType,
} from '@planet/core';
import {isSigned32, isUnsigned32} from './numbers.ts';
import {formatRevision, parseRevision, type Revision} from './revision.ts';
import {isId} from './version.ts';

/** What names a product, independent of the planet or world it belongs to. */
export type ProductRef =
  | {readonly type: 'patch'; readonly id: PatchId; readonly channels: readonly Channel[]}
  | {readonly type: 'brick'; readonly id: BrickId; readonly channels: readonly Channel[]}
  | {readonly type: 'features'; readonly id: PatchId; readonly channels: readonly Channel[]};

/**
 * A product without its channels: what the edited-product index is keyed by.
 *
 * A product's revision does not depend on which channels a request asks for — the channels select
 * parts of one product, and every part reads the same edited state — so the index names products by
 * identity, and a client builds the key it needs from the identity, the revision and its own channel
 * list.
 */
export type ProductIdentity =
  | {readonly type: 'patch'; readonly id: PatchId}
  | {readonly type: 'brick'; readonly id: BrickId}
  | {readonly type: 'features'; readonly id: PatchId};

/** A type and an ID that belong together. The parsers and the products only ever pair them so. */
function identity(type: ProductType, id: PatchId | BrickId): ProductIdentity {
  return type === 'brick' ? {type, id: id as BrickId} : {type, id: id as PatchId};
}

function reference(type: ProductType, id: PatchId | BrickId, channels: readonly Channel[]): ProductRef {
  return type === 'brick' ? {type, id: id as BrickId, channels} : {type, id: id as PatchId, channels};
}

/** The identity of a reference. */
export function identityOf(ref: ProductRef): ProductIdentity {
  return identity(ref.type, ref.id);
}

/** The reference of an identity and a channel list, with the channels in canonical order. */
export function refOf({type, id}: ProductIdentity, channels: readonly Channel[]): ProductRef {
  const canonical = canonicalChannels(type, channels);
  if (canonical === null) {
    throw new Error(`channels ${channels.join('+')} are not a valid subset for a ${type}`);
  }
  return reference(type, id, canonical);
}

/** The text that names an identity: `<type>:<id>`. */
export function identityText({type, id}: ProductIdentity): string {
  return `${type}:${idText(type, id)}`;
}

/** Parses the text form of an identity, or null when it is not canonical. */
export function parseIdentityText(text: string): ProductIdentity | null {
  if (typeof text !== 'string') return null;
  const parts = text.split(':');
  if (parts.length !== 2) return null;
  const [type, id] = parts;
  if (type === undefined || id === undefined || !isProductType(type)) return null;
  const parsedId = parseId(type, id);
  if (parsedId === null) return null;
  return identity(type, parsedId);
}

/** True when two identities name the same product. */
export function sameIdentity(a: ProductIdentity, b: ProductIdentity): boolean {
  return identityText(a) === identityText(b);
}

/**
 * Parses an identity as JSON carries it.
 *
 * The wire form is the object — `{type, id}` — because that is what a message that also carries a
 * revision can be read as at a glance; the text form exists for map keys and logs.
 */
export function parseProductIdentity(value: unknown): ProductIdentity | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const type = record['type'];
  if (typeof type !== 'string' || !isProductType(type)) return null;
  const id = record['id'];
  if (typeof id !== 'object' || id === null || Array.isArray(id)) return null;
  const fields = id as Record<string, unknown>;
  if (type !== 'brick') {
    const {face, level, x, y} = fields;
    if (!isUnsigned32(face) || !isUnsigned32(level) || !isUnsigned32(x) || !isUnsigned32(y)) return null;
    return {type, id: {face, level, x, y}};
  }
  const {level, i, j, k} = fields;
  if (!isUnsigned32(level) || !isSigned32(i) || !isSigned32(j) || !isSigned32(k)) return null;
  return {type, id: {level, i, j, k}};
}

/**
 * The key of a product.
 *
 * `planet` keys are shared by every world on the planet; `world` keys name one world's edited
 * product at one revision, and two worlds can reach the same revision with different edits.
 */
export type ProductKey =
  | {readonly scope: 'planet'; readonly planetId: string; readonly ref: ProductRef}
  | {readonly scope: 'world'; readonly worldId: string; readonly ref: ProductRef; readonly revision: Revision};

const MAX_UNSIGNED = 4294967295;
const MIN_SIGNED = -2147483648;
const MAX_SIGNED = 2147483647;

/** An unsigned decimal with no sign and no leading zeros, in the encoding's 32-bit range. */
function parseUnsigned(text: string): number | null {
  if (!/^(0|[1-9][0-9]*)$/.test(text)) return null;
  const value = Number(text);
  return value <= MAX_UNSIGNED ? value : null;
}

/** A signed decimal with no leading zeros and no negative zero, in the encoding's 32-bit range. */
function parseSigned(text: string): number | null {
  if (!/^-?(0|[1-9][0-9]*)$/.test(text)) return null;
  // "-0" would print back as "0", so the text would not be canonical.
  if (text === '-0') return null;
  const value = Number(text);
  return value >= MIN_SIGNED && value <= MAX_SIGNED ? value : null;
}

/** The canonical order of a channel list, or null when it is empty, duplicated or foreign. */
function canonicalChannels(type: ProductType, channels: readonly Channel[]): Channel[] | null {
  const allowed = channelsOfType(type);
  if (channels.length === 0) return null;
  for (const channel of channels) {
    if (!isChannel(channel) || !allowed.includes(channel)) return null;
  }
  const canonical = CHANNELS.filter(channel => channels.includes(channel) && allowed.includes(channel));
  // A duplicate would collapse in the canonical list, and an unknown channel would be dropped.
  if (canonical.length !== channels.length) return null;
  return canonical;
}

function idText(type: ProductType, id: PatchId | BrickId): string {
  if (type !== 'brick') {
    const patch = id as PatchId;
    return `${patch.face}.${patch.level}.${patch.x}.${patch.y}`;
  }
  const brick = id as BrickId;
  return `${brick.level}.${brick.i}.${brick.j}.${brick.k}`;
}

function parseId(type: ProductType, text: string): PatchId | BrickId | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  if (type !== 'brick') {
    const face = parseUnsigned(parts[0]!);
    const level = parseUnsigned(parts[1]!);
    const x = parseUnsigned(parts[2]!);
    const y = parseUnsigned(parts[3]!);
    if (face === null || level === null || x === null || y === null) return null;
    return {face, level, x, y} satisfies PatchId;
  }
  const level = parseUnsigned(parts[0]!);
  const i = parseSigned(parts[1]!);
  const j = parseSigned(parts[2]!);
  const k = parseSigned(parts[3]!);
  if (level === null || i === null || j === null || k === null) return null;
  return {level, i, j, k} satisfies BrickId;
}

/** The reference of a product, with its channels in canonical order. */
export function productRef(product: Product): ProductRef {
  const channels = canonicalChannels(product.type, product.channels);
  if (channels === null) {
    throw new Error(`product ${product.type} has a channel list that is not a valid subset: ${product.channels.join('+')}`);
  }
  return reference(product.type, product.id, channels);
}

/** The text that names a reference: `<type>:<id>:<channels>`. */
export function refText(ref: ProductRef): string {
  const channels = canonicalChannels(ref.type, ref.channels);
  if (channels === null) {
    throw new Error(`reference ${ref.type} has a channel list that is not a valid subset: ${ref.channels.join('+')}`);
  }
  return `${ref.type}:${idText(ref.type, ref.id)}:${channels.join('+')}`;
}

/** Parses the text form of a reference, or null when it is not canonical. */
export function parseRefText(text: string): ProductRef | null {
  const parts = text.split(':');
  if (parts.length !== 3) return null;
  const [type, id, channels] = parts;
  if (type === undefined || id === undefined || channels === undefined) return null;
  if (!isProductType(type)) return null;
  const parsedId = parseId(type, id);
  if (parsedId === null) return null;
  const names = channels.split('+');
  if (names.some(name => !isChannel(name))) return null;
  const canonical = canonicalChannels(type, names as Channel[]);
  if (canonical === null || canonical.join('+') !== channels) return null;
  return reference(type, parsedId, canonical);
}

/** True when two references name the same product. */
export function sameRef(a: ProductRef, b: ProductRef): boolean {
  return refText(a) === refText(b);
}

/** The key of a product no edit has touched. */
export function planetKey(planetId: string, ref: ProductRef): ProductKey {
  if (!/^[0-9a-f]{64}$/.test(planetId)) throw new Error(`planetId must be 64 lowercase hexadecimal digits, got "${planetId}"`);
  return {scope: 'planet', planetId, ref};
}

/** The key of one world's edited product at one revision. */
export function worldKey(worldId: string, ref: ProductRef, revision: Revision): ProductKey {
  if (!isId(worldId)) throw new Error(`worldId must be an identifier the protocol accepts, got "${worldId}"`);
  return {scope: 'world', worldId, ref, revision};
}

/**
 * The canonical text of a key.
 *
 * A planet key reads `p:<planetId>:<type>:<id>:<channels>`; a world key reads
 * `w:<worldId>:<type>:<id>:<channels>:<epoch>.<sequence>`.
 */
export function formatProductKey(key: ProductKey): string {
  const ref = refText(key.ref);
  return key.scope === 'planet'
    ? `p:${key.planetId}:${ref}`
    : `w:${key.worldId}:${ref}:${formatRevision(key.revision)}`;
}

/** Parses a key, or null when the text is not a canonical key. */
export function parseProductKey(text: string): ProductKey | null {
  if (typeof text !== 'string') return null;
  // A reference is itself three colon-separated parts — type, id and channels — so a planet key
  // has five parts and a world key six.
  const parts = text.split(':');
  const scope = parts[0];
  const refPart = `${parts[2] ?? ''}:${parts[3] ?? ''}:${parts[4] ?? ''}`;
  if (scope === 'p') {
    if (parts.length !== 5) return null;
    const planetId = parts[1]!;
    if (!/^[0-9a-f]{64}$/.test(planetId)) return null;
    const ref = parseRefText(refPart);
    return ref === null ? null : {scope: 'planet', planetId, ref};
  }
  if (scope === 'w') {
    if (parts.length !== 6) return null;
    const worldId = parts[1]!;
    const revisionText = parts[5]!;
    if (!isId(worldId)) return null;
    const ref = parseRefText(refPart);
    const revision = parseRevision(revisionText);
    if (ref === null || revision === null) return null;
    return {scope: 'world', worldId, ref, revision};
  }
  return null;
}
