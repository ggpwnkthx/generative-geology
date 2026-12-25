// The edit schema versions: which ones this build accepts, and how the operation of each becomes the
// one operation the rest of the code knows.
//
// BUILD_PLAN.md, "Decisions": every edit carries a schemaVersion, the service validates it, and
// preserves it in the log, checkpoints and exports. A version it does not know is not applied, and is
// answered so that the client keeps the edit: see `unknownEditVersion` in edits.ts.
//
// **What is due when version 3 comes.** A browser may hold an edit for the whole retry window before
// it can send it, and sends it in the version it was stored in. So in the change that adds a version:
//
//   - add its reader to `EDIT_SCHEMAS` and move `EDIT_SCHEMA_VERSION` to it;
//   - keep the entry of version 2, with a reader that takes its old shape and returns today's
//     operation with the same effect, for at least the 30 days of the retry window after the last
//     page that writes version 2 is gone. Only then may the entry go;
//   - look at what holds an operation without going through a reader. The service's log has it as
//     converted, beside the version it was sent in, and world-file.ts reads it back as today's: saved
//     worlds need a conversion of their own. In the browser a stored edit, and the settlement that
//     reports it, have the operation in the shape of the edit's own version.
//
// `worldId`, `editId`, `protocolVersion` and `schemaVersion` keep their names, their place and their
// form in every version, of the protocol too. The service reads them before it knows the version.
import type {DigOperation} from '@planet/core';
import {parsed, refused, type ParseResult} from './version.ts';

/** Every operation an edit can carry, in today's form. */
export type EditOperation = DigOperation;

/** The versions that are accepted, each with what reads its operation into today's form. */
export type EditSchemas = ReadonlyMap<number, (operation: unknown) => ParseResult<EditOperation>>;

/** The version a client writes. */
export const EDIT_SCHEMA_VERSION = 2;

/**
 * The versions this build accepts.
 *
 * Version 1 was sprint 03's placeholder, a brick and a reach in bricks. Every world is disposable
 * until the first release, so it is gone rather than converted.
 */
export const EDIT_SCHEMAS: EditSchemas = new Map([[EDIT_SCHEMA_VERSION, parseOperation]]);

/** True when this build accepts the edit schema version. */
export function isSupportedEditSchemaVersion(value: unknown): value is number {
  return typeof value === 'number' && EDIT_SCHEMAS.has(value);
}

/** A number JSON can carry back unchanged: finite, and not -0, which would be printed as 0. */
function isPlainNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0);
}

/**
 * Parses an operation in today's form. It checks the shape; whether the dig is allowed is
 * `digBricks`'s to say.
 */
export function parseOperation(value: unknown): ParseResult<EditOperation> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refused('operation must be an object');
  const {kind, centre, radiusMeters} = value as Record<string, unknown>;
  if (kind !== 'dig') return refused(`unknown operation kind ${JSON.stringify(kind)}`);
  if (typeof centre !== 'object' || centre === null || Array.isArray(centre)) return refused('a dig needs a centre {x, y, z}');
  const {x, y, z} = centre as Record<string, unknown>;
  if (!isPlainNumber(x) || !isPlainNumber(y) || !isPlainNumber(z)) {
    return refused('the centre of a dig is x, y and z in metres, each finite and none of them -0');
  }
  if (!isPlainNumber(radiusMeters) || radiusMeters <= 0) return refused('a dig needs a radius in metres above 0');
  return parsed({kind, centre: {x, y, z}, radiusMeters});
}
