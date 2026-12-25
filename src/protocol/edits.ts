// Edits: what a client sends, what the service answers, and how both are parsed.
//
// BUILD_PLAN.md, "Service protocol": an edit is posted as {worldId, editId, predecessor,
// operation} and carries a schemaVersion the service validates and preserves. The service looks
// up (worldId, editId) before it checks anything else about the edit, so a retry returns the recorded
// outcome instead of applying the edit twice, whatever version it is written in, and an edit whose
// predecessor has not arrived gets a retryable answer that is not recorded as an outcome.
//
// The one operation is the core's own: a dig, as a sphere in planet-fixed metres. Fluid levels are
// not something a client sends; the service works them out from the digs.
import type {BrickId} from '@planet/core';
import {decodeBase64} from './base64.ts';
import {EDIT_SCHEMAS, type EditOperation, type EditSchemas} from './edit-schemas.ts';
import {isSigned32, isUnsigned32} from './numbers.ts';
import {parseProductIdentity, parseProductKey, type ProductIdentity} from './products.ts';
import {isRevision, type Revision} from './revision.ts';
import {isId, parsed, PROTOCOL_VERSION, refused, type ParseResult} from './version.ts';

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

/** What names an edit, and is all that is needed to find what became of it. */
export type EditIdentity = {readonly worldId: string; readonly editId: string};

export type EditRequest = {
  readonly protocolVersion: string;
  readonly worldId: string;
  readonly editId: string;
  readonly predecessor: EditPredecessor;
  /** The version the edit was sent in. The operation is in today's form whichever that was. */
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
  /**
   * The canonical bytes, compressed with gzip, in base64. A dug brick is 320 kB and compresses to a
   * few kB, and one dig returns dozens of them.
   */
  readonly bytes: string;
};

export type EditResponse = {
  readonly protocolVersion: string;
  readonly worldId: string;
  readonly editId: string;
  /**
   * The version the edit was sent in, when it was decided.
   *
   * It need not be one the client accepts: the page that sent the edit may have been a newer one.
   * Nothing else in the answer depends on it.
   */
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

/** An unknown version is still a version: a whole number from 1 on. */
function isSchemaVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/**
 * Reads which edit a request is about and nothing else, so that it works for every version: the two
 * ids have the same place and form in all of them.
 */
export function parseEditIdentity(body: unknown): ParseResult<EditIdentity> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refused('an edit must be a JSON object');
  }
  const {worldId, editId} = body as Record<string, unknown>;
  if (!isId(worldId)) return refused('worldId must be an identifier');
  if (!isId(editId)) return refused('editId must be an identifier');
  return parsed({worldId, editId});
}

/**
 * Why this build cannot read an edit that another build may well read, or null when that is not so.
 *
 * Such an edit is not refused for good, as a malformed one is: nothing is known to be wrong with it.
 * One without a version, or with something that is no version at all, is malformed.
 */
export function unknownEditVersion(body: unknown, schemas: EditSchemas = EDIT_SCHEMAS): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const {protocolVersion, schemaVersion} = body as Record<string, unknown>;
  if (typeof protocolVersion !== 'string') return null;
  // What the rest of a message in another protocol means is not for this build to say.
  if (protocolVersion !== PROTOCOL_VERSION) return unsupportedProtocol(protocolVersion, 'service');
  return isSchemaVersion(schemaVersion) && !schemas.has(schemaVersion) ? unsupportedSchema(schemaVersion) : null;
}

function unsupportedProtocol(version: unknown, receiver: 'service' | 'client'): string {
  return `unsupported protocol version ${JSON.stringify(version)}; this ${receiver} speaks ${PROTOCOL_VERSION}`;
}

function unsupportedSchema(version: unknown): string {
  return `unsupported edit schema version ${JSON.stringify(version)}`;
}

/** Parses an edit as the service receives it. The operation comes out in today's form. */
export function parseEditRequest(body: unknown, schemas: EditSchemas = EDIT_SCHEMAS): ParseResult<EditRequest> {
  const identity = parseEditIdentity(body);
  if (!identity.ok) return identity;
  const request = body as Record<string, unknown>;
  if (request['protocolVersion'] !== PROTOCOL_VERSION) {
    return refused(unsupportedProtocol(request['protocolVersion'], 'service'));
  }
  const schemaVersion = request['schemaVersion'];
  const readOperation = isSchemaVersion(schemaVersion) ? schemas.get(schemaVersion) : undefined;
  if (!isSchemaVersion(schemaVersion) || readOperation === undefined) return refused(unsupportedSchema(schemaVersion));
  const predecessor = parsePredecessor(request['predecessor']);
  if (!predecessor.ok) return predecessor;
  const operation = readOperation(request['operation']);
  if (!operation.ok) return operation;
  return parsed({
    protocolVersion: PROTOCOL_VERSION,
    ...identity.value,
    predecessor: predecessor.value,
    schemaVersion,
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
    return refused('a rebuilt product needs its bytes in canonical base64');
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
    return refused(unsupportedProtocol(response['protocolVersion'], 'client'));
  }
  if (!isId(response['worldId'])) return refused('worldId must be an identifier');
  if (!isId(response['editId'])) return refused('editId must be an identifier');
  if (!isSchemaVersion(response['schemaVersion'])) return refused('schemaVersion must be a whole number from 1 on');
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
