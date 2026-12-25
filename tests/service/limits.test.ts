// The limits by themselves, on a clock the test moves.
import {describe, expect, test} from 'bun:test';
import {digBricks, MAX_BRICK_INDEX, MIN_BRICK_INDEX, profileParameters, type DigOperation} from '@planet/core';
import {
  addressGroup,
  CancelledError,
  DEFAULT_LIMITS,
  editRefusal,
  editWork,
  JobSlots,
  limitVariable,
  LimitError,
  loadConfig,
  LoginLimits,
  resolveLimits,
  TokenBucket,
  UserLimits,
} from '@planet/service';
import {deepDig, largestDig, OPENING, TOO_LARGE} from './digging.ts';

class TestClock {
  ms = 0;
  readonly read = (): number => this.ms;
}

const live = (): AbortSignal => new AbortController().signal;

/** The error a refused call throws. */
function refusal(call: () => unknown): LimitError {
  try {
    call();
  } catch (error) {
    if (error instanceof LimitError) return error;
    throw error;
  }
  throw new Error('nothing was refused');
}

describe('the configuration', () => {
  test('has the values of docs/numbers.md as its defaults', () => {
    expect(DEFAULT_LIMITS).toMatchObject({
      concurrentJobs: 8,
      worldCreations: 1,
      worlds: 5,
      editsInFlight: 8,
      egressBytesPerHour: 2e9,
      egressBurstBytes: 9e9,
    });
    expect(loadConfig({}, 2).limits).toBeUndefined();
  });

  test('can change every one of them', () => {
    const names = Object.keys(DEFAULT_LIMITS);
    const env = Object.fromEntries(names.map((name, index) => [limitVariable(name), String(index + 1)]));
    expect(env['PGS_LIMIT_REQUESTS_PER_SECOND']).toBe('1');
    expect(loadConfig(env, 2).limits).toEqual(Object.fromEntries(names.map((name, index) => [name, index + 1])));
  });

  test('refuses values that are no limit', () => {
    for (const text of ['0', '-1', '1.5', 'many']) {
      expect(() => loadConfig({PGS_LIMIT_WORLDS: text}, 2)).toThrow('PGS_LIMIT_WORLDS');
    }
    expect(() => resolveLimits({concurrentJobs: 0})).toThrow('concurrentJobs');
    expect(() => resolveLimits({egressBurstBytes: Number.POSITIVE_INFINITY})).toThrow('egressBurstBytes');
  });
});

describe('a token bucket', () => {
  test('gives a burst, then the steady rate, and says how long to wait', () => {
    const clock = new TestClock();
    const bucket = new TokenBucket(3, 7, clock.read);
    for (let i = 0; i < 3; i++) expect(bucket.take()).toBe(0);
    for (let i = 0; i < 100; i++) {
      const wait = bucket.take();
      expect(wait).toBeGreaterThan(0);
      // Rounding may add a millisecond, and never takes one away.
      clock.ms += wait - 2;
      expect(bucket.take()).toBeGreaterThan(0);
      clock.ms += 2;
      expect(bucket.take()).toBe(0);
    }
  });

  test('is paid back before it gives anything again, and never holds more than its capacity', () => {
    const clock = new TestClock();
    const bucket = new TokenBucket(10, 1, clock.read);
    bucket.spend(15);
    expect(bucket.waitMs(1)).toBe(6_000);
    clock.ms = 1e9;
    expect(bucket.tokens).toBe(10);
    // More than it can ever hold waits for a full one instead of for ever.
    expect(bucket.take(50)).toBe(0);
    expect(bucket.tokens).toBe(0);
  });

  test('sustains 2 GB an hour after 9 GB at once', () => {
    const clock = new TestClock();
    const users = new UserLimits(DEFAULT_LIMITS, clock.read);
    users.egress('a');
    users.sent('a', 9e9);
    refusal(() => users.egress('a'));
    let sent = 0;
    for (; clock.ms < 3_600_000; clock.ms += 1_000) {
      try {
        users.egress('a');
      } catch {
        continue;
      }
      users.sent('a', 1e6);
      sent += 1e6;
    }
    expect(sent).toBeGreaterThan(1.99e9);
    expect(sent).toBeLessThan(2.01e9);
  });
});

describe('job slots', () => {
  test('run so many jobs, hold so many requests, and refuse the rest', async () => {
    const slots = new JobSlots(2, 2);
    const releases = await Promise.all([slots.take('a', live()), slots.take('b', live())]);
    const started: string[] = [];
    const waiting = ['c', 'd'].map(async key => {
      const release = await slots.take(key, live());
      started.push(key);
      return release;
    });
    expect(slots.take('e', live())).rejects.toBeInstanceOf(LimitError);
    expect([slots.running, slots.waiting]).toEqual([2, 2]);

    releases[0]!();
    const releaseC = await waiting[0]!;
    expect(started).toEqual(['c']);
    // Giving a slot back twice does not free someone else's.
    releases[0]!();
    expect([slots.running, slots.waiting]).toEqual([2, 1]);

    releases[1]!();
    releaseC();
    (await waiting[1]!)();
    expect([slots.running, slots.waiting]).toEqual([0, 0]);
  });

  test('count one job once, with every request for it but the first as waiting', async () => {
    const slots = new JobSlots(1, 3);
    const first = await slots.take('a', live());
    const second = await slots.take('a', live());
    expect([slots.running, slots.waiting]).toEqual([1, 1]);
    const others = [slots.take('b', live()), slots.take('b', live())];
    expect(slots.take('a', live())).rejects.toBeInstanceOf(LimitError);
    first();
    expect([slots.running, slots.waiting]).toEqual([1, 2]);
    second();
    // Both requests for the next job start with it.
    for (const release of await Promise.all(others)) release();
    expect([slots.running, slots.waiting]).toEqual([0, 0]);
  });

  test('forget a request that is aborted while it waits', async () => {
    const slots = new JobSlots(1, 1);
    const release = await slots.take('a', live());
    const controller = new AbortController();
    const gone = slots.take('b', controller.signal);
    controller.abort();
    expect(gone).rejects.toBeInstanceOf(CancelledError);
    expect(slots.take('b', controller.signal)).rejects.toBeInstanceOf(CancelledError);
    expect(slots.waiting).toBe(0);
    release();
    (await slots.take('c', live()))();
    expect([slots.running, slots.waiting]).toEqual([0, 0]);
  });

  test('let urgent requests pass the others, in their own order, and refuse none', async () => {
    const slots = new JobSlots(1, 1);
    const release = await slots.take('a', live());
    const order: string[] = [];
    const use = async (key: string, urgent: boolean): Promise<void> => {
      const done = await slots.take(key, live(), urgent);
      order.push(key);
      done();
    };
    const all = [use('ordinary', false), use('urgent 1', true), use('urgent 2', true)];
    release();
    await Promise.all(all);
    expect(order).toEqual(['urgent 1', 'urgent 2', 'ordinary']);
  });

  test('do not leak, whatever order requests end in', async () => {
    const slots = new JobSlots(3, 20);
    let seed = 1;
    const random = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
    let most = 0;
    await Promise.all(
      Array.from({length: 500}, async () => {
        const controller = new AbortController();
        for (let i = random(40); i > 0; i--) await Promise.resolve();
        if (random(3) === 0) queueMicrotask(() => controller.abort());
        try {
          const release = await slots.take(`job-${random(12)}`, controller.signal, random(10) === 0);
          most = Math.max(most, slots.running);
          for (let i = random(20); i > 0; i--) await Promise.resolve();
          release();
        } catch (error) {
          if (!(error instanceof LimitError || error instanceof CancelledError)) throw error;
        }
      }),
    );
    expect(most).toBe(3);
    expect([slots.running, slots.waiting]).toEqual([0, 0]);
  });
});

describe('users', () => {
  test('have their own allowance of everything', async () => {
    const users = new UserLimits(resolveLimits({requestBurst: 1, editsInFlight: 1, concurrentJobs: 1, queuedRequests: 1}), () => 0);
    users.request('a');
    expect(refusal(() => users.request('a')).retryAfterMs).toBe(10);
    users.request('b');

    users.edit('a', 1);
    refusal(() => users.edit('a', 1));
    users.edit('b', 1)();

    await users.job('a', 'x', live());
    void users.job('a', 'y', live());
    expect(users.job('a', 'z', live())).rejects.toBeInstanceOf(LimitError);
    (await users.job('b', 'z', live()))();
    expect(users.open('a')).toEqual({jobs: 1, waiting: 1, edits: 1, worldCreations: 0});
    expect(users.open('b')).toEqual({jobs: 0, waiting: 0, edits: 0, worldCreations: 0});
  });

  test('are forgotten once they are idle, and not while they owe anything', () => {
    const clock = new TestClock();
    const users = new UserLimits(DEFAULT_LIMITS, clock.read);
    users.sent('debtor', 10e9);
    const release = users.edit('busy', 1);
    for (let i = 0; i < 20_000; i++) {
      clock.ms += 1_000;
      users.request(`visitor-${i}`);
      expect(users.size).toBeLessThanOrEqual(64);
      if (i === 10_000) release();
      // It owes 1 GB, which comes back in half an hour.
      if (i === 1_000) refusal(() => users.egress('debtor'));
    }
  });

  test('create one world at a time, and a creation that fails frees the place', async () => {
    const users = new UserLimits(DEFAULT_LIMITS, () => 0);
    const slow = Promise.withResolvers<string>();
    const first = users.createWorld('a', () => 0, () => slow.promise);
    expect(users.createWorld('a', () => 0, () => 'world')).rejects.toBeInstanceOf(LimitError);
    expect(await users.createWorld('b', () => 0, () => 'world')).toBe('world');
    slow.reject(new Error('failed'));
    expect(first).rejects.toThrow('failed');
    await first.catch(() => undefined);
    expect(await users.createWorld('a', () => 4, () => 'world')).toBe('world');
    expect(users.createWorld('a', () => 5, () => 'world')).rejects.toBeInstanceOf(LimitError);
    expect(users.open('a').worldCreations).toBe(0);
  });
});

describe('an edit', () => {
  const parameters = profileParameters('dev');

  test('changes no more bricks than the profile allows and stays on the lattice', () => {
    expect(parameters.maxEditReachBricks).toBe(8);
    expect(editRefusal(largestDig(), parameters)).toBeNull();
    expect(editRefusal(TOO_LARGE, parameters)).toContain('at most 8');
    expect(editRefusal({...deepDig(), radiusMeters: 0.5}, parameters)).toContain('at least 1 m');
    expect(editRefusal({...deepDig(), radiusMeters: 1e9}, parameters)).toContain('at most 8');
    const meters = parameters.brickVoxels * parameters.voxelMeters;
    for (const axis of ['x', 'y', 'z'] as const) {
      for (const [brick, allowed] of [
        [MAX_BRICK_INDEX, true],
        [MAX_BRICK_INDEX + 1, false],
        [MIN_BRICK_INDEX, true],
        [MIN_BRICK_INDEX - 1, false],
      ] as const) {
        const centre = {x: 8, y: 8, z: 8, [axis]: (brick + 0.5) * meters};
        const refusal = editRefusal({kind: 'dig', centre, radiusMeters: 2}, parameters);
        expect([axis, brick, refusal === null]).toEqual([axis, brick, allowed]);
      }
    }
  });

  test('costs what it changes: its bricks, one to eight', () => {
    const operations: [DigOperation, number][] = [[deepDig(), 1], [OPENING, 2], [largestDig(), 8]];
    for (const [operation, bricks] of operations) {
      expect(digBricks(operation, parameters).length).toBe(bricks);
      expect(editWork(operation, parameters)).toBe(bricks);
    }
  });

  test('every 100 ms is never refused, with eight in flight and each as large as it can be', () => {
    const clock = new TestClock();
    const users = new UserLimits(DEFAULT_LIMITS, clock.read);
    const inFlight: (() => void)[] = [];
    const work = editWork(largestDig(), parameters);
    // Eight at once, as after a pause of the network, and then a minute of digging.
    for (let i = 0; i < 8; i++) inFlight.push(users.edit('a', work));
    for (; clock.ms < 60_000; clock.ms += 100) {
      inFlight.shift()!();
      inFlight.push(users.edit('a', work));
    }
    expect(users.open('a').edits).toBe(8);
  });

  test('of the largest size leaves time for everyone else', () => {
    const clock = new TestClock();
    const users = new UserLimits(DEFAULT_LIMITS, clock.read);
    const work = editWork(largestDig(), parameters);
    let applied = 0;
    for (; clock.ms < 60_000; clock.ms += 10) {
      try {
        users.edit('a', work)();
        applied++;
      } catch (error) {
        expect(error).toBeInstanceOf(LimitError);
      }
    }
    // Sixteen at once and twenty a second after that, out of a hundred tried each second.
    expect(applied).toBeGreaterThan(1_200);
    expect(applied).toBeLessThan(1_220);
  });
});

describe('sign-ins from one address', () => {
  test('are counted together for a /64, and for clients whose address is not known', () => {
    expect(addressGroup('203.0.113.7')).toBe('203.0.113.7');
    expect(addressGroup('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(addressGroup('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(addressGroup('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressGroup('::1')).toBe('0:0:0:0::/64');
    expect(addressGroup('::')).toBe('0:0:0:0::/64');
    expect(addressGroup('2001:db8:1:2::')).toBe('2001:db8:1:2::/64');
    expect(addressGroup(null)).toBe('unknown');
  });

  test('are limited, and come back with time', () => {
    const clock = new TestClock();
    const logins = new LoginLimits(DEFAULT_LIMITS, clock.read);
    for (let i = 0; i < 20; i++) logins.start(`2001:db8:1:2::${i.toString(16)}`);
    expect(refusal(() => logins.start('2001:db8:1:2:ffff::1')).retryAfterMs).toBe(6_000);
    logins.start('2001:db8:1:3::1');
    logins.start('203.0.113.7');
    clock.ms += 6_000;
    logins.start('2001:db8:1:2::1');
    refusal(() => logins.start('2001:db8:1:2::1'));
  });

  test('take a bounded amount of memory, and none for the idle', () => {
    const clock = new TestClock();
    const logins = new LoginLimits(DEFAULT_LIMITS, clock.read, 100);
    const address = (i: number): string => `10.0.${i >> 8}.${i & 255}`;
    for (let i = 0; i < 5_000; i++) {
      logins.start(address(i));
      expect(logins.size).toBeLessThanOrEqual(100);
    }
    clock.ms += 60_000;
    logins.start('203.0.113.7');
    expect(logins.size).toBe(1);
  });
});
