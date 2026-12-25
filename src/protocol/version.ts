// What every message on the wire agrees on: the protocol version, the edit schema versions this
// build understands, and the header names.
//
// Header names are lowercase because HTTP header names are case-insensitive and `fetch` lowercases
// what it sends; naming them once here keeps the service and the client from drifting apart.

/**
 * The version of the wire protocol.
 *
 * Every request and response carries it. A shape that changes incompatibly bumps it, and a
 * receiver that does not know the version refuses the message rather than guessing.
 */
export const PROTOCOL_VERSION = '1';

/**
 * The edit schema versions this build accepts.
 *
 * BUILD_PLAN.md, "Decisions": every edit carries a schemaVersion, the service validates it,
 * rejects unknown versions, and preserves it in the log, checkpoints and exports.
 *
 * Version 1 was sprint 03's placeholder, a brick and a reach in bricks. Every world is disposable
 * until the first release, so it is gone rather than converted.
 */
export const EDIT_SCHEMA_VERSIONS: readonly number[] = [2];

/** The version a client writes. */
export const EDIT_SCHEMA_VERSION = 2;

/** True when this build understands the edit schema version. */
export function isSupportedEditSchemaVersion(value: unknown): value is number {
  return typeof value === 'number' && EDIT_SCHEMA_VERSIONS.includes(value);
}

/** The header names the protocol uses. */
export const HEADERS = {
  /** Names the world a request is about. Not part of a product key. */
  worldId: 'x-world-id',
  /** The minimum world revision the service must have before it answers. Not part of the key. */
  minWorldRevision: 'x-min-world-revision',
  /** The world revision the service answered with. */
  worldRevision: 'x-world-revision',
  /** The content hash of the product bytes in the body. */
  productHash: 'x-product-hash',
  /** The key the service answered for, echoed so a client can check it asked for this. */
  productKey: 'x-product-key',
  /** The planet the product belongs to. */
  planetId: 'x-planet-id',
  /** `release` or `dev`: the label that keeps a dev world from being read as a release world. */
  profile: 'x-planet-profile',
  /** The protocol version of the message. */
  protocolVersion: 'x-protocol-version',
  /**
   * Sent as `1` with every request that changes something. A page on another site cannot add it
   * without the service's permission, which it never gives.
   */
  request: 'x-planet-request',
  /** How the service spent the request: queue, generation, transfer. */
  serverTiming: 'server-timing',
  /** `generated` or `service-cache`: which is what makes a fetch cold or warm. */
  productSource: 'x-product-source',
} as const;

/**
 * The shape of an identifier the protocol carries: a world id or an edit id.
 *
 * The alphabet is deliberately narrow — no dots, colons or plus signs — because those separate the
 * parts of a product key, and an id that could contain one would make two keys ambiguous.
 */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** True when the text is an identifier the protocol accepts. */
export function isId(text: unknown): text is string {
  return typeof text === 'string' && ID_PATTERN.test(text);
}

/** The result of parsing a message: the value, or the reason it was refused. */
export type ParseResult<T> = {readonly ok: true; readonly value: T} | {readonly ok: false; readonly error: string};

/** A parser that succeeded. */
export function parsed<T>(value: T): ParseResult<T> {
  return {ok: true, value};
}

/** A parser that refused the message. */
export function refused<T>(error: string): ParseResult<T> {
  return {ok: false, error};
}
