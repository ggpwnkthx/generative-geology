// The wire protocol shared by the service and the client.
//
// Everything here is pure: shapes, canonical text forms and parsers. No platform API appears in
// this package, so the same code validates a request in the service and a response in a browser,
// and the protocol cannot come to depend on which HTTP version carries it.
export {decodeBase64, encodeBase64} from './base64.ts';
export {parseCavitiesResponse, type CavitiesResponse} from './cavities.ts';
export {
  EDIT_SCHEMA_VERSION,
  EDIT_SCHEMAS,
  isSupportedEditSchemaVersion,
  parseOperation,
  type EditOperation,
  type EditSchemas,
} from './edit-schemas.ts';
export {
  parseBrickId,
  parseEditIdentity,
  parseEditRequest,
  parseEditResponse,
  unknownEditVersion,
  type EditIdentity,
  type EditOutcome,
  type EditPredecessor,
  type EditRequest,
  type EditResponse,
  type IndexChange,
  type RebuiltProduct,
} from './edits.ts';
export {
  formatBrickBox,
  formatEventMessage,
  parseBrickBox,
  parseEventMessage,
  type BrickBox,
  type EditedBrick,
  type EditedProduct,
  type EditedProductIndex,
  type EventMessage,
  type JobState,
  type JobStateName,
} from './events.ts';
export {
  formatProductKey,
  identityOf,
  identityText,
  parseIdentityText,
  parseProductIdentity,
  parseProductKey,
  parseRefText,
  planetKey,
  productRef,
  refOf,
  refText,
  sameIdentity,
  sameRef,
  worldKey,
  type ProductIdentity,
  type ProductKey,
  type ProductRef,
} from './products.ts';
export {
  formatServerTiming,
  parseServerTiming,
  type ServerTiming,
} from './timing.ts';
export {
  compareRevisions,
  formatRevision,
  INITIAL_REVISION,
  isRevision,
  newerRevision,
  parseRevision,
  revisionEquals,
  type Revision,
} from './revision.ts';
export {
  HEADERS,
  ID_PATTERN,
  isId,
  parsed,
  PROTOCOL_VERSION,
  refused,
  type ParseResult,
} from './version.ts';
export {
  MAX_SEED_LENGTH,
  parseCreateWorldRequest,
  parseWorldResponse,
  type CreateWorldRequest,
  type WorldResponse,
} from './worlds.ts';
