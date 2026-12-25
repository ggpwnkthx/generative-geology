// The viewer's own parts: what the overlay says, who may use the debug modes, and what those draw.
import {describe, expect, test} from 'bun:test';
import {ProductTimings} from '@planet/client';
import {brickAt, cellCenter, DEV_PARAMETERS, scaleVector} from '@planet/core';
import {debugObjects, patchBounds, patchOutline, tierOf, type DebugPatch} from '../../src/viewer/debug/scene.ts';
import {
  DEBUG_MODES,
  debugAllowed,
  formatDebugModes,
  isLoopbackHost,
  parseDebugModes,
  toggleDebugMode,
} from '../../src/viewer/debug/modes.ts';
import {FrameTimes} from '../../src/viewer/overlay/frame-time.ts';
import {formatOverlay, generationCallsPerPatch, type OverlayStats} from '../../src/viewer/overlay/stats.ts';
import {patchGeometry} from '../../src/viewer/streaming/patch-geometry.ts';
import {slicePatch} from './patches.ts';

function stats(overrides: Partial<OverlayStats> = {}): OverlayStats {
  return {
    profile: 'dev',
    planetId: 'a'.repeat(64),
    worldRevision: '0.1',
    visiblePatches: 16,
    frame: {
      frames: 10,
      cpuP50Ms: 1.2,
      cpuP95Ms: 2.4,
      cpuMaxMs: 3,
      gpuP50Ms: 0.8,
      gpuP95Ms: 1.6,
      gpuMaxMs: 2,
    },
    cold: {
      count: 4,
      p50Ms: 12,
      p95Ms: 20,
      maxMs: 25,
      split: {
        queue: {p50Ms: 1.1, p95Ms: 2.2},
        generation: {p50Ms: 7.3, p95Ms: 11.4},
        transfer: {p50Ms: 2.5, p95Ms: 4.6},
        upload: {p50Ms: 0.7, p95Ms: 1.8},
      },
    },
    warm: {
      count: 2,
      p50Ms: 3,
      p95Ms: 5,
      maxMs: 6,
      split: {
        queue: {p50Ms: 0.1, p95Ms: 0.2},
        generation: {p50Ms: 0.3, p95Ms: 0.4},
        transfer: {p50Ms: 1.5, p95Ms: 2.6},
        upload: {p50Ms: 0.8, p95Ms: 0.9},
      },
    },
    queueDepth: 2,
    workersBusy: 1,
    bytesResident: 2048,
    cacheHitRate: 0.667,
    generationCalls: 20,
    bytesSent: 512,
    bytesReceived: 4096,
    ...overrides,
  };
}

describe('the stats overlay', () => {
  test('shows everything the performance contract asks to be visible', () => {
    const text = formatOverlay(stats());
    expect(text).toContain('dev planet');
    expect(text).toContain('world revision 0.1');
    // cold and warm patch latency p50/p95
    expect(text).toContain('cold p50 12.0 ms p95 20.0 ms');
    expect(text).toContain('warm p50 3.0 ms p95 5.0 ms');
    // per-frame CPU and GPU time
    expect(text).toContain('cpu p50 1.2 ms p95 2.4 ms');
    expect(text).toContain('gpu p50 0.8 ms p95 1.6 ms');
    // worker queue depth
    expect(text).toContain('2 queued');
    expect(text).toContain('1 busy');
    // bytes resident, cache hit rate, generation calls per visible patch, bytes sent
    expect(text).toContain('2.0 KB resident');
    expect(text).toContain('hit rate 67%');
    expect(text).toContain('1.25 generation calls per patch');
    expect(text).toContain('16 patches');
    expect(text).toContain('512 B sent');
  });

  test('splits cold and warm latency into queue, generation, transfer and upload', () => {
    const lines = formatOverlay(stats()).split('\n');
    expect(lines).toContain(
      'cold     queue 1.1/2.2 ms · generation 7.3/11.4 ms · transfer 2.5/4.6 ms · upload 0.7/1.8 ms (p50/p95)',
    );
    expect(lines).toContain(
      'warm     queue 0.1/0.2 ms · generation 0.3/0.4 ms · transfer 1.5/2.6 ms · upload 0.8/0.9 ms (p50/p95)',
    );
  });

  test('says what it could not measure instead of inventing it', () => {
    const text = formatOverlay(
      stats({
        frame: {...stats().frame, gpuP50Ms: null, gpuP95Ms: null, gpuMaxMs: null},
        cold: new ProductTimings().cold(),
        warm: new ProductTimings().warm(),
        profile: null,
        planetId: null,
      }),
    );
    expect(text).toContain('gpu unavailable');
    expect(text).toContain('cold none yet');
    expect(text).toContain('warm none yet');
    expect(text.split('\n')).toContain('cold     none yet');
    expect(text.split('\n')).toContain('warm     none yet');
    expect(text).toContain('unknown profile');
    expect(text).toContain('not connected');
  });

  test('generation calls per patch is zero while nothing is drawn', () => {
    expect(generationCallsPerPatch(stats({visiblePatches: 0}))).toBe(0);
    expect(generationCallsPerPatch(stats({generationCalls: 20, visiblePatches: 16}))).toBe(1.25);
  });
});

describe('frame times', () => {
  test('report percentiles, and no GPU figure until one was measured', () => {
    const times = new FrameTimes(4);
    expect(times.summary().gpuP50Ms).toBeNull();
    for (const value of [1, 2, 3, 4, 5]) times.recordCpu(value);
    // Only the last four are kept.
    expect(times.summary().frames).toBe(4);
    expect(times.summary().cpuP50Ms).toBe(3);
    expect(times.summary().cpuMaxMs).toBe(5);

    times.recordGpu(0.5);
    expect(times.summary().gpuP50Ms).toBe(0.5);
    times.clear();
    expect(times.summary().frames).toBe(0);
  });

  test('refuse a bound that makes no sense', () => {
    expect(() => new FrameTimes(0)).toThrow(/positive integer/);
  });
});

describe('the debug modes', () => {
  test('are the ones the deliverables name, each at the place of its number key', () => {
    expect([...DEBUG_MODES]).toEqual(['faces', 'ids', 'neighbors', 'face-diagonals', 'tiers', 'bounds', 'cache', 'bricks']);
  });

  test('need a loopback origin and a service that agrees', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('::1')).toBe(true);
    expect(isLoopbackHost('example.com')).toBe(false);

    expect(debugAllowed({hostname: '127.0.0.1', serviceAllows: true})).toBe(true);
    expect(debugAllowed({hostname: 'localhost', serviceAllows: true})).toBe(true);
    // A public origin gets nothing, even when the service saw a loopback address behind a proxy.
    expect(debugAllowed({hostname: 'example.com', serviceAllows: true})).toBe(false);
    expect(debugAllowed({hostname: '127.0.0.1', serviceAllows: false})).toBe(false);
  });

  test('parse from a query value in canonical order, ignoring what they do not know', () => {
    expect(parseDebugModes('cache,faces')).toEqual(['faces', 'cache']);
    expect(parseDebugModes('faces,faces,ids')).toEqual(['faces', 'ids']);
    expect(parseDebugModes('FACES, Bounds')).toEqual(['faces', 'bounds']);
    expect(parseDebugModes('faces,nonsense')).toEqual(['faces']);
    expect(parseDebugModes('')).toEqual([]);
    expect(parseDebugModes(null)).toEqual([]);
    expect(formatDebugModes(['cache', 'faces'])).toBe('faces,cache');
  });

  test('toggle on and off', () => {
    expect(toggleDebugMode([], 'ids')).toEqual(['ids']);
    expect(toggleDebugMode(['ids', 'faces'], 'ids')).toEqual(['faces']);
    expect(toggleDebugMode(['ids'], 'cache')).toEqual(['ids', 'cache']);
  });

  test('draw something for every mode, and nothing when none is on', () => {
    const id = {face: 0, level: 2, x: 1, y: 1};
    const geometry = patchGeometry(slicePatch(id, 8), {id, coarserEdges: new Set(), coarserCorners: new Set()}, DEV_PARAMETERS.planetRadiusMeters, false);
    const patches: DebugPatch[] = [{id, geometry, source: 'generated'}];
    const bricks = [brickAt(scaleVector(cellCenter(id), DEV_PARAMETERS.planetRadiusMeters), DEV_PARAMETERS)];
    expect(debugObjects([], patches, bricks, DEV_PARAMETERS)).toEqual([]);
    for (const mode of DEBUG_MODES) expect(debugObjects([mode], patches, bricks, DEV_PARAMETERS).length).toBeGreaterThan(0);

    // The outline runs once around the patch as it is drawn, and the box holds every vertex of it.
    const {points} = patchOutline(patches[0]!, 0xffffff);
    expect(points.length).toBe(4 * 8 + 1);
    expect(points.at(-1)).toEqual(points[0]!);
    const ends = patchBounds(patches[0]!).flatMap(stroke => stroke.points);
    for (const axis of ['x', 'y', 'z'] as const) {
      const at = {x: 0, y: 1, z: 2}[axis];
      const drawn = geometry.positions.filter((_unused, index) => index % 3 === at);
      expect(Math.min(...ends.map(end => end[axis]))).toBeLessThanOrEqual(Math.min(...drawn) + 1);
      expect(Math.max(...ends.map(end => end[axis]))).toBeGreaterThanOrEqual(Math.max(...drawn) - 1);
    }
  });

  test('name the tier of a level from the profile', () => {
    expect([0, 5, 6, 7, 8, 17].map(level => tierOf(level, DEV_PARAMETERS))).toEqual([
      'global', 'global', 'domain', 'domain', 'sub-basin', 'sub-basin',
    ]);
    expect(tierOf(5, {...DEV_PARAMETERS, domainCutOffLevel: 4})).toBe('domain');
  });
});
