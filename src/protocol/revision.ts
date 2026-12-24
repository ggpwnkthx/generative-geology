// The edit revision: (epoch, sequence), compared by epoch first.
//
// BUILD_PLAN.md, "Stable identifiers": the epoch rises whenever a world's home region changes,
// including after a disaster, and the world revision is that of its latest edit. The key algebra
// is final now — sprints 20 and 21 replace the store, not the semantics — so the comparison lives
// here, in the protocol, where both the service and the client can reach it.

/** A revision. Both fields are non-negative integers; the epoch is 0 until a home region moves. */
export type Revision = {
  readonly epoch: number;
  readonly sequence: number;
};

/** The revision of a world that has never been edited. */
export const INITIAL_REVISION: Revision = {epoch: 0, sequence: 0};

/** The largest value either field may take: the same 32-bit range the encoding uses. */
const MAX_FIELD = 4294967295;

/** True when the value is a well-formed revision. */
export function isRevision(value: unknown): value is Revision {
  if (typeof value !== 'object' || value === null) return false;
  const {epoch, sequence} = value as Record<string, unknown>;
  return (
    typeof epoch === 'number' &&
    typeof sequence === 'number' &&
    Number.isInteger(epoch) &&
    Number.isInteger(sequence) &&
    epoch >= 0 &&
    sequence >= 0 &&
    epoch <= MAX_FIELD &&
    sequence <= MAX_FIELD
  );
}

/** Negative when a is older than b, positive when it is newer, zero when they are the same. */
export function compareRevisions(a: Revision, b: Revision): number {
  if (a.epoch !== b.epoch) return a.epoch < b.epoch ? -1 : 1;
  if (a.sequence !== b.sequence) return a.sequence < b.sequence ? -1 : 1;
  return 0;
}

/** True when the two revisions are the same point in a world's history. */
export function revisionEquals(a: Revision, b: Revision): boolean {
  return a.epoch === b.epoch && a.sequence === b.sequence;
}

/** The newer of two revisions. */
export function newerRevision(a: Revision, b: Revision): Revision {
  return compareRevisions(a, b) >= 0 ? a : b;
}

/** The text form used in headers and keys: `<epoch>.<sequence>`. */
export function formatRevision(revision: Revision): string {
  return `${revision.epoch}.${revision.sequence}`;
}

/**
 * Parses `<epoch>.<sequence>`.
 *
 * The form is canonical: no leading zeros and no signs, so one revision has exactly one text and a
 * key can be compared as text.
 */
export function parseRevision(text: string): Revision | null {
  const match = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(text);
  if (match === null) return null;
  const epoch = Number(match[1]);
  const sequence = Number(match[2]);
  if (epoch > MAX_FIELD || sequence > MAX_FIELD) return null;
  return {epoch, sequence};
}
