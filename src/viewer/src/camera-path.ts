// Replaying a camera path, one frame at a time.
//
// BUILD_PLAN.md and the sprint's deliverables: repeatable camera paths that replay identically from
// a clean start. A path is a pure function of the frame index, and this player walks it, so a replay
// depends on nothing but the path and the frame number — not on time, not on frame rate, and not on
// what the previous run left behind.
//
// The named paths themselves live in tests/fixtures/camera-paths; the viewer only needs the shape,
// so any object with `frames` and `sample` can be replayed here.
import {cos, sin} from '@planet/core';

/** Where the camera is and what it looks at, for one frame. */
export type CameraSample = {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
};

/** A repeatable camera path. */
export type CameraPath = {
  readonly name: string;
  /** How many frames the path has; the last one is held once it is reached. */
  readonly frames: number;
  /** The camera for a frame. Pure: the same frame always gives the same sample. */
  sample(frame: number): CameraSample;
};

/** Plays a path one frame at a time. */
export class CameraPathPlayer {
  readonly #path: CameraPath;
  #frame = 0;

  constructor(path: CameraPath) {
    if (!Number.isInteger(path.frames) || path.frames < 1) {
      throw new Error(`a path needs at least one frame, got ${path.frames}`);
    }
    this.#path = path;
  }

  /** The path being played. */
  get path(): CameraPath {
    return this.#path;
  }

  /** The frame the next call will sample. */
  get frame(): number {
    return Math.min(this.#frame, this.#path.frames - 1);
  }

  /** True once every frame has been played. */
  get done(): boolean {
    return this.#frame >= this.#path.frames;
  }

  /** The next sample. The last frame repeats once the path has finished. */
  next(): CameraSample {
    const sample = this.#path.sample(this.frame);
    this.#frame++;
    return sample;
  }

  /** Starts again from the first frame, which is what "from a clean start" means. */
  reset(): void {
    this.#frame = 0;
  }
}

/** The path the viewer replays when the page names none: one slow circle around the scene. */
export const ORBIT_PATH: CameraPath = {
  name: 'orbit',
  frames: 240,
  sample(frame: number): CameraSample {
    const angle = (frame / 240) * Math.PI * 2;
    return {
      position: [sin(angle) * 3.2, 0.6, cos(angle) * 3.2],
      target: [0, 0, 0],
    };
  },
};
