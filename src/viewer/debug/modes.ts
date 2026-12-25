// The debug modes, and the rule that says who may use them.
//
// Toggles for faces, IDs, neighbors, face diagonals, tiers, bounds, cache state and the brick
// lattice (BUILD_PLAN.md and the deliverables of sprints 03 and 04), available only on loopback or to a signed-in developer. Sign-in
// arrives in sprint 08; until then a page served from a loopback origin that the service also
// recognises as loopback may use them, and nothing else may.

/** Every debug mode, in the order they are listed. A mode's place is its number key, so new ones go last. */
export const DEBUG_MODES = ['faces', 'ids', 'neighbors', 'face-diagonals', 'tiers', 'bounds', 'cache', 'bricks'] as const;

export type DebugMode = (typeof DEBUG_MODES)[number];

/** The host names that count as this machine. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost', '[::1]']);

/** True when a host name is this machine. */
export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * Whether the debug modes may be used.
 *
 * Both halves must agree: the page must come from this machine, and the service must have seen the
 * request come from this machine. A page on a public origin gets nothing even if the service is
 * behind a proxy that happens to see a loopback address.
 */
export function debugAllowed(options: {readonly hostname: string; readonly serviceAllows: boolean}): boolean {
  return options.serviceAllows && isLoopbackHost(options.hostname);
}

/**
 * The modes a `?debug=` value names, in canonical order and without repeats.
 *
 * An unknown name is ignored rather than refused: a stale link must not break the page, and a mode
 * that does not exist simply does not appear.
 */
export function parseDebugModes(text: string | null | undefined): DebugMode[] {
  if (text === null || text === undefined || text === '') return [];
  const wanted = new Set(
    text
      .split(',')
      .map(part => part.trim().toLowerCase())
      .filter(part => part !== ''),
  );
  return DEBUG_MODES.filter(mode => wanted.has(mode));
}

/** The `?debug=` value that names a set of modes. */
export function formatDebugModes(modes: readonly DebugMode[]): string {
  return DEBUG_MODES.filter(mode => modes.includes(mode)).join(',');
}

/** The modes with one toggled: on when it was off, off when it was on. */
export function toggleDebugMode(modes: readonly DebugMode[], mode: DebugMode): DebugMode[] {
  const next = modes.includes(mode) ? modes.filter(current => current !== mode) : [...modes, mode];
  return DEBUG_MODES.filter(candidate => next.includes(candidate));
}
