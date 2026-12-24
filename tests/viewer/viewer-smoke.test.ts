import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {DEV_SEED, normalizeSeed} from '@planet/core';
import {describePlaceholderPlanet} from '../../src/viewer/src/placeholder-planet.ts';

const VIEWER_DIR = resolve(import.meta.dir, '../../src/viewer');

describe('viewer smoke', () => {
  test('the placeholder planet is a function of the fixed seed', () => {
    const planet = describePlaceholderPlanet(DEV_SEED);
    expect(planet.seed).toBe(DEV_SEED);
    expect(planet.seedBytes).toBe(normalizeSeed(DEV_SEED).length);
    expect(describePlaceholderPlanet(DEV_SEED)).toEqual(planet);
  });

  test('different seeds give different planets', () => {
    const colors = new Set(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(seed => describePlaceholderPlanet(seed).color),
    );
    expect(colors.size).toBe(8);
  });

  test('the colour is a mid-tone, so the sphere is visible against the dark background', () => {
    for (const channel of [0, 8, 16]) {
      const value = (describePlaceholderPlanet(DEV_SEED).color >> channel) & 0xff;
      expect(value).toBeGreaterThanOrEqual(0x60);
      expect(value).toBeLessThanOrEqual(0x9f);
    }
  });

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
    expect(main).not.toContain('normalizeSeed');
    expect(main).not.toContain('generation-trial');
    expect(main).not.toContain('generators');
  });
});
