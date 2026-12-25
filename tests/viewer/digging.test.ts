// What the viewer says about digging when its page is out of date.
import {afterEach, expect, test} from 'bun:test';
import {MemoryEditStorage, MemoryTabs, ProductClient} from '@planet/client';
import {PROTOCOL_VERSION} from '@planet/protocol';
import {until} from '../client/edit-queue-pages.ts';
import {deepDig} from '../service/digging.ts';
import {Digger, formatDigs} from '../../src/viewer/streaming/digging.ts';

const cleanUp: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of cleanUp.splice(0).reverse()) await step();
});

test('the overlay says that the page is out of date, and not that a dig was refused', async () => {
  const service = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => Response.json({protocolVersion: PROTOCOL_VERSION, error: 'unsupported edit schema version 2'}, {status: 426}),
  });
  cleanUp.push(() => service.stop(true));
  const baseUrl = `http://127.0.0.1:${service.port}`;
  const client = new ProductClient({baseUrl, worldId: 'world-1'});
  const digger = await Digger.open({baseUrl, client, userId: 'ada', storage: new MemoryEditStorage(), tabs: new MemoryTabs()});
  cleanUp.push(() => digger.close());
  expect(formatDigs(digger.report)).toBe('digs     0 applied · 0 waiting');

  const {centre, radiusMeters} = deepDig(1);
  await digger.dig(centre, radiusMeters);
  await until(() => digger.report.paused !== null, 'the pause');
  expect(digger.report).toMatchObject({applied: 0, refused: null, waiting: 1});
  expect(formatDigs(digger.report)).toBe(
    'digs     0 applied · 1 waiting · this page is out of date: reload it, and the digs that wait are sent',
  );
});
