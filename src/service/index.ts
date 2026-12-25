// What the service exposes to tests and tools. `main.ts` is the executable entry point.
export {
  assertListenAddress,
  assertLoopback,
  DEFAULT_HOST,
  DEFAULT_MAX_QUEUE,
  DEFAULT_PORT,
  isLoopback,
  limitVariable,
  loadConfig,
  type ServiceConfig,
  type SignInConfig,
} from './config.ts';
export {createAuthorize, type Authorize, type User} from './auth/authorize.ts';
export {deleteWorld, worldTotal} from './auth/delete.ts';
export type {InvitationStore, NewInvitation} from './auth/invitations.ts';
export {inviteCommand, requestInvitation} from './auth/operator.ts';
export type {Session, SessionStore} from './auth/sessions.ts';
export {DEVELOPMENT_CALLER, type Caller, type SignIn, type SignInOptions} from './auth/sign-in.ts';
export {clientAddress} from './http/guards.ts';
export {MemoryTombstoneStore, type Tombstone, type TombstoneStore} from './persistence/tombstones.ts';
export {startService, type Service, type ServiceOptions} from './http/server.ts';
export {TokenBucket, type Clock} from './limits/bucket.ts';
export {DEFAULT_LIMITS, resolveLimits, type Limits} from './limits/config.ts';
export {addressGroup, LoginLimits, MAX_ADDRESSES} from './limits/addresses.ts';
export {editRefusal, editWork} from './limits/edits.ts';
export {LimitError} from './limits/error.ts';
export {JobSlots} from './limits/jobs.ts';
export {BRICK_RECORD_BYTES, StoredBytes} from './limits/storage.ts';
export {UserLimits, type OpenUse} from './limits/users.ts';
export {parseJobRequest} from './http/jobs.ts';
export {runJob} from './workers/handlers.ts';
export {CancelledError, QueueFullError, WorkerPool} from './workers/pool.ts';
export {
  brickKey,
  bricksChangedByDig,
  bricksPerPatchEdge,
  bricksReadBy,
  bricksReadByBrick,
  bricksReadByPatch,
  HALO_BRICKS,
  identitiesReading,
  identityPosition,
  isServable,
  maxPatchCoordinate,
  parseBrickKey,
  PATCH_BRICK_DEPTH,
  patchesReading,
  PLACEHOLDER_BRICK_EDGE,
  PLACEHOLDER_FACE,
  PLACEHOLDER_MAX_LEVEL,
  unservableReason,
} from './edits/dependencies.ts';
export {
  editsFor,
  identitiesReadingBricks,
  indexChangesFor,
  indexFor,
  insideArea,
  productRevision,
} from './edits/index.ts';
export type {
  AppliedEdit,
  BrickEdits,
  DigRecord,
  EditedState,
  FluidBody,
  ProductEdits,
  RecordedOutcome,
  SubmitResult,
  World,
  WorldState,
} from './edits/state.ts';
export {DEFAULT_HOLD_MS, DevWorldError, UnknownWorldError, WorldStore} from './edits/world.ts';
export {EventHub} from './events/hub.ts';
export {DEFAULT_MAX_BYTES, DEFAULT_MAX_ENTRIES, ProductCache} from './products/cache.ts';
export {generatePlaceholderProduct, placeholderProductBytes} from './products/placeholder.ts';
export type {PlaceholderRequest} from './products/placeholder.ts';
export {ProductService} from './products/service.ts';
export type {ProductFetch, ProductSource} from './products/service.ts';
export type {
  JobFailure,
  JobOutcome,
  JobRequest,
  JobSuccess,
  PlaceholderChecksumJob,
  PlaceholderChecksumValue,
  ProductJob,
  ProductJobValue,
} from './workers/protocol.ts';
