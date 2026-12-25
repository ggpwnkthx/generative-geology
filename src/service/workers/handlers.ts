// What a worker does with each job.
import {normalizeSeed, selfTest, type SelfTestResult} from '@planet/core';
import {JobPlanets} from '../jobs/generate.ts';
import type {PlanetData} from '../planets.ts';
import type {JobOutcome, JobRequest, PlaceholderChecksumJob, PlaceholderChecksumValue} from './protocol.ts';

/**
 * The function that runs one job to completion, for a service with this planet data. It is the body
 * of a worker: apart from what `JobPlanets` keeps to save time it is pure — it reads no clock, no
 * environment and no shared state — so the same job gives the same outcome in a worker and in-process.
 *
 * Nothing is generated before the startup self-test has passed (BUILD_PLAN.md, "Startup
 * self-test"). A runtime whose kernel vectors hash differently, or whose byte order is wrong,
 * answers every job with that failure instead of producing a planet nobody could reproduce. The
 * result is a parameter so a test can prove the refusal without breaking the machine it runs on.
 */
export function createJobRunner(
  planets: readonly PlanetData[],
  ready: SelfTestResult = selfTest(),
): (job: JobRequest) => JobOutcome {
  if (!ready.ok) return () => ({ok: false, error: `startup self-test failed: ${ready.reason}`});
  const generation = new JobPlanets(planets);
  return job => {
    if (job.kind === 'placeholder.checksum') return placeholderChecksum(job);
    try {
      return generation.run(job);
    } catch (error) {
      return {ok: false, error: (error as Error).message};
    }
  };
}

function placeholderChecksum(job: PlaceholderChecksumJob): JobOutcome {
  let bytes: Uint8Array;
  try {
    bytes = normalizeSeed(job.seed);
  } catch (error) {
    return {ok: false, error: (error as Error).message};
  }
  const value: PlaceholderChecksumValue = {
    seedBytes: bytes.length,
    samples: job.samples,
    checksum: foldSeed(bytes, job.samples),
  };
  return {ok: true, kind: job.kind, value};
}

/**
 * Folds `samples` bytes of the seed into 32 bits with integer arithmetic only. A sample that has
 * no byte to mix still advances the state, so an empty seed is not a special case.
 */
function foldSeed(bytes: Uint8Array, samples: number): string {
  const length = bytes.length;
  let state = 0x811c9dc5 | 0;
  for (let i = 0; i < samples; i++) {
    const byte = length === 0 ? 0 : bytes[i % length]!;
    state = Math.imul(state ^ byte, 0x01000193);
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d);
  }
  return (state >>> 0).toString(16).padStart(8, '0');
}
