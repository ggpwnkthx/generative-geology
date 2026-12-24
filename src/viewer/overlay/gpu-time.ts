// GPU time, when the browser will measure it.
//
// BUILD_PLAN.md, "Performance contract": measure per-frame CPU and GPU time. The CPU half is a
// clock around the frame; the GPU half needs the disjoint timer query extension, which many
// browsers disable for security reasons. Where it is missing this reports nothing at all, and the
// overlay says the GPU figure is unavailable rather than showing a number nobody measured.
//
// A query's result is only readable a few frames after it was issued, so measurements are queued
// and polled; a frame whose result was disturbed by a context change is discarded rather than
// reported.
type TimerQueryExtension = {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
};

/** How many measurements may wait for their result before the oldest is dropped. */
const MAX_PENDING = 8;

export class GpuTimer {
  readonly #gl: WebGL2RenderingContext;
  readonly #extension: TimerQueryExtension | null;
  readonly #pending: WebGLQuery[] = [];
  #active: WebGLQuery | null = null;

  constructor(gl: WebGL2RenderingContext) {
    this.#gl = gl;
    this.#extension = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExtension | null;
  }

  /** True when this browser can measure GPU time. */
  get available(): boolean {
    return this.#extension !== null;
  }

  /** Starts a measurement, if one can be started. */
  begin(): void {
    if (this.#extension === null || this.#active !== null) return;
    const query = this.#gl.createQuery();
    if (query === null) return;
    this.#gl.beginQuery(this.#extension.TIME_ELAPSED_EXT, query);
    this.#active = query;
  }

  /** Ends the measurement started by `begin`. */
  end(): void {
    if (this.#extension === null || this.#active === null) return;
    this.#gl.endQuery(this.#extension.TIME_ELAPSED_EXT);
    this.#pending.push(this.#active);
    this.#active = null;
    if (this.#pending.length > MAX_PENDING) {
      const oldest = this.#pending.shift();
      if (oldest !== undefined) this.#gl.deleteQuery(oldest);
    }
  }

  /** The oldest finished measurement, in milliseconds, or null when none is ready. */
  poll(): number | null {
    if (this.#extension === null) return null;
    const query = this.#pending[0];
    if (query === undefined) return null;
    if (this.#gl.getQueryParameter(query, this.#gl.QUERY_RESULT_AVAILABLE) !== true) return null;
    this.#pending.shift();
    const disjoint = this.#gl.getParameter(this.#extension.GPU_DISJOINT_EXT);
    const nanoseconds = this.#gl.getQueryParameter(query, this.#gl.QUERY_RESULT) as number;
    this.#gl.deleteQuery(query);
    // A disjoint result means the measurement was disturbed; reporting it would be a guess.
    if (disjoint === true) return null;
    return nanoseconds / 1_000_000;
  }
}
