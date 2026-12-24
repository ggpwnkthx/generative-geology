// Edits: what a client sends, what the service answers, and how both are parsed.
//
// BUILD_PLAN.md, "Service protocol": an edit is posted as {worldId, editId, predecessor,
// operation} and carries a schemaVersion the service validates and preserves. The service looks
// up (worldId, editId) before it checks the predecessor, so a retry returns the recorded outcome
// instead of applying the edit twice, and an edit whose predecessor has not arrived gets a
// retryable answer that is not recorded as an outcome.
//
// The operations here are the placeholder ones of sprint 03 — a dig that changes bricks and a
// fluid level — because the real edit operations belong to the geology of sprints 17 to 20. What
// is final is the envelope: the request and response shapes, the predecessor algebra and the
// index changes.
import type {BrickId} from '@planet/core';
import {decodeBase64} from './base64.ts';
import {isSigned32, isUnsigned32} from './numbers.ts';
import {parseProductIdentity, parseProductKey, type ProductIdentity} from './products.ts';
import {isRevision, type Revision} from './revision.ts';
import {
  isId,
  isSupportedEditSchemaVersion,
  parsed,
  PROTOCOL_VERSION,
  refused,
  type ParseResult,
} from './version.ts';

/** A dig: the placeholder operation that changes bricks. */
export type DigOperation = {
  readonly kind: 'dig';
  /** The brick the dig is centred on. */
  readonly brick: BrickId;
  /** How many bricks the operation reaches from its centre, along each axis. */
  readonly reach: number;
};

/**
 * A change to the resting level of a fluid body.
 *
 * The body lists its bricks: BUILD_PLAN.md has a fluid body list its cavity networks and dug
 * bricks, and until the geology that derives them exists the edit names them. A later edit naming
 * the same body replaces the list, which is how a body is extended or how several become one.
 */
export type FluidLevelOperation = {
  readonly kind: 'fluid.level';
  /** The fluid body, named by the id the edit that created it gave it. */
  readonly body: string;
  /** The new level in metres. */
  readonly level: number;
  /** The bricks the body covers. */
  readonly bricks: readonly BrickId[];
};

/** How many bricks one fluid body may cover in this sprint's placeholder model. */
export const MAX_FLUID_BODY_BRICKS = 256;

export type EditOperation = DigOperation | FluidLevelOperation;

/**
 * What the client believes the world's latest edit is.
 *
 * The first edit of a chain names the world revision it started from; every later edit names the
 * edit before it. A client that changes an edit's predecessor after a lost connection keeps the
 * same edit id.
 */
export type EditPredecessor =
  | {readonly kind: 'revision'; readonly revision: Revision}
  | {readonly kind: 'edit'; readonly editId: string};

export type EditRequest = {
  readonly protocolVersion: string;
  readonly worldId: string;
  readonly editId: string;
  readonly predecessor: EditPredecessor;
  readonly schemaVersion: number;
  readonly operation: EditOperation;
};

/**
 * What the service decided.
 *
 * `applied` and `rejected` are recorded against (worldId, editId) and returned again to a retry.
 * `retry` is not recorded: nothing was decided, and the client may send the same edit again.
 */
export type EditOutcome =
  | {readonly status: 'applied'; readonly revision: Revision}
  | {readonly status: 'rejected'; readonly reason: string}
  | {readonly status: 'retry'; readonly reason: string};

/** A change to the edited-product index: a product with a new revision, or a newly edited brick. */
export type IndexChange =
  | {readonly kind: 'product'; readonly identity: ProductIdentity; readonly revision: Revision}
  | {readonly kind: 'brick'; readonly brick: BrickId; readonly revision: Revision};

/** A product the service rebuilt and returned with the edit, so the client need not ask again. */
export type RebuiltProduct = {
  /** The world-scoped key of the rebuilt product. */
  readonly key: string;
  /** SHA-256 of the canonical bytes. */
  readonly contentHash: string;
  /** The canonical bytes, base64. */
  readonly bytes: string;
};

export type EditResponse = {
  readonly protocolVersion: string;
  readonly worldId: string;
  readonly editId: string;
  readonly schemaVersion: number;
  readonly outcome: EditOutcome;
  /** The world revision after this request, whether or not it applied the edit. */
  readonly worldRevision: Revision;
  readonly indexChanges: readonly IndexChange[];
  readonly rebuiltProducts: readonly RebuiltProduct[];
};

/** A brick id as JSON carries it, in the encoding's field ranges. */
export function parseBrickId(value: unknown): BrickId | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const {level, i, j, k} = value as Record<string, unknown>;
  if (!isUnsigned32(level) || !isSigned32(i) || !isSigned32(j) || !isSigned32(k)) return null;
  return {level, i, j, k};
}

function parseOperation(value: unknown): ParseResult<EditOperation> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('operation must be an object');
  const operation = value as Record<string, unknown>;
  if (operation['kind'] === 'dig') {
    const brick = parseBrickId(operation['brick']);
    if (brick === null) return refused('a dig needs a brick with integer level, i, j and k');
    if (!isUnsigned32(operation['reach'])) return refused('a dig needs a reach that is a non-negative integer');
    return parsed({kind: 'dig', brick, reach: operation['reach']});
  }
  if (operation['kind'] === 'fluid.level') {
    if (!isId(operation['body'])) return refused('a fluid level needs a fluid body id');
    const level = operation['level'];
    if (typeof level !== 'number' || !Number.isFinite(level)) return refused('a fluid level must be a finite number');
    if (Object.is(level, -0)) return refused('a fluid level may not be negative zero');
    const listed = operation['bricks'];
    if (!Array.isArray(listed) || listed.length === 0) return refused('a fluid body must cover at least one brick');
    if (listed.length > MAX_FLUID_BODY_BRICKS) {
      return refused(`a fluid body may cover at most ${MAX_FLUID_BODY_BRICKS} bricks`);
    }
    const bricks: BrickId[] = [];
    const seen = new Set<string>();
    for (const entry of listed) {
      const brick = parseBrickId(entry);
      if (brick === null) return refused('a fluid body lists bricks with integer level, i, j and k');
      const key = `${brick.level}.${brick.i}.${brick.j}.${brick.k}`;
      if (seen.has(key)) return refused('a fluid body may not list the same brick twice');
      seen.add(key);
      bricks.push(brick);
    }
    return parsed({kind: 'fluid.level', body: operation['body'], level, bricks});
  }
  return refused(`unknown operation kind ${JSON.stringify(operation['kind'])}`);
}

function parsePredecessor(value: unknown): ParseResult<EditPredecessor> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return refused('predecessor must be an object');
  }
  const predecessor = value as Record<string, unknown>;
  if (predecessor['kind'] === 'revision') {
    if (!isRevision(predecessor['revision'])) return refused('a revision predecessor needs {epoch, sequence}');
    return parsed({kind: 'revision', revision: predecessor['revision']});
  }
  if (predecessor['kind'] === 'edit') {
    if (!isId(predecessor['editId'])) return refused('an edit predecessor needs an edit id');
    return parsed({kind: 'edit', editId: predecessor['editId']});
  }
  return refused(`unknown predecessor kind ${JSON.stringify(predecessor['kind'])}`);
}

/** Parses an edit as the service receives it. */
export function parseEditRequest(body: unknown): ParseResult<EditRequest> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refused('an edit must be a JSON object');
  }
  const request = body as Record<string, unknown>;
  if (request['protocolVersion'] !== PROTOCOL_VERSION) {
    return refused(
      `unsupported protocol version ${JSON.stringify(request['protocolVersion'])}; this service speaks ${PROTOCOL_VERSION}`,
    );
  }
  if (!isId(request['worldId'])) return refused('worldId must be an identifier');
  if (!isId(request['editId'])) return refused('editId must be an identifier');
  if (!isSupportedEditSchemaVersion(request['schemaVersion'])) {
    return refused(`unsupported edit schema version ${JSON.stringify(request['schemaVersion'])}`);
  }
  const predecessor = parsePredecessor(request['predecessor']);
  if (!predecessor.ok) return predecessor;
  const operation = parseOperation(request['operation']);
  if (!operation.ok) return operation;
  return parsed({
    protocolVersion: PROTOCOL_VERSION,
    worldId: request['worldId'],
    editId: request['editId'],
    predecessor: predecessor.value,
    schemaVersion: request['schemaVersion'],
    operation: operation.value,
  });
}

function parseOutcome(value: unknown): ParseResult<EditOutcome> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('outcome must be an object');
  const outcome = value as Record<string, unknown>;
  if (outcome['status'] === 'applied') {
    if (!isRevision(outcome['revision'])) return refused('an applied outcome needs a revision');
    return parsed({status: 'applied', revision: outcome['revision']});
  }
  if (outcome['status'] === 'rejected' || outcome['status'] === 'retry') {
    if (typeof outcome['reason'] !== 'string') return refused(`a ${outcome['status']} outcome needs a reason`);
    return parsed({status: outcome['status'], reason: outcome['reason']});
  }
  return refused(`unknown outcome status ${JSON.stringify(outcome['status'])}`);
}

/** Parses one change to the edited-product index, as a client receives it. */
export function parseIndexChange(value: unknown): ParseResult<IndexChange> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('an index change must be an object');
  const change = value as Record<string, unknown>;
  if (change['kind'] === 'product') {
    const identity = parseProductIdentity(change['identity']);
    if (identity === null || !isRevision(change['revision'])) {
      return refused('a product index change needs a product identity and a revision');
    }
    return parsed({kind: 'product', identity, revision: change['revision']});
  }
  if (change['kind'] === 'brick') {
    const brick = parseBrickId(change['brick']);
    if (brick === null || !isRevision(change['revision'])) {
      return refused('a brick index change needs a brick and a revision');
    }
    return parsed({kind: 'brick', brick, revision: change['revision']});
  }
  return refused(`unknown index change kind ${JSON.stringify(change['kind'])}`);
}

function parseRebuiltProduct(value: unknown): ParseResult<RebuiltProduct> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('a rebuilt product must be an object');
  const product = value as Record<string, unknown>;
  const keyText = product['key'];
  if (typeof keyText !== 'string') return refused('a rebuilt product needs a world-scoped key');
  const key = parseProductKey(keyText);
  if (key === null || key.scope !== 'world') return refused('a rebuilt product needs a world-scoped key');
  const hash = product['contentHash'];
  if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
    return refused('a rebuilt product needs a content hash of 64 lowercase hexadecimal digits');
  }
  const bytes = product['bytes'];
  if (typeof bytes !== 'string' || decodeBase64(bytes) === null) {
    return refused('a rebuilt product needs canonical base64 bytes');
  }
  return parsed({key: keyText, contentHash: hash, bytes});
}

/** Parses an edit response as the client receives it. */
export function parseEditResponse(body: unknown): ParseResult<EditResponse> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refused('an edit response must be a JSON object');
  }
  const response = body as Record<string, unknown>;
  if (response['protocolVersion'] !== PROTOCOL_VERSION) {
    return refused(
      `unsupported protocol version ${JSON.stringify(response['protocolVersion'])}; this client speaks ${PROTOCOL_VERSION}`,
    );
  }
  if (!isId(response['worldId'])) return refused('worldId must be an identifier');
  if (!isId(response['editId'])) return refused('editId must be an identifier');
  if (!isSupportedEditSchemaVersion(response['schemaVersion'])) return refused('unsupported edit schema version');
  const outcome = parseOutcome(response['outcome']);
  if (!outcome.ok) return outcome;
  if (!isRevision(response['worldRevision'])) return refused('worldRevision must be {epoch, sequence}');
  if (!Array.isArray(response['indexChanges'])) return refused('indexChanges must be an array');
  const indexChanges: IndexChange[] = [];
  for (const change of response['indexChanges']) {
    const parsedChange = parseIndexChange(change);
    if (!parsedChange.ok) return parsedChange;
    indexChanges.push(parsedChange.value);
  }
  if (!Array.isArray(response['rebuiltProducts'])) return refused('rebuiltProducts must be an array');
  const rebuiltProducts: RebuiltProduct[] = [];
  for (const product of response['rebuiltProducts']) {
    const parsedProduct = parseRebuiltProduct(product);
    if (!parsedProduct.ok) return parsedProduct;
    rebuiltProducts.push(parsedProduct.value);
  }
  return parsed({
    protocolVersion: PROTOCOL_VERSION,
    worldId: response['worldId'],
    editId: response['editId'],
    schemaVersion: response['schemaVersion'],
    outcome: outcome.value,
    worldRevision: response['worldRevision'],
    indexChanges,
    rebuiltProducts,
  });
}
