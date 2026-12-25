// The edit queue against a service whose every answer the test gives.
//
// tests/client/edit-queue-service.test.ts runs it against the real one.
import {afterEach, describe, expect, test} from 'bun:test';
import {
  EDIT_RETRY_WINDOW_MS,
  EditRequestError,
  MAX_UNANSWERED_EDITS,
  MemoryEditStorage,
  PageOutOfDateError,
  unconfirmedEdits,
  type EditStorage,
  type EditStorageChange,
  type EditTabs,
  type StoredEdit,
} from '@planet/client';
import {applied, Browser, digAt, digNumber, HandService, quiet, START, until, type Page} from './edit-queue-pages.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const browsers: Browser[] = [];
function browser(): Browser {
  const opened = new Browser();
  browsers.push(opened);
  return opened;
}

afterEach(() => {
  for (const opened of browsers.splice(0)) opened.close();
});

/** Queues digs `from` to `to` one after another and returns their ids. */
async function digAll(page: Page, from: number, to: number): Promise<string[]> {
  const ids: string[] = [];
  for (let n = from; n <= to; n++) ids.push(await page.queue.enqueue(digAt(n)));
  return ids;
}

const settledDigs = (page: Page): number[] => page.settled.map(entry => digNumber(entry.operation));
const waitingDigs = (page: Page): number[] => page.queue.unconfirmed.map(edit => digNumber(edit.operation));

describe('storing and sending', () => {
  test('an edit is stored before it is sent, and stays until its outcome arrives', async () => {
    const service = new HandService();
    const storage = new MemoryEditStorage();
    let storedWhenSent = -1;
    const page = await browser().open({
      storage,
      send: async (edit, signal) => {
        storedWhenSent = (await storage.list('ada')).length;
        return service.send(edit, signal);
      },
    });

    const editId = await page.queue.enqueue(digAt(1));
    const request = await service.request(1);
    expect(storedWhenSent).toBe(1);
    expect(request.edit.editId).toBe(editId);
    expect(page.queue.unconfirmed.length).toBe(1);

    request.answer(applied(1));
    await until(() => page.settled.length === 1, 'the outcome');
    expect(page.settled).toEqual([
      {status: 'applied', revision: {epoch: 0, sequence: 1}, editId, operation: digAt(1), after: null},
    ]);
    expect(await storage.list('ada')).toEqual([]);
    expect(page.queue.unconfirmed).toEqual([]);
  });

  test('an edit that is still being written is not sent, and one that cannot be stored never is', async () => {
    const service = new HandService();
    const memory = new MemoryEditStorage();
    let finish = (): void => {};
    let full = false;
    const slow: EditStorage = {
      list: userId => memory.list(userId),
      update: async <T>(
        userId: string,
        worldId: string,
        decide: (edits: readonly StoredEdit[]) => EditStorageChange<T>,
      ): Promise<T> => {
        let writes = false;
        const result = await memory.update(userId, worldId, edits => {
          const change = decide(edits);
          writes = change.put !== undefined && change.put.length > 0;
          if (writes && full) throw new Error('the disk is full');
          return change;
        });
        if (writes) await new Promise<void>(resolve => (finish = resolve));
        return result;
      },
    };
    const page = await browser().open({storage: slow, send: service.send});

    const stored = page.queue.enqueue(digAt(1));
    await quiet();
    expect(service.sent).toEqual([]);
    finish();
    await stored;
    await service.request(1);

    full = true;
    await expect(page.queue.enqueue(digAt(2))).rejects.toThrow('the disk is full');
    await quiet();
    expect(service.digs).toEqual([1]);
    expect(waitingDigs(page)).toEqual([1]);
  });

  test('an operation the protocol cannot carry is refused before it is stored', async () => {
    const page = await browser().open({send: new HandService().send});
    await expect(page.queue.enqueue({...digAt(0), radiusMeters: -1})).rejects.toThrow('not an edit');
    await quiet();
    expect(page.queue.unconfirmed).toEqual([]);
  });

  test('the first edit names the world revision and each later one the edit before it', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send, worldRevision: () => ({epoch: 2, sequence: 7})});
    const ids = await digAll(page, 1, 3);
    await service.request(3);
    expect(service.sent.map(sent => sent.edit.predecessor)).toEqual([
      {kind: 'revision', revision: {epoch: 2, sequence: 7}},
      {kind: 'edit', editId: ids[0]!},
      {kind: 'edit', editId: ids[1]!},
    ]);
  });

  test('digs made at once, without waiting for each other, still form one chain in that order', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    const ids = await Promise.all([1, 2, 3, 4].map(n => page.queue.enqueue(digAt(n))));
    await service.request(4);
    expect(service.digs).toEqual([1, 2, 3, 4]);
    expect(service.sent.slice(1).map(sent => sent.edit.predecessor)).toEqual(
      ids.slice(0, 3).map(editId => ({kind: 'edit' as const, editId})),
    );
  });

  test(`at most ${MAX_UNANSWERED_EDITS} edits await an answer, and a failed one still counts`, async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    await digAll(page, 1, 12);
    await quiet();
    expect(service.digs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    // The third fails: it is still unanswered, so it makes no room for the ninth.
    (await service.request(3)).fail(new Error('the network is gone'));
    await service.request(3, 2);
    expect(service.digs.includes(9)).toBe(false);

    (await service.request(1)).answer(applied(1));
    await service.request(9);
    await quiet();
    expect(service.digs.includes(10)).toBe(false);
  });
});

describe('sending again', () => {
  test.each([
    ['a network failure', new TypeError('failed to fetch')],
    ['an unreadable answer', new SyntaxError('not JSON')],
    ['a 502 from the proxy', new EditRequestError(502, 'bad gateway')],
    ['a 503', new EditRequestError(503, 'the queue is full')],
    ['a 504', new EditRequestError(504, 'gateway timeout')],
    ['a 429', new EditRequestError(429, 'too many requests')],
  ])('after %s the edit goes out again unchanged', async (_label, error) => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    await page.queue.enqueue(digAt(1));
    (await service.request(1)).fail(error);
    const again = await service.request(1, 2);
    expect(again.edit).toEqual(service.sent[0]!.edit);
    again.answer(applied(1));
    await until(() => page.settled.length === 1, 'the outcome');
  });

  test('after no answer in time the edit goes out again, and the first request is given up', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send, timeoutMs: 10});
    await page.queue.enqueue(digAt(1));
    const again = await service.request(1, 2);
    expect(service.sent[0]!.signal.aborted).toBe(true);
    expect(again.edit).toEqual(service.sent[0]!.edit);
  });

  test('a missing predecessor is not an outcome: the edit goes out again', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    await digAll(page, 1, 2);
    (await service.request(2)).answer({status: 'retry', reason: 'predecessor missing'});
    const again = await service.request(2, 2);
    expect(again.edit).toEqual(service.sent[1]!.edit);
    expect(page.settled).toEqual([]);
    expect(waitingDigs(page)).toEqual([1, 2]);
  });

  test('the wait grows with each failure, and edits that fail together count as one', async () => {
    const at: number[] = [];
    const page = await browser().open({
      backoff: {firstMs: 10, longestMs: 160},
      send: edit => {
        if (digNumber(edit.operation) === 1) at.push(performance.now());
        return Promise.reject(new EditRequestError(502, 'bad gateway'));
      },
    });
    await digAll(page, 1, 5);
    await until(() => at.length >= 6, 'six attempts');
    const waits = at.slice(1).map((time, index) => time - at[index]!);
    // Each wait is between half and all of 10, 20, 40, 80 and 160 ms; a timer may fire 1 ms early.
    for (const [index, least] of [5, 10, 20, 40, 80].entries()) {
      expect(waits[index]!).toBeGreaterThanOrEqual(least - 1);
    }
    // The first edit fails alone, and then all five together. Were that five failures, the second
    // wait would already be the longest, which is at least 80.
    expect(waits[1]!).toBeLessThan(80);
  });

  test('an answer ends the wait', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send, backoff: {firstMs: 60_000, longestMs: 60_000}});
    await digAll(page, 1, 2);
    (await service.request(2)).answer({status: 'retry', reason: 'predecessor missing'});
    await quiet();
    expect(service.digs).toEqual([1, 2]);
    (await service.request(1)).answer(applied(1));
    await service.request(2, 2);
  });
});

describe('answers out of order', () => {
  test('a later answer settles only its own edit, and the next edit starts from the world it reported', async () => {
    const service = new HandService();
    const shared = browser();
    const page = await shared.open({send: service.send});
    await digAll(page, 1, 3);
    (await service.request(3)).answer(applied(3));
    await until(() => page.settled.length === 1, 'the third outcome');
    (await service.request(2)).answer(applied(2));
    await until(() => page.settled.length === 2, 'the second outcome');
    expect(settledDigs(page)).toEqual([3, 2]);
    expect(waitingDigs(page)).toEqual([1]);

    // The world's latest edit is the third, so naming the first would be rejected. A reload must
    // not forget that, which is why the stored edit carries it.
    shared.close();
    const reloaded = await shared.open({send: service.send});
    await reloaded.queue.enqueue(digAt(4));
    const next = await service.request(4);
    expect(next.edit.predecessor).toEqual({kind: 'revision', revision: {epoch: 0, sequence: 3}});

    (await service.request(1, 2)).answer(applied(1));
    next.answer(applied(4));
    await until(() => reloaded.settled.length === 2, 'the other outcomes');
    expect(reloaded.queue.unconfirmed).toEqual([]);
  });
});

describe('rejections', () => {
  test('a rejection takes every edit chained after it, sent or not, and none before it', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    const ids = await digAll(page, 1, 12);
    (await service.request(2)).answer({status: 'rejected', reason: 'the world has moved on'}, {epoch: 0, sequence: 5});
    await until(() => page.settled.length === 11, 'the rejections');

    expect(settledDigs(page)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(page.settled.every(entry => entry.status === 'rejected' && entry.reason === 'the world has moved on')).toBe(true);
    expect(page.settled.map(entry => entry.after)).toEqual([null, ...Array<string>(10).fill(ids[1]!)]);
    expect(waitingDigs(page)).toEqual([1]);
    // The requests nobody needs the answer of any more are given up; the first is not one of them.
    expect(service.sent.map(sent => sent.signal.aborted)).toEqual([false, ...Array<boolean>(7).fill(true)]);

    // A new edit is a new chain, from the state the service reported. The first edit's own late
    // answer does not touch it, whatever it is.
    await page.queue.enqueue(digAt(13));
    expect((await service.request(13)).edit.predecessor).toEqual({kind: 'revision', revision: {epoch: 0, sequence: 5}});
    (await service.request(1)).answer({status: 'rejected', reason: 'late'}, {epoch: 0, sequence: 5});
    await until(() => page.settled.length === 12, 'the late rejection');
    expect(waitingDigs(page)).toEqual([13]);
    expect(service.digs.includes(9)).toBe(false);
  });

  test('an edit the service will not take as it is does not hold up the ones before or after', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    const ids = await digAll(page, 1, 3);
    (await service.request(2)).fail(new EditRequestError(400, 'a dig changes at most 8 bricks'));
    await until(() => page.settled.length === 2, 'the refusal');
    expect(page.settled).toEqual([
      {status: 'refused', reason: 'a dig changes at most 8 bricks', editId: ids[1]!, operation: digAt(2), after: null},
      {status: 'refused', reason: 'a dig changes at most 8 bricks', editId: ids[2]!, operation: digAt(3), after: ids[1]!},
    ]);

    // The service never had the second, so the first is still the end of the chain.
    await page.queue.enqueue(digAt(4));
    expect((await service.request(4)).edit.predecessor).toEqual({kind: 'edit', editId: ids[0]!});
  });
});

describe('sign-in', () => {
  test('a 401 pauses the queue without losing anything, until the same user is back', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    await digAll(page, 1, 2);
    (await service.request(1)).fail(new EditRequestError(401, 'signed out'));
    (await service.request(2)).fail(new EditRequestError(401, 'signed out'));
    await until(() => page.queue.state.kind === 'signed-out', 'the pause');

    // Digging goes on meanwhile, and nothing is sent.
    await page.queue.enqueue(digAt(3));
    await quiet();
    expect(service.digs).toEqual([1, 2]);
    expect(waitingDigs(page)).toEqual([1, 2, 3]);
    expect(page.settled).toEqual([]);

    page.queue.signedIn('ada');
    await service.request(3);
    expect(service.digs).toEqual([1, 2, 1, 2, 3]);
    expect(service.sent[2]!.edit).toEqual(service.sent[0]!.edit);
    expect(page.states).toEqual(['signed-out', 'running']);
  });

  test('a 401 to a request from before the sign-in does not pause the queue again', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    await digAll(page, 1, 2);
    (await service.request(1)).fail(new EditRequestError(401, 'signed out'));
    await until(() => page.queue.state.kind === 'signed-out', 'the pause');
    page.queue.signedIn('ada');
    (await service.request(2)).fail(new EditRequestError(401, 'signed out'));
    await service.request(2, 2);
    expect(page.queue.state.kind).toBe('running');
  });

  test('not found gives nothing up: the world may belong to a user who is not signed in now', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    await page.queue.enqueue(digAt(1));
    (await service.request(1)).fail(new EditRequestError(404, 'not found'));
    await until(() => page.queue.state.kind === 'blocked', 'the pause');
    await quiet();
    expect(service.digs).toEqual([1]);
    expect(waitingDigs(page)).toEqual([1]);
    page.queue.signedIn('ada');
    await service.request(1, 2);
  });

  test("another user neither sees nor sends the first one's edits, and they wait for their maker", async () => {
    const shared = browser();
    const ada = new HandService();
    const first = await shared.open({send: ada.send});
    await digAll(first, 1, 2);
    await ada.request(2);
    first.queue.close();

    const grace = new HandService();
    const second = await shared.open({userId: 'grace', send: grace.send});
    expect(second.queue.unconfirmed).toEqual([]);
    await second.queue.enqueue(digAt(9));
    await grace.request(9);
    await quiet();
    expect(grace.digs).toEqual([9]);
    // Nor does the new user's edit join the other's chain.
    expect(grace.sent[0]!.edit.predecessor).toEqual({kind: 'revision', revision: START});
    expect(await unconfirmedEdits(shared.storage, 'grace')).toBe(1);
    second.queue.close();

    const back = new HandService();
    const third = await shared.open({send: back.send});
    expect(waitingDigs(third)).toEqual([1, 2]);
    await back.request(2);
    expect(back.sent.map(sent => sent.edit)).toEqual(ada.sent.map(sent => sent.edit));
  });

  test('a user change in one tab stops the tabs that still belong to the other user', async () => {
    const shared = browser();
    const ada = new HandService();
    const first = await shared.open({send: ada.send});
    await first.queue.enqueue(digAt(1));
    const request = await ada.request(1);

    const second = await shared.open({userId: 'grace', send: new HandService().send});
    await until(() => first.queue.state.kind === 'other-user', 'the pause');
    // Whatever becomes of the request that was under way, no other follows it.
    request.fail(new EditRequestError(404, 'not found'));
    await first.queue.enqueue(digAt(2));
    await quiet();
    expect(ada.digs).toEqual([1]);
    expect(waitingDigs(first)).toEqual([1, 2]);

    second.queue.signedIn('ada');
    await ada.request(2);
    expect(first.queue.state.kind).toBe('running');
    expect(second.queue.state.kind).toBe('other-user');
  });
});

describe('a page the service has moved on from', () => {
  test('sends nothing more and keeps every edit, whoever signs in', async () => {
    const service = new HandService();
    const page = await browser().open({send: service.send});
    await digAll(page, 1, 3);
    (await service.request(2)).fail(new PageOutOfDateError('another version'));
    await until(() => page.queue.state.kind === 'out-of-date', 'the pause');
    // The answer to one that was under way still counts.
    (await service.request(1)).answer(applied(1));
    await until(() => page.settled.length === 1, 'the outcome');
    (await service.request(3)).fail(new EditRequestError(502, 'bad gateway'));

    await page.queue.enqueue(digAt(4));
    page.queue.signedIn('ada');
    page.queue.signedIn('grace');
    page.queue.signedIn('ada');
    await quiet();
    expect(service.digs).toEqual([1, 2, 3]);
    expect(settledDigs(page)).toEqual([1]);
    expect(waitingDigs(page)).toEqual([2, 3, 4]);
    expect(page.states).toEqual(['out-of-date']);
  });

  test('lets the next tab send, which stops as well when it is as old', async () => {
    const shared = browser();
    const [first, second, third] = [new HandService(), new HandService(), new HandService()];
    const old = await shared.open({send: first.send});
    const asOld = await shared.open({send: second.send});
    await old.queue.enqueue(digAt(1));
    (await first.request(1)).fail(new PageOutOfDateError('another version'));
    (await second.request(1)).fail(new PageOutOfDateError('another version'));
    await until(() => asOld.queue.state.kind === 'out-of-date', 'the second pause');

    // A tab of the right version, while the old ones are still open.
    const right = await shared.open({send: third.send});
    (await third.request(1)).answer(applied(1));
    await until(() => [old, asOld, right].every(page => page.settled.length === 1), 'every tab to be told');
    // What is dug on an old page goes through the new one.
    await old.queue.enqueue(digAt(2));
    await third.request(2);
    await quiet();
    expect([first.digs, second.digs, third.digs]).toEqual([[1], [1], [1, 2]]);
  });
});

describe('unconfirmed edits', () => {
  test('are counted over all of a user\'s worlds, for the warning before sign-out', async () => {
    const shared = browser();
    const service = new HandService();
    const one = await shared.open({send: service.send});
    const two = await shared.open({worldId: 'world-2', send: new HandService().send});
    await digAll(one, 1, 2);
    await two.queue.enqueue(digAt(3));
    expect(one.queue.unconfirmed.length).toBe(2);
    expect(await unconfirmedEdits(shared.storage, 'ada')).toBe(3);
    expect(await unconfirmedEdits(shared.storage, 'grace')).toBe(0);

    (await service.request(1)).answer(applied(1));
    await until(() => one.settled.length === 1, 'the outcome');
    expect(await unconfirmedEdits(shared.storage, 'ada')).toBe(2);
  });

  test('past the retry window are reported and not sent, with the edits chained after them', async () => {
    const shared = browser();
    let time = 1_000 * DAY_MS;
    const clock = (): number => time;
    const lost = new HandService();
    const before = await shared.open({send: lost.send, clock});
    const ids = await digAll(before, 1, 1);
    time += 2 * DAY_MS;
    ids.push(...(await digAll(before, 2, 2)));
    before.queue.close();

    // The window's last moment is still inside it.
    time = 1_000 * DAY_MS + EDIT_RETRY_WINDOW_MS;
    const inside = new HandService();
    const page = await shared.open({send: inside.send, clock});
    await inside.request(2);
    page.queue.close();

    // A page that is signed out while the window passes. What is dug on it afterwards is new.
    const after = new HandService();
    const late = await shared.open({send: after.send, clock});
    (await after.request(1)).fail(new EditRequestError(401, 'signed out'));
    (await after.request(2)).fail(new EditRequestError(401, 'signed out'));
    await until(() => late.queue.state.kind === 'signed-out', 'the pause');
    time += 1;
    await late.queue.enqueue(digAt(3));
    late.queue.signedIn('ada');
    await until(() => late.settled.length === 2, 'the report');
    expect(late.settled).toEqual([
      {status: 'expired', editId: ids[0]!, operation: digAt(1), after: null},
      {status: 'expired', editId: ids[1]!, operation: digAt(2), after: ids[0]!},
    ]);
    expect((await after.request(3)).edit.predecessor).toEqual({kind: 'revision', revision: START});
    expect(after.digs).toEqual([1, 2, 3]);
    expect(waitingDigs(late)).toEqual([3]);
  });
});

describe('two tabs of one user', () => {
  test('share one chain, one sender, one limit and every outcome', async () => {
    const shared = browser();
    const service = new HandService();
    const other = new HandService();
    const left = await shared.open({send: service.send});
    const right = await shared.open({send: other.send});

    // Both dig at the same moment.
    await Promise.all([1, 2, 3, 4, 5, 6].flatMap(n => [left.queue.enqueue(digAt(n)), right.queue.enqueue(digAt(n + 100))]));
    await until(() => left.queue.unconfirmed.length === 12 && right.queue.unconfirmed.length === 12, 'both to see all');
    const chain = left.queue.unconfirmed;
    expect(chain.map(edit => edit.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(chain.map(edit => edit.predecessor)).toEqual([
      {kind: 'revision', revision: START},
      ...chain.slice(0, 11).map(edit => ({kind: 'edit' as const, editId: edit.editId})),
    ]);

    await until(() => service.sent.length === 8, 'the first eight');
    await quiet();
    expect(service.sent.length).toBe(8);
    expect(other.sent).toEqual([]);

    service.sent[0]!.answer(applied(1));
    service.sent[1]!.answer({status: 'rejected', reason: 'no'});
    await until(() => left.settled.length === 12 && right.settled.length === 12, 'both to be told');
    expect(right.settled).toEqual(left.settled);
    expect(right.queue.unconfirmed).toEqual([]);
  });

  test('when the sending tab dies, the other sends what it left, under the same ids', async () => {
    const shared = browser();
    const service = new HandService();
    const other = new HandService();
    const left = await shared.open({send: service.send});
    const right = await shared.open({send: other.send});
    await digAll(left, 1, 2);
    await right.queue.enqueue(digAt(3));
    await service.request(3);
    expect(other.sent).toEqual([]);

    left.queue.close();
    await other.request(3);
    expect(other.sent.map(sent => sent.edit)).toEqual(service.sent.map(sent => sent.edit));
  });

  test('without locks both send, and each edit is still reported once in each tab', async () => {
    const shared = browser();
    const lockless: EditTabs = {
      join: onMessage => ({...shared.tabs.join(onMessage), lead: (_name, onLead) => onLead()}),
    };
    const service = new HandService();
    const other = new HandService();
    const left = await shared.open({send: service.send, tabs: lockless});
    const right = await shared.open({send: other.send, tabs: lockless});
    await digAll(left, 1, 2);
    const twice = [await service.request(1), await other.request(1)];
    for (const request of twice) request.answer(applied(1));
    await until(() => left.settled.length > 0 && right.settled.length > 0, 'both to be told');
    await quiet();
    expect(settledDigs(left)).toEqual([1]);
    expect(settledDigs(right)).toEqual([1]);
    expect(waitingDigs(left)).toEqual([2]);
    expect(waitingDigs(right)).toEqual([2]);
  });
});
