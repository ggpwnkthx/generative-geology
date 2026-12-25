// The packed forms of the identifiers that come from the snapshot and the drainage graph.
//
//   event       step:20 | ordinal:20                                    'e' + 10 digits
//   feature     event:40 | formationCell:64 | family:8 | index:16       'f' + 32 digits
//   domain      domainId:32                                             'd' + 8 digits
//   sub-basin   domainId:32 | subBasin:16                               's' + 12 digits
//   network     sub-basin:48 | event:40 | index:16                      'n' + 26 digits
//
// As for cells and bricks (partition/ids.ts), an ID packs into an unsigned BigInt, or into a kind
// letter and lowercase hexadecimal digits of fixed length. Fields run from the most significant
// bit down, and one ID has one encoding. All of them fit the 128 bits of a random key's owner.
import {DecodingError, EncodingError} from '../encoding/bytes.ts';
import type {PatchId} from '../encoding/products.ts';
import {packPatchId, unpackPatchId} from '../partition/ids.ts';
import type {EventId} from './format.ts';

/** (domainId, subBasin): sub-basins are numbered from 0 when their domain is refined. */
export type SubBasinId = {readonly domain: number; readonly subBasin: number};

/** A regional feature: it belongs to the cell where it formed, not to where it lies today. */
export type FeatureId = {
  readonly event: EventId;
  readonly formationCell: PatchId;
  readonly family: FeatureFamily;
  readonly index: number;
};

/** A cavity network. It stays inside one sub-basin. */
export type NetworkId = SubBasinId & {readonly event: EventId; readonly index: number};

/** In the order of their codes; a code is never reused. */
export const FEATURE_FAMILIES = ['vein', 'intrusion', 'halo'] as const;
export type FeatureFamily = (typeof FEATURE_FAMILIES)[number];

type Kind = 'e' | 'f' | 'd' | 's' | 'n';
const DIGITS: Readonly<Record<Kind, number>> = {e: 10, f: 32, d: 8, s: 12, n: 26};

/** Appends a field below the bits already there. */
function field(high: bigint, value: number, bits: bigint, what: string): bigint {
  if (!Number.isInteger(value) || value < 0 || BigInt(value) >= 1n << bits) {
    throw new EncodingError(`${what} must be an integer in [0, 2^${bits}), got ${value}`);
  }
  return (high << bits) | BigInt(value);
}

function low(packed: bigint, bits: bigint): number {
  return Number(packed & ((1n << bits) - 1n));
}

function toText(kind: Kind, packed: bigint): string {
  return kind + packed.toString(16).padStart(DIGITS[kind], '0');
}

function fromText(kind: Kind, text: string): bigint {
  const digits = text.slice(1);
  if (text[0] !== kind || digits.length !== DIGITS[kind] || !/^[0-9a-f]+$/.test(digits)) {
    throw new DecodingError(`expected "${kind}" and ${DIGITS[kind]} lowercase hexadecimal digits`);
  }
  return BigInt(`0x${digits}`);
}

export function packEventId(id: EventId): bigint {
  return field(field(0n, id.step, 20n, 'an event step'), id.ordinal, 20n, 'an event ordinal');
}

function unpackEventId(packed: bigint): EventId {
  return {step: Number(packed >> 20n), ordinal: low(packed, 20n)};
}

export function packFeatureId(id: FeatureId): bigint {
  const family = FEATURE_FAMILIES.indexOf(id.family);
  if (family < 0) throw new EncodingError(`unknown feature family "${String(id.family)}"`);
  const place = (packEventId(id.event) << 64n) | packPatchId(id.formationCell);
  return field(field(place, family, 8n, 'a feature family'), id.index, 16n, 'a feature index');
}

export function packDomainId(domain: number): bigint {
  if (domain === 0) throw new EncodingError('domain 0 is no domain');
  return field(0n, domain, 32n, 'a domain ID');
}

export function packSubBasinId(id: SubBasinId): bigint {
  return field(packDomainId(id.domain), id.subBasin, 16n, 'a sub-basin number');
}

export function packNetworkId(id: NetworkId): bigint {
  return field((packSubBasinId(id) << 40n) | packEventId(id.event), id.index, 16n, 'a network index');
}

export function eventIdToString(id: EventId): string {
  return toText('e', packEventId(id));
}

export function eventIdFromString(text: string): EventId {
  return unpackEventId(fromText('e', text));
}

export function featureIdToString(id: FeatureId): string {
  return toText('f', packFeatureId(id));
}

/** @throws {DecodingError} for any text `featureIdToString` cannot return. */
export function featureIdFromString(text: string): FeatureId {
  const packed = fromText('f', text);
  const family = FEATURE_FAMILIES[low(packed >> 16n, 8n)];
  if (family === undefined) throw new DecodingError('no such feature family');
  return {
    event: unpackEventId(packed >> 88n),
    formationCell: unpackPatchId((packed >> 24n) & ((1n << 64n) - 1n)),
    family,
    index: low(packed, 16n),
  };
}

export function domainIdToString(domain: number): string {
  return toText('d', packDomainId(domain));
}

/** @throws {DecodingError} for any text `domainIdToString` cannot return. */
export function domainIdFromString(text: string): number {
  const domain = Number(fromText('d', text));
  if (domain === 0) throw new DecodingError('domain 0 is no domain');
  return domain;
}

export function subBasinIdToString(id: SubBasinId): string {
  return toText('s', packSubBasinId(id));
}

function unpackSubBasinId(packed: bigint): SubBasinId {
  const domain = Number(packed >> 16n);
  if (domain === 0) throw new DecodingError('domain 0 is no domain');
  return {domain, subBasin: low(packed, 16n)};
}

/** @throws {DecodingError} for any text `subBasinIdToString` cannot return. */
export function subBasinIdFromString(text: string): SubBasinId {
  return unpackSubBasinId(fromText('s', text));
}

export function networkIdToString(id: NetworkId): string {
  return toText('n', packNetworkId(id));
}

/** @throws {DecodingError} for any text `networkIdToString` cannot return. */
export function networkIdFromString(text: string): NetworkId {
  const packed = fromText('n', text);
  return {
    ...unpackSubBasinId(packed >> 56n),
    event: unpackEventId((packed >> 16n) & ((1n << 40n) - 1n)),
    index: low(packed, 16n),
  };
}
