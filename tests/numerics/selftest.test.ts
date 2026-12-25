// The startup self-test, and the two things that must follow from it: a runtime that fails it
// refuses to generate, and a service that fails it says so instead of quietly producing a planet
// nobody can reproduce.
import {describe, expect, test} from 'bun:test';
import {isLittleEndian, SELFTEST_HASH, selfTest, selfTestBytes, selfTestHash} from '@planet/core';
import {createJobRunner, startService, type JobRequest, type Service} from '@planet/service';

const JOB: JobRequest = {kind: 'placeholder.checksum', seed: 'self-test', samples: 16};

describe('the startup self-test', () => {
  test('passes on this runtime', () => {
    expect(selfTest()).toEqual({ok: true});
  });

  test('the golden hash is 32 hexadecimal digits and the hash it computes matches', () => {
    expect(SELFTEST_HASH).toMatch(/^[0-9a-f]{32}$/);
    expect(selfTestHash()).toBe(SELFTEST_HASH);
  });

  test('the byte image covers every short vector exactly once', () => {
    // 4 bytes of position, three 8-byte arguments and one 8-byte result per vector.
    expect(selfTestBytes().length % 36).toBe(0);
    expect(selfTestBytes().length).toBeGreaterThan(0);
  });

  test('this host is little-endian', () => {
    expect(isLittleEndian()).toBe(true);
  });

  test('a runtime whose kernel hashes differently refuses to generate', () => {
    const result = selfTest({expectedHash: '0'.repeat(32)});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('does not match the golden hash');
  });

  test('a big-endian host refuses to generate, whatever its kernel hashes to', () => {
    const result = selfTest({littleEndian: false, expectedHash: selfTestHash()});
    expect(result).toEqual({ok: false, reason: expect.stringContaining('little-endian')});
  });
});

describe('the service and the self-test', () => {
  test('a job is refused when the self-test failed', () => {
    const outcome = createJobRunner([], {ok: false, reason: 'kernel vector hash differs'})(JOB);
    expect(outcome).toEqual({ok: false, error: 'startup self-test failed: kernel vector hash differs'});
  });

  test('a job runs when the self-test passed', () => {
    const outcome = createJobRunner([], {ok: true})(JOB);
    expect(outcome.ok).toBe(true);
  });

  test('health reports the self-test result', async () => {
    const service: Service = startService({host: '127.0.0.1', port: 0, workers: 1, maxQueue: 2});
    try {
      const health = (await (await fetch(`${service.url}/health`)).json()) as {
        status: string;
        selftest: {ok: boolean};
      };
      expect(health.selftest.ok).toBe(true);
      expect(health.status).toBe('ok');
    } finally {
      await service.stop();
    }
  });
});
