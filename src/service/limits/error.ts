/**
 * Thrown when a request goes over a limit that time will lift. The HTTP layer answers 429.
 *
 * The message goes to the caller, so it names the limit and nothing about anyone else. Nothing has
 * been done for the request, and the same one may be sent again.
 */
export class LimitError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'LimitError';
    this.retryAfterMs = retryAfterMs;
  }
}
