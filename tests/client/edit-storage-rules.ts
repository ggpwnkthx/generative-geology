// What every edit storage has to do, as one list of checks.
//
// They are plain functions, not tests, because they also run inside a browser page, where the
// IndexedDB they are about exists: see edit-storage-browser.ts.
import type {EditStorage, StoredEdit} from '../../src/client/edits/storage.ts';

function edit(userId: string, worldId: string, position: number, editId = `${userId}-${worldId}-${position}`): StoredEdit {
  return {
    userId,
    worldId,
    editId,
    position,
    predecessor: {kind: 'revision', revision: {epoch: 0, sequence: position}},
    schemaVersion: 2,
    operation: {kind: 'dig', centre: {x: 16 * position, y: -1.5, z: 0}, radiusMeters: 2},
    createdAt: 1_000 + position,
  };
}

function same(actual: unknown, expected: unknown, what: string): void {
  const [is, should] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (is !== should) throw new Error(`${what}: expected ${should}, got ${is}`);
}

const put = (storage: EditStorage, ...edits: StoredEdit[]): Promise<void> =>
  storage.update(edits[0]!.userId, edits[0]!.worldId, () => ({result: undefined, put: edits}));

const read = (storage: EditStorage, userId: string, worldId: string): Promise<readonly StoredEdit[]> =>
  storage.update(userId, worldId, edits => ({result: edits}));

/** Each check gets an empty storage, and a way to open the same one again, as a reload does. */
export const STORAGE_RULES: Record<string, (storage: EditStorage, reopen: () => EditStorage) => Promise<void>> = {
  'keeps edits whole and in order of position, and shows them after a reload': async (storage, reopen) => {
    // Ten follows nine as a number; as text it would come before two.
    const positions = [10, 2, 9, 1];
    for (const position of positions) await put(storage, edit('ada', 'w', position));
    const expected = [1, 2, 9, 10].map(position => edit('ada', 'w', position));
    same(await read(storage, 'ada', 'w'), expected, 'as stored');
    same(await read(reopen(), 'ada', 'w'), expected, 'after a reload');
  },
  'keeps users and worlds apart, whatever their names': async storage => {
    const owners = [['a', 'b'], ['a', 'bb'], ['a', 'c'], ['aa', 'b'], ['A', 'b'], ['a:b', '']] as const;
    for (const [userId, worldId] of owners) await put(storage, edit(userId, worldId, 1));
    for (const [userId, worldId] of owners) {
      same(await read(storage, userId, worldId), [edit(userId, worldId, 1)], `${userId}/${worldId}`);
    }
    same((await storage.list('a')).map(one => one.worldId).sort(), ['b', 'bb', 'c'], 'all worlds of one user');
    same(await storage.list('b'), [], 'a user without edits');
  },
  'removes and replaces in one step': async storage => {
    await put(storage, edit('ada', 'w', 1), edit('ada', 'w', 2), edit('ada', 'w', 3));
    const changed = {...edit('ada', 'w', 1), overtakenAt: {epoch: 0, sequence: 9}};
    await storage.update('ada', 'w', edits => ({result: null, remove: [edits[1]!], put: [changed]}));
    same(await read(storage, 'ada', 'w'), [changed, edit('ada', 'w', 3)], 'after the step');
  },
  'runs steps one after another, also from two tabs': async (storage, reopen) => {
    const tabs = [storage, reopen()];
    const append = (tab: EditStorage): Promise<number> =>
      tab.update('ada', 'w', edits => {
        const position = (edits.at(-1)?.position ?? 0) + 1;
        return {result: position, put: [edit('ada', 'w', position)]};
      });
    const positions = await Promise.all(Array.from({length: 40}, (_, index) => append(tabs[index % 2]!)));
    const expected = Array.from({length: 40}, (_, index) => index + 1);
    same([...positions].sort((a, b) => a - b), expected, 'the positions given out');
    same((await read(storage, 'ada', 'w')).map(one => one.position), expected, 'the positions stored');
  },
  'changes nothing when a step throws': async storage => {
    await put(storage, edit('ada', 'w', 1));
    let message = 'it did not throw';
    await storage
      .update('ada', 'w', () => {
        throw new Error('changed my mind');
      })
      .catch((error: unknown) => (message = (error as Error).message));
    same(message, 'changed my mind', 'the error');
    same(await read(storage, 'ada', 'w'), [edit('ada', 'w', 1)], 'after the failed step');
  },
};
