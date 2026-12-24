// The named camera paths.
//
// BUILD_PLAN.md and the sprint's deliverables: repeatable camera paths — flyover, horizon, near
// plane, face seam, camera in terrain, surface travel and rapid rotation — that replay identically
// from a clean start. Each path is a pure function of the frame index, built from the deterministic
// kernel rather than from the host's `Math`, so a replay gives the same positions on every runtime
// and a hash of a path can be compared between machines.
//
// The paths are written against a planet of radius 1 at the origin. The scene the viewer draws today
// is a placeholder, so the paths are not yet traces over real terrain; what this sprint establishes
// is that a trace is a function of its frame number, and that a name resolves to one of them.

import {cos, sha256Hex, sin} from '@planet/core';

/** Where the camera is and what it looks at, for one frame. */
export type CameraSample = {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
};

/** One named path. */
export type CameraPath = {
  readonly name: string;
  /** What the path is for, in the words the performance contract uses. */
  readonly description: string;
  /** How many frames the path has. */
  readonly frames: number;
  /** The camera for a frame. Pure: the same frame always gives the same sample. */
  sample(frame: number): CameraSample;
};

/** A full turn. `Math.PI` is an exactly specified constant and doubling it is exact. */
const TAU = Math.PI * 2;

/** The fraction of a path a frame is at, in [0, 1]. */
function progress(frame: number, frames: number): number {
  return frames <= 1 ? 0 : frame / (frames - 1);
}

/** Straight-line interpolation; `a + (b - a) * t` is the form that keeps the endpoints exact. */
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** A point at a latitude and longitude on a sphere of a radius, in the planet's frame. */
function onSphere(latitude: number, longitude: number, radius: number): readonly [number, number, number] {
  return [radius * cos(latitude) * cos(longitude), radius * sin(latitude), radius * cos(latitude) * sin(longitude)];
}

function path(
  name: string,
  description: string,
  frames: number,
  sample: (frame: number, t: number) => CameraSample,
): CameraPath {
  return {
    name,
    description,
    frames,
    sample(frame: number): CameraSample {
      const clamped = frame < 0 ? 0 : frame >= frames ? frames - 1 : frame;
      return sample(clamped, progress(clamped, frames));
    },
  };
}

/** Every named path, in the order the deliverables list them. */
export const CAMERA_PATHS: readonly CameraPath[] = [
  path('flyover', 'a high pass over the surface, looking ahead along the track', 120, (_frame, t) => {
    const longitude = lerp(-0.6, 0.6, t);
    const altitude = lerp(2.2, 1.4, t);
    return {
      position: onSphere(0.35, longitude, altitude),
      target: onSphere(0.35, longitude + 0.25, 1),
    };
  }),
  path('horizon', 'low over the surface, looking at the horizon', 120, (_frame, t) => {
    const longitude = lerp(-0.2, 0.2, t);
    return {
      position: onSphere(0.05, longitude, 1.08),
      target: onSphere(0.05, longitude + 0.9, 1),
    };
  }),
  path('near-plane', 'as close to the surface as the near plane allows, moving slowly', 90, (_frame, t) => {
    const longitude = lerp(0, 0.05, t);
    return {
      position: onSphere(0.1, longitude, 1.02),
      target: onSphere(0.1, longitude + 0.02, 1),
    };
  }),
  path('face-seam', 'across the edge two cube faces share', 120, (_frame, t) => {
    // The path runs along a cube-face diagonal, so it crosses the edge between two faces exactly
    // once, in the middle of the trace.
    const latitude = lerp(0.2, 1.2, t);
    const longitude = lerp(0.2, 0.9, t);
    return {
      position: onSphere(latitude, longitude, 1.5),
      target: onSphere(latitude, longitude, 1),
    };
  }),
  path('camera-in-terrain', 'below the surface, looking out through it', 90, (_frame, t) => {
    const longitude = lerp(0.1, 0.3, t);
    return {
      position: onSphere(0.2, longitude, 0.9),
      target: onSphere(0.2, longitude, 2),
    };
  }),
  path('surface-travel', 'walking pace along the surface', 240, (_frame, t) => {
    const longitude = lerp(-1, 1, t);
    return {
      position: onSphere(0.02, longitude, 1.01),
      target: onSphere(0.02, longitude + 0.05, 1),
    };
  }),
  path('rapid-rotation', 'fast turns in place, which is what a quick look around does', 60, (_frame, t) => {
    const longitude = t * TAU;
    return {
      position: onSphere(0.4, 0, 1.6),
      target: onSphere(0.4, longitude, 1),
    };
  }),
];

/** The names of the paths, in order. */
export const CAMERA_PATH_NAMES: readonly string[] = CAMERA_PATHS.map(cameraPath => cameraPath.name);

/** The path with this name, or undefined. */
export function cameraPath(name: string): CameraPath | undefined {
  return CAMERA_PATHS.find(candidate => candidate.name === name);
}

/** Every sample of a path, in order. */
export function samplesOf(path: CameraPath): CameraSample[] {
  const samples: CameraSample[] = [];
  for (let frame = 0; frame < path.frames; frame++) samples.push(path.sample(frame));
  return samples;
}

/**
 * The hash of a whole path: every sample, position and target, as little-endian doubles.
 *
 * A golden hash: it changes when, and only when, the path changes on purpose, and a change is
 * recorded with its reason. Two machines that disagree about a path's hash disagree about the trace.
 */
export function pathHash(path: CameraPath): string {
  const samples = samplesOf(path);
  const bytes = new Uint8Array(samples.length * 6 * 8);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const put = (value: number): void => {
    view.setFloat64(at, value, true);
    at += 8;
  };
  for (const sample of samples) {
    put(sample.position[0]);
    put(sample.position[1]);
    put(sample.position[2]);
    put(sample.target[0]);
    put(sample.target[1]);
    put(sample.target[2]);
  }
  return sha256Hex(bytes);
}
