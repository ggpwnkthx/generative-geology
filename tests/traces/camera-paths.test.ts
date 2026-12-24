// The named camera paths: they exist, they are finite, and they replay identically.
import {describe, expect, test} from 'bun:test';
import {CameraPathPlayer} from '../../src/viewer/src/camera-path.ts';
import {
  CAMERA_PATHS,
  CAMERA_PATH_NAMES,
  cameraPath,
  pathHash,
  samplesOf,
  type CameraPath,
} from '../fixtures/camera-paths/index.ts';

/**
 * The hash of every path.
 *
 * A golden hash: it changes when, and only when, a path changes on purpose, and a change is
 * recorded with its reason in the commit that makes it. Two machines that disagree here disagree
 * about what a trace does.
 */
const GOLDEN: Record<string, string> = {
  flyover: '385ab738de8dc8df6ae5dce3eead4fe38902a707218ba8558a2015e40a639df1',
  horizon: 'afccbca1e2c10bd877ebda6024fca8c3e6556b2898a2259e351cf57ea008e7cc',
  'near-plane': 'cff9d8fa96ffbb5d605fd8ef612fff49d684969a81f221eb35f6c871187a6119',
  'face-seam': 'dace3d021335ec2513a1cf3263e55c2b336737c1f5e5ec11a4f6842fd13356bc',
  'camera-in-terrain': '8d7cdb7e60fba2e9a958919c8db15cfdafd2802d73d268a031ee12c7c03c64bb',
  'surface-travel': 'ceaed23f07fc34d7c447399e24213ded20a6f577b50485f32e40be3a315b0401',
  'rapid-rotation': '30dcb7d69038a1d3970e0efac3d3feb79829ac0043bf33d6da29f49f9439071f',
};

function replay(path: CameraPath): string[] {
  const player = new CameraPathPlayer(path);
  const samples: string[] = [];
  while (!player.done) {
    const sample = player.next();
    samples.push([...sample.position, ...sample.target].join(','));
  }
  return samples;
}

describe('the named paths', () => {
  test('are the seven the deliverables name, in order', () => {
    expect([...CAMERA_PATH_NAMES]).toEqual([
      'flyover',
      'horizon',
      'near-plane',
      'face-seam',
      'camera-in-terrain',
      'surface-travel',
      'rapid-rotation',
    ]);
    for (const name of CAMERA_PATH_NAMES) {
      const path = cameraPath(name);
      expect(path?.name).toBe(name);
      expect(path?.description.length).toBeGreaterThan(0);
    }
    expect(cameraPath('nope')).toBeUndefined();
  });

  test('every frame is a finite camera', () => {
    for (const path of CAMERA_PATHS) {
      expect(path.frames).toBeGreaterThan(0);
      for (const sample of samplesOf(path)) {
        for (const value of [...sample.position, ...sample.target]) {
          expect(Number.isFinite(value)).toBe(true);
        }
      }
    }
  });

  test('a sample depends on its frame and on nothing else', () => {
    for (const path of CAMERA_PATHS) {
      const first = path.sample(7);
      path.sample(path.frames - 1);
      path.sample(0);
      expect(path.sample(7)).toEqual(first);
    }
  });

  test('a frame outside the path clamps to an end', () => {
    for (const path of CAMERA_PATHS) {
      expect(path.sample(-1)).toEqual(path.sample(0));
      expect(path.sample(path.frames)).toEqual(path.sample(path.frames - 1));
    }
  });
});

describe('replaying a path', () => {
  test('two replays from a clean start give the same cameras', () => {
    for (const path of CAMERA_PATHS) {
      const first = replay(path);
      const second = replay(path);
      expect(second).toEqual(first);
      expect(first.length).toBe(path.frames);
    }
  });

  test('a player that is reset replays from the first frame again', () => {
    const path = cameraPath('surface-travel')!;
    const player = new CameraPathPlayer(path);
    const first = player.next();
    for (let frame = 1; frame < path.frames; frame++) player.next();
    expect(player.done).toBe(true);

    player.reset();
    expect(player.done).toBe(false);
    expect(player.frame).toBe(0);
    expect(player.next()).toEqual(first);
  });

  test('the last frame is held once the path has finished', () => {
    const path = cameraPath('rapid-rotation')!;
    const player = new CameraPathPlayer(path);
    let last = player.next();
    while (!player.done) last = player.next();
    expect(player.next()).toEqual(last);
  });

  test('a path with no frames is refused', () => {
    expect(() => new CameraPathPlayer({name: 'empty', frames: 0, sample: () => ({position: [0, 0, 0], target: [0, 0, 0]})})).toThrow(
      /at least one frame/,
    );
  });
});

describe('the golden hashes', () => {
  test.each(CAMERA_PATHS.map(path => [path.name, path] as const))('%s matches its recorded hash', (name, path) => {
    const expected = GOLDEN[name];
    expect(expected).toBeDefined();
    expect(pathHash(path)).toBe(expected!);
  });

  test('two different paths never share a hash', () => {
    const hashes = new Set(CAMERA_PATHS.map(pathHash));
    expect(hashes.size).toBe(CAMERA_PATHS.length);
  });
});
