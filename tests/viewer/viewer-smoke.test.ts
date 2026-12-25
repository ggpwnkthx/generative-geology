import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';

const VIEWER_DIR = resolve(import.meta.dir, '../../src/viewer');

describe('viewer smoke', () => {
  test('the page loads the viewer entry, which reads the seed from the core', () => {
    const html = readFileSync(join(VIEWER_DIR, 'index.html'), 'utf8');
    expect(html).toContain('<script type="module" src="/src/main.ts"></script>');
    const main = readFileSync(join(VIEWER_DIR, 'src/main.ts'), 'utf8');
    expect(main).toContain("from '@planet/core'");
    expect(main).toContain('DEV_SEED');
    expect(main).toContain("from 'three'");
    // The viewer generates nothing: it asks the service through the client and draws what the
    // client verified. No generation path, and no bundle loader, may be reachable from here.
    expect(main).toContain("from '@planet/client'");
    const streaming = readdirSync(join(VIEWER_DIR, 'streaming')).map(name => readFileSync(join(VIEWER_DIR, 'streaming', name), 'utf8'));
    expect(streaming.length).toBeGreaterThan(5);
    for (const source of [main, ...streaming]) {
      for (const generating of ['normalizeSeed', 'generation-trial', 'generators', 'requestPatch', 'requestBrick', 'sampleSurface', 'sampleVolume']) {
        expect(source).not.toContain(generating);
      }
    }
  });
});
