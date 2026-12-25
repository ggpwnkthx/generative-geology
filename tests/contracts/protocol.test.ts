// The wire protocol: canonical text forms, and parsers that refuse everything else.
//
// The protocol is the contract between the service and the client, so both directions are tested
// here: a key has exactly one spelling, and a message that is not exactly the documented shape is
// refused rather than half-understood.
import {describe, expect, test} from 'bun:test';
import type {BrickId, PatchId, Product} from '@planet/core';
import {
  compareRevisions,
  decodeBase64,
  EDIT_SCHEMA_VERSION,
  EDIT_SCHEMAS,
  encodeBase64,
  formatBrickBox,
  formatEventMessage,
  formatProductKey,
  formatRevision,
  identityOf,
  identityText,
  formatServerTiming,
  INITIAL_REVISION,
  isId,
  isRevision,
  newerRevision,
  parseBrickBox,
  parseBrickId,
  parseCavitiesResponse,
  parseCreateWorldRequest,
  parseEditIdentity,
  parseEditRequest,
  parseEditResponse,
  parseEventMessage,
  parseIdentityText,
  parseOperation,
  parseProductIdentity,
  parseProductKey,
  parseRefText,
  parseRevision,
  parseServerTiming,
  parseWorldResponse,
  planetKey,
  productRef,
  PROTOCOL_VERSION,
  refOf,
  refText,
  revisionEquals,
  sameIdentity,
  sameRef,
  worldKey,
  type CreateWorldRequest,
  type EditRequest,
  type EditResponse,
  type EventMessage,
  type ProductRef,
  type WorldResponse,
  unknownEditVersion,
} from '@planet/protocol';
import {MADE_UP_VERSION, readMadeUp, toMadeUp} from '../fixtures/edit-schema.ts';

const PLANET = 'a'.repeat(64);
const PATCH: ProductRef = {type: 'patch', id: {face: 2, level: 3, x: 4, y: 5}, channels: ['height', 'material']};
const BRICK: ProductRef = {type: 'brick', id: {level: 0, i: -3, j: 4, k: -5}, channels: ['material', 'density']};

describe('product references', () => {
  test('round-trip through their text form', () => {
    for (const ref of [PATCH, BRICK]) {
      expect(parseRefText(refText(ref))).toEqual(ref);
    }
    expect(refText(PATCH)).toBe('patch:2.3.4.5:height+material');
    expect(refText(BRICK)).toBe('brick:0.-3.4.-5:material+density');
  });

  test('only canonical text parses', () => {
    const accepted = [
      'patch:2.3.4.5:height+material',
      'patch:0.0.0.0:height',
      'brick:0.-3.4.-5:material+density',
      'brick:0.2147483647.-2147483648.0:density',
      'features:2.3.4.5:features',
    ];
    for (const text of accepted) {
      const ref = parseRefText(text);
      expect(ref).not.toBeNull();
      expect(refText(ref!)).toBe(text);
    }
    const refused = [
      'patch:2.3.4.5:material+height', // channels out of canonical order
      'patch:02.3.4.5:height', // leading zero
      'patch:2.3.4:height', // a field missing
      'patch:2.3.4.5.6:height', // a field too many
      'patch:2.3.4.5:', // no channels
      'patch:2.3.4.5:height+height', // duplicate channel
      'patch:2.3.4.5:density', // a channel this type does not have
      'brick:0.-0.4.-5:material', // negative zero
      'brick:0.2147483648.0.0:material', // outside the field range
      'patch:-1.3.4.5:height', // an unsigned field with a sign
      'patch:2.3.4.5:height+unknown',
      'features:2.3.4.5:height', // a feature set has one channel of its own
      'patch:2.3.4.5:features',
      'features:2.-3.4.5:features',
      'quux:2.3.4.5:height',
      'patch:2.3.4.5',
      '',
    ];
    for (const text of refused) {
      expect(parseRefText(text)).toBeNull();
    }
  });

  test('a reference taken from a product is canonical whatever order its channels arrive in', () => {
    const product: Product = {
      type: 'patch',
      id: {face: 0, level: 1, x: 0, y: 1},
      channels: ['material', 'height'],
      quads: 1,
      height: Float64Array.of(1, 2, 3, 4),
      coarserEdges: {
        e: Float64Array.of(2, 4),
        n: Float64Array.of(3, 4),
        w: Float64Array.of(1, 3),
        s: Float64Array.of(1, 2),
      },
      material: Uint8Array.of(1, 2, 3, 4),
    };
    expect(refText(productRef(product))).toBe('patch:0.1.0.1:height+material');
    expect(() => productRef({...product, channels: ['density']})).toThrow(/channel list/);
  });

  test('an identity names a product without its channels', () => {
    expect(identityOf(PATCH)).toEqual({type: 'patch', id: PATCH.id});
    expect(identityText(identityOf(PATCH))).toBe('patch:2.3.4.5');
    expect(parseIdentityText('patch:2.3.4.5')).toEqual({type: 'patch', id: {face: 2, level: 3, x: 4, y: 5}});
    expect(parseIdentityText('brick:0.-3.4.-5')).toEqual({type: 'brick', id: {level: 0, i: -3, j: 4, k: -5}});
    for (const text of ['', 'patch', 'patch:2.3.4', 'patch:2.3.4.5.6', 'patch:02.3.4.5', 'quux:1.2.3.4', 'patch:2.3.4.5:height']) {
      expect(parseIdentityText(text)).toBeNull();
    }
    expect(parseProductIdentity({type: 'patch', id: {face: 2, level: 3, x: 4, y: 5}})).toEqual({
      type: 'patch',
      id: {face: 2, level: 3, x: 4, y: 5},
    });
    expect(parseProductIdentity({type: 'brick', id: {level: 0, i: -1, j: 2, k: 3}})).toEqual({
      type: 'brick',
      id: {level: 0, i: -1, j: 2, k: 3},
    });
    for (const value of [
      null,
      'patch:2.3.4.5',
      {type: 'patch'},
      {type: 'patch', id: null},
      {type: 'patch', id: {face: -1, level: 0, x: 0, y: 0}},
      {type: 'brick', id: {level: 0, i: 1.5, j: 0, k: 0}},
      {type: 'quux', id: {}},
    ]) {
      expect(parseProductIdentity(value)).toBeNull();
    }
    expect(sameIdentity(identityOf(PATCH), {type: 'patch', id: PATCH.id})).toBe(true);
    expect(sameIdentity(identityOf(PATCH), identityOf(BRICK))).toBe(false);
    // A client builds the key it needs from the identity and its own channel list.
    expect(refText(refOf(identityOf(PATCH), ['material', 'height']))).toBe('patch:2.3.4.5:height+material');
    expect(() => refOf(identityOf(PATCH), ['density'])).toThrow(/not a valid subset/);
  });

  test('a feature set is named like the patch over it, and is another product', () => {
    const ref = parseRefText('features:2.3.4.5:features')!;
    expect(ref).toEqual({type: 'features', id: PATCH.id, channels: ['features']});
    expect(identityText(identityOf(ref))).toBe('features:2.3.4.5');
    expect(parseIdentityText('features:2.3.4.5')).toEqual({type: 'features', id: PATCH.id});
    expect(parseProductIdentity({type: 'features', id: PATCH.id})).toEqual({type: 'features', id: PATCH.id});
    expect(parseProductIdentity({type: 'features', id: {level: 0, i: 1, j: 2, k: 3}})).toBeNull();
    expect(sameIdentity(identityOf(ref), identityOf(PATCH))).toBe(false);
    const key = formatProductKey(planetKey(PLANET, ref));
    expect(parseProductKey(key)).toEqual({scope: 'planet', planetId: PLANET, ref});
    expect(productRef({type: 'features', id: PATCH.id, channels: ['features'], features: []})).toEqual(ref);
  });

  test('two references are the same when they name the same product', () => {
    expect(sameRef(PATCH, {...PATCH, channels: ['material', 'height']})).toBe(true);
    expect(sameRef(PATCH, {...PATCH, id: {face: 2, level: 3, x: 4, y: 6}})).toBe(false);
    expect(sameRef(PATCH, BRICK)).toBe(false);
  });
});

describe('product keys', () => {
  test('a planet key and a world key carry distinct prefixes', () => {
    const planet = formatProductKey(planetKey(PLANET, PATCH));
    const world = formatProductKey(worldKey('world-1', PATCH, {epoch: 0, sequence: 7}));
    expect(planet).toBe(`p:${PLANET}:patch:2.3.4.5:height+material`);
    expect(world).toBe('w:world-1:patch:2.3.4.5:height+material:0.7');
    expect(parseProductKey(planet)).toEqual({scope: 'planet', planetId: PLANET, ref: PATCH});
    expect(parseProductKey(world)).toEqual({scope: 'world', worldId: 'world-1', ref: PATCH, revision: {epoch: 0, sequence: 7}});
    // A key of one scope never parses as the other.
    expect(parseProductKey(planet)?.scope).toBe('planet');
    expect(parseProductKey(world)?.scope).toBe('world');
  });

  test('every accepted key re-formats to the text it came from', () => {
    const keys = [
      planetKey(PLANET, PATCH),
      planetKey(PLANET, BRICK),
      worldKey('w', BRICK, INITIAL_REVISION),
      worldKey('a_b-c', PATCH, {epoch: 12, sequence: 4294967295}),
    ];
    for (const key of keys) {
      const text = formatProductKey(key);
      expect(parseProductKey(text)).toEqual(key);
      expect(formatProductKey(parseProductKey(text)!)).toBe(text);
    }
  });

  test('refuses anything that is not a canonical key', () => {
    const refused = [
      '',
      'p',
      `q:${PLANET}:patch:2.3.4.5:height`,
      `p:${PLANET}:patch:2.3.4.5`,
      `p:${PLANET}:patch:2.3.4.5:height:0.1`, // a planet key with a revision
      `p:${'A'.repeat(64)}:patch:2.3.4.5:height`, // uppercase hexadecimal
      `p:${'a'.repeat(63)}:patch:2.3.4.5:height`,
      'w:world 1:patch:2.3.4.5:height:0.1', // a space in a world id
      'w::patch:2.3.4.5:height:0.1',
      'w:world-1:patch:2.3.4.5:height', // a world key without a revision
      'w:world-1:patch:2.3.4.5:height:0', // a revision that is not <epoch>.<sequence>
      'w:world-1:patch:2.3.4.5:height:01.1',
      'w:world-1:patch:2.3.4.5:height:0.1.2',
      `p:${PLANET}:patch:2.3.4.5:height `,
    ];
    for (const text of refused) {
      expect(parseProductKey(text)).toBeNull();
    }
  });

  test('the two builders refuse identifiers they cannot key', () => {
    expect(() => planetKey('not-a-hash', PATCH)).toThrow(/64 lowercase hexadecimal/);
    expect(() => worldKey('has a space', PATCH, INITIAL_REVISION)).toThrow(/identifier/);
  });
});

describe('revisions', () => {
  test('compare by epoch first, then by sequence', () => {
    expect(compareRevisions({epoch: 0, sequence: 5}, {epoch: 1, sequence: 0})).toBeLessThan(0);
    expect(compareRevisions({epoch: 1, sequence: 0}, {epoch: 0, sequence: 999})).toBeGreaterThan(0);
    expect(compareRevisions({epoch: 2, sequence: 3}, {epoch: 2, sequence: 3})).toBe(0);
    expect(compareRevisions({epoch: 2, sequence: 3}, {epoch: 2, sequence: 4})).toBeLessThan(0);
    expect(revisionEquals({epoch: 1, sequence: 1}, {epoch: 1, sequence: 1})).toBe(true);
    expect(newerRevision({epoch: 0, sequence: 9}, {epoch: 1, sequence: 0})).toEqual({epoch: 1, sequence: 0});
    expect(newerRevision({epoch: 1, sequence: 2}, {epoch: 1, sequence: 1})).toEqual({epoch: 1, sequence: 2});
  });

  test('have one text form', () => {
    expect(formatRevision(INITIAL_REVISION)).toBe('0.0');
    expect(parseRevision('0.0')).toEqual(INITIAL_REVISION);
    expect(parseRevision('12.4294967295')).toEqual({epoch: 12, sequence: 4294967295});
    for (const text of ['', '0', '0.', '.0', '0.0.0', '01.0', '0.01', '-1.0', '0.-1', '0.4294967296', '0.1 ', ' 0.1']) {
      expect(parseRevision(text)).toBeNull();
    }
  });

  test('are validated as objects', () => {
    expect(isRevision({epoch: 0, sequence: 0})).toBe(true);
    expect(isRevision({epoch: 1, sequence: 4294967295})).toBe(true);
    for (const value of [
      null,
      undefined,
      0,
      '0.0',
      {},
      {epoch: 0},
      {epoch: -1, sequence: 0},
      {epoch: 0, sequence: 1.5},
      {epoch: 0, sequence: 4294967296},
      {epoch: Number.NaN, sequence: 0},
    ]) {
      expect(isRevision(value)).toBe(false);
    }
  });
});

describe('base64', () => {
  test('round-trips every length', () => {
    for (let length = 0; length <= 32; length++) {
      const bytes = Uint8Array.from({length}, (_unused, index) => (index * 37 + length) & 0xff);
      const text = encodeBase64(bytes);
      expect(decodeBase64(text)).toEqual(bytes);
      expect(text).toBe(Buffer.from(bytes).toString('base64'));
    }
  });

  test('refuses text that is not canonical base64', () => {
    const refused = ['A', 'AB', 'ABC', 'AB=C', 'A===', '=AAA', 'AA=A', 'AB!D', 'AB D', 'AAB=', 'AAAA=', 'AA==A'];
    for (const text of refused) {
      expect(decodeBase64(text)).toBeNull();
    }
    // A one-byte input has exactly one spelling: the bits the padding discards must be zero.
    expect(decodeBase64('AA==')).toEqual(Uint8Array.of(0));
    expect(decodeBase64('AB==')).toBeNull();
  });
});

describe('edit requests', () => {
  const dig: EditRequest = {
    protocolVersion: PROTOCOL_VERSION,
    worldId: 'world-1',
    editId: 'edit-1',
    predecessor: {kind: 'revision', revision: INITIAL_REVISION},
    schemaVersion: EDIT_SCHEMA_VERSION,
    operation: {kind: 'dig', centre: {x: 6_371_000.25, y: -2, z: 0}, radiusMeters: 2.5},
  };

  test('parse a dig, in metres', () => {
    expect(parseEditRequest(dig)).toEqual({ok: true, value: dig});
    // What the sender added is not passed on.
    expect(parseOperation({...dig.operation, note: 'x'})).toEqual({ok: true, value: dig.operation});
  });

  test('refuse an unknown protocol version and an unknown schema version', () => {
    const otherProtocol = parseEditRequest({...dig, protocolVersion: '2'});
    expect(otherProtocol.ok).toBe(false);
    expect(otherProtocol.ok === false && otherProtocol.error).toMatch(/unsupported protocol version/);

    // Version 1 was the placeholder's, whose worlds are gone.
    for (const schemaVersion of [0, 1, 3, '2', null, undefined]) {
      const result = parseEditRequest({...dig, schemaVersion});
      expect(result.ok).toBe(false);
      expect(result.ok === false && result.error).toMatch(/unsupported edit schema version/);
    }
  });

  test('are named by two ids that are read whatever the version and the rest', () => {
    const named = {ok: true, value: {worldId: 'world-1', editId: 'edit-1'}} as const;
    expect(parseEditIdentity({...dig, protocolVersion: '2', schemaVersion: 9, operation: {kind: 'fill'}})).toEqual(named);
    expect(parseEditIdentity({worldId: 'world-1', editId: 'edit-1'})).toEqual(named);
    for (const body of [null, [], 'edit-1', {...dig, worldId: 'has a space'}, {...dig, editId: 7}]) {
      expect(parseEditIdentity(body).ok, JSON.stringify(body)).toBe(false);
    }
  });

  test('of an unknown version are told apart from those that have none', () => {
    expect(unknownEditVersion(dig)).toBeNull();
    expect(unknownEditVersion({...dig, protocolVersion: '2'})).toMatch(/unsupported protocol version/);
    // A message of another protocol need not have a schema version where this one does.
    expect(unknownEditVersion({...dig, protocolVersion: '2', schemaVersion: undefined})).toMatch(/unsupported protocol version/);
    for (const schemaVersion of [1, 3]) expect(unknownEditVersion({...dig, schemaVersion})).toMatch(/unsupported edit schema version/);
    for (const wrong of [{protocolVersion: undefined}, {protocolVersion: 1}, {schemaVersion: null}, {schemaVersion: '2'}, {schemaVersion: 0}, {schemaVersion: 2.5}]) {
      const body = {...dig, ...wrong};
      expect(unknownEditVersion(body), JSON.stringify(wrong)).toBeNull();
      expect(parseEditRequest(body).ok, JSON.stringify(wrong)).toBe(false);
    }
  });

  test('of every accepted version come out with today’s operation, and keep their own version', () => {
    expect([...EDIT_SCHEMAS.keys()]).toContain(EDIT_SCHEMA_VERSION);
    const schemas = new Map([...EDIT_SCHEMAS, [MADE_UP_VERSION, readMadeUp]]);
    const old = {...dig, schemaVersion: MADE_UP_VERSION, operation: toMadeUp(dig.operation)};
    expect(unknownEditVersion(old, schemas)).toBeNull();
    expect(parseEditRequest(old, schemas)).toEqual({ok: true, value: {...dig, schemaVersion: MADE_UP_VERSION}});
    // Each version is read by its own reader only.
    expect(parseEditRequest({...old, operation: dig.operation}, schemas).ok).toBe(false);
    expect(parseEditRequest({...dig, operation: old.operation}, schemas).ok).toBe(false);
    // Without the entry it is a version like any other that this build does not know.
    expect(unknownEditVersion(old)).toMatch(/unsupported edit schema version/);
  });

  test('refuse malformed identifiers, predecessors and operations', () => {
    const cases: [string, unknown][] = [
      ['worldId', {...dig, worldId: 'has a space'}],
      ['editId', {...dig, editId: ''}],
      ['predecessor', {...dig, predecessor: {kind: 'edit'}}],
      ['predecessor', {...dig, predecessor: {kind: 'revision', revision: {epoch: -1, sequence: 0}}}],
      ['predecessor', {...dig, predecessor: {kind: 'now'}}],
      ['predecessor', {...dig, predecessor: 'edit-1'}],
      ...[
        {kind: 'dig', brick: {level: 0, i: 1, j: 0, k: 0}, reach: 1},
        {kind: 'dig', centre: {x: 1, y: 2, z: 3}},
        {kind: 'dig', centre: {x: 1, y: 2}, radiusMeters: 2},
        {kind: 'dig', centre: [1, 2, 3], radiusMeters: 2},
        {kind: 'dig', centre: {x: 1, y: '2', z: 3}, radiusMeters: 2},
        {kind: 'dig', centre: {x: 1, y: Number.NaN, z: 3}, radiusMeters: 2},
        {kind: 'dig', centre: {x: 1, y: Number.POSITIVE_INFINITY, z: 3}, radiusMeters: 2},
        {kind: 'dig', centre: {x: 1, y: -0, z: 3}, radiusMeters: 2},
        {kind: 'dig', centre: {x: 1, y: 2, z: 3}, radiusMeters: 0},
        {kind: 'dig', centre: {x: 1, y: 2, z: 3}, radiusMeters: -2},
        {kind: 'dig', centre: {x: 1, y: 2, z: 3}, radiusMeters: Number.NaN},
      ].map((operation): [string, unknown] => ['operation', {...dig, operation}]),
      ['operation', {...dig, operation: {kind: 'fill'}}],
      ['operation', {...dig, operation: null}],
      ['body', []],
      ['body', null],
      ['body', 'not json'],
    ];
    for (const [label, body] of cases) {
      const result = parseEditRequest(body);
      expect(result.ok, `${label}: ${JSON.stringify(body)}`).toBe(false);
    }
  });

  test('parse a brick id from JSON', () => {
    expect(parseBrickId({level: 0, i: -1, j: 2, k: -3})).toEqual({level: 0, i: -1, j: 2, k: -3});
    expect(parseBrickId({level: 0, i: 1, j: 2})).toBeNull();
    expect(parseBrickId({level: -1, i: 0, j: 0, k: 0})).toBeNull();
    expect(parseBrickId(null)).toBeNull();
    expect(parseBrickId([0, 1, 2, 3])).toBeNull();
  });
});

describe('a list of cavities', () => {
  const answer = {
    protocolVersion: PROTOCOL_VERSION,
    cell: {face: 4, level: 12, x: 5, y: 0},
    bricks: [{level: 0, i: 1, j: -2, k: 3}],
  };

  test('parses, empty or not', () => {
    expect(parseCavitiesResponse(answer)).toEqual({ok: true, value: answer});
    expect(parseCavitiesResponse({...answer, bricks: []}).ok).toBe(true);
  });

  test('is refused when anything is wrong with it', () => {
    for (const body of [
      null,
      [],
      {...answer, protocolVersion: '2'},
      {...answer, cell: '4.12.5.0'},
      {...answer, cell: {face: 4, level: 12, x: 5}},
      {...answer, bricks: undefined},
      {...answer, bricks: [{level: 0, i: 1, j: 2}]},
      {...answer, bricks: [null]},
    ]) {
      expect(parseCavitiesResponse(body).ok, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('edit responses', () => {
  const applied: EditResponse = {
    protocolVersion: PROTOCOL_VERSION,
    worldId: 'world-1',
    editId: 'edit-1',
    schemaVersion: EDIT_SCHEMA_VERSION,
    outcome: {status: 'applied', revision: {epoch: 0, sequence: 1}},
    worldRevision: {epoch: 0, sequence: 1},
    indexChanges: [
      {kind: 'product', identity: {type: 'patch', id: {face: 0, level: 0, x: 0, y: 0}}, revision: {epoch: 0, sequence: 1}},
      {kind: 'brick', brick: {level: 0, i: 1, j: -2, k: 3}, revision: {epoch: 0, sequence: 1}},
    ],
    rebuiltProducts: [
      {key: 'w:world-1:patch:0.0.0.0:height:0.1', contentHash: 'b'.repeat(64), bytes: encodeBase64(Uint8Array.of(1, 2, 3))},
    ],
  };

  test('parse a response with changes and rebuilt products', () => {
    expect(parseEditResponse(applied)).toEqual({ok: true, value: applied});
  });

  test('parse a response about an edit of a version the client does not write', () => {
    // A newer page may have sent it. Nothing in the answer is read by that version.
    const newer = {...applied, schemaVersion: 7};
    expect(parseEditResponse(newer)).toEqual({ok: true, value: newer});
  });

  test('parse the two outcomes that are not an application', () => {
    const retry: EditResponse = {...applied, outcome: {status: 'retry', reason: 'predecessor missing'}};
    const rejected: EditResponse = {
      ...applied,
      outcome: {status: 'rejected', reason: 'predecessor is not the latest edit'},
    };
    expect(parseEditResponse(retry)).toEqual({ok: true, value: retry});
    expect(parseEditResponse(rejected)).toEqual({ok: true, value: rejected});
  });

  test('refuse a response they cannot trust', () => {
    const cases: unknown[] = [
      {...applied, protocolVersion: '2'},
      {...applied, worldId: 'has a space'},
      {...applied, schemaVersion: 0},
      {...applied, schemaVersion: '2'},
      {...applied, outcome: {status: 'applied'}},
      {...applied, outcome: {status: 'maybe'}},
      {...applied, outcome: {status: 'retry'}},
      {...applied, worldRevision: {epoch: 0}},
      {...applied, indexChanges: 'none'},
      {...applied, indexChanges: [{kind: 'product', identity: 'patch:0.0.0.0'}]},
      {...applied, indexChanges: [{kind: 'product', identity: {type: 'patch', id: {face: 0, level: 0, x: 0}}}]},
      {...applied, indexChanges: [{kind: 'product', identity: {type: 'quux', id: {}}}]},
      {...applied, indexChanges: [{kind: 'brick', brick: {level: 0, i: 0, j: 0, k: 0}}]},
      {...applied, rebuiltProducts: [{key: 'w:world-1:patch:0.0.0.0:height:0.1', contentHash: 'short', bytes: 'AQID'}]},
      {...applied, rebuiltProducts: [{key: 'w:world-1:patch:0.0.0.0:height:0.1', contentHash: 'b'.repeat(64), bytes: 'AQI'}]},
      {...applied, rebuiltProducts: [{key: 'nope', contentHash: 'b'.repeat(64), bytes: 'AQID'}]},
      null,
      [],
    ];
    for (const body of cases) {
      expect(parseEditResponse(body).ok, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('the event stream', () => {
  const snapshot: EventMessage = {
    type: 'snapshot',
    protocolVersion: PROTOCOL_VERSION,
    worldId: 'world-1',
    worldRevision: {epoch: 0, sequence: 3},
    index: {
      products: [
        {identity: {type: 'patch', id: {face: 0, level: 0, x: 0, y: 0}}, revision: {epoch: 0, sequence: 3}},
      ],
      bricks: [{brick: {level: 0, i: 1, j: 2, k: 3}, revision: {epoch: 0, sequence: 3}}],
    },
    jobs: [{key: 'w:world-1:patch:0.0.0.0:height:0.3', state: 'running', interest: 2}],
  };
  const revision: EventMessage = {
    type: 'revision',
    protocolVersion: PROTOCOL_VERSION,
    worldId: 'world-1',
    worldRevision: {epoch: 0, sequence: 4},
    changes: [{kind: 'brick', brick: {level: 0, i: 1, j: 2, k: 3}, revision: {epoch: 0, sequence: 4}}],
  };
  const job: EventMessage = {
    type: 'job',
    protocolVersion: PROTOCOL_VERSION,
    worldId: 'world-1',
    job: {key: 'w:world-1:patch:0.0.0.0:height:0.4', state: 'queued', interest: 1},
  };
  const keepAlive: EventMessage = {type: 'keep-alive', protocolVersion: PROTOCOL_VERSION};

  test('frames and parses every message type', () => {
    for (const message of [snapshot, revision, job, keepAlive]) {
      const framed = formatEventMessage(message);
      expect(framed.endsWith('\n\n')).toBe(true);
      const lines = framed.split('\n');
      expect(lines[0]).toBe(`event: ${message.type}`);
      expect(lines[1]?.startsWith('data: ')).toBe(true);
      const parsedMessage = parseEventMessage(message.type, lines[1]!.slice('data: '.length));
      expect(parsedMessage).toEqual({ok: true, value: message});
    }
  });

  test('refuses an event it does not define', () => {
    expect(parseEventMessage('gossip', '{}').ok).toBe(false);
    expect(parseEventMessage('snapshot', 'not json').ok).toBe(false);
    expect(parseEventMessage('snapshot', '[]').ok).toBe(false);
    expect(parseEventMessage('job', JSON.stringify({...job, type: 'snapshot'})).ok).toBe(false);
    expect(parseEventMessage('job', JSON.stringify({...job, protocolVersion: '2'})).ok).toBe(false);
    expect(parseEventMessage('job', JSON.stringify({...job, worldId: 'has a space'})).ok).toBe(false);
    expect(parseEventMessage('job', JSON.stringify({...job, job: {...job.job, state: 'thinking'}})).ok).toBe(false);
    expect(
      parseEventMessage('snapshot', JSON.stringify({...snapshot, index: {products: ['p:x'], bricks: []}})).ok,
    ).toBe(false);
    expect(
      parseEventMessage('snapshot', JSON.stringify({...snapshot, index: {products: [{identity: 'patch:0.0.0.0'}], bricks: []}})).ok,
    ).toBe(false);
    expect(
      parseEventMessage(
        'snapshot',
        JSON.stringify({
          ...snapshot,
          index: {
            products: [
              {
                identity: {type: 'patch', id: {face: 0, level: 0, x: 0, y: -1}},
                revision: {epoch: 0, sequence: 1},
              },
            ],
            bricks: [],
          },
        }),
      ).ok,
    ).toBe(false);
  });

  test('a brick box has one text form', () => {
    const box = {i0: -2, j0: 0, k0: 3, i1: 4, j1: 5, k1: 9};
    expect(formatBrickBox(box)).toBe('-2.0.3.4.5.9');
    expect(parseBrickBox(formatBrickBox(box))).toEqual(box);
    for (const text of ['', '0.0.0.1.1', '0.0.0.1.1.1.1', '1.0.0.0.1.1', '0.0.0.-1.1.1', 'a.0.0.1.1.1', '0.0.0.1.1.1.1']) {
      expect(parseBrickBox(text)).toBeNull();
    }
  });
});

describe('worlds', () => {
  const world: WorldResponse = {
    protocolVersion: PROTOCOL_VERSION,
    worldId: 'world-1',
    planetId: 'c'.repeat(64),
    profile: 'dev',
    dev: true,
    generatorVersion: '0.1.0',
    seed: encodeBase64(Uint8Array.of(1, 2, 3)),
    worldRevision: INITIAL_REVISION,
    latestEditId: null,
  };

  test('parse a creation request', () => {
    const request: CreateWorldRequest = {protocolVersion: PROTOCOL_VERSION, seed: 'a seed', profile: 'release'};
    expect(parseCreateWorldRequest(request)).toEqual({ok: true, value: request});
    for (const body of [
      {...request, protocolVersion: '2'},
      {...request, profile: 'staging'},
      {...request, profile: 7},
      {...request, seed: 5},
      {...request, seed: 'x'.repeat(4097)},
      null,
      [],
    ]) {
      expect(parseCreateWorldRequest(body).ok, JSON.stringify(body)).toBe(false);
    }
  });

  test('parse a world description', () => {
    expect(parseWorldResponse(world)).toEqual({ok: true, value: world});
    expect(parseWorldResponse({...world, latestEditId: 'edit-1'}).ok).toBe(true);
    for (const body of [
      {...world, protocolVersion: '2'},
      {...world, worldId: 'has a space'},
      {...world, planetId: 'short'},
      {...world, profile: 'release'}, // dev must be true exactly for a dev world
      {...world, dev: 'yes'},
      {...world, generatorVersion: ''},
      {...world, seed: 'not base64!'},
      {...world, worldRevision: {epoch: 0}},
      {...world, latestEditId: 7},
      null,
    ]) {
      expect(parseWorldResponse(body).ok, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('server timing', () => {
  test('round-trips the three measurements', () => {
    const timing = {queueMs: 1.25, generationMs: 12.5, transferMs: 0.125};
    const header = formatServerTiming(timing);
    expect(header).toBe('queue;dur=1.250, generation;dur=12.500, transfer;dur=0.125');
    expect(parseServerTiming(header)).toEqual(timing);
  });

  test('leaves out what the service did not report', () => {
    expect(parseServerTiming('queue;dur=2')).toEqual({queueMs: 2});
    expect(parseServerTiming('generation;dur=oops')).toEqual({});
    expect(parseServerTiming('queue;dur=-1')).toEqual({});
    expect(parseServerTiming('cache;dur=3, transfer;dur=1')).toEqual({transferMs: 1});
    expect(parseServerTiming('')).toEqual({});
  });
});

describe('identifiers', () => {
  test('are a narrow alphabet, so they cannot collide with a key separator', () => {
    expect(isId('world-1')).toBe(true);
    expect(isId('a_b-C9')).toBe(true);
    expect(isId('x'.repeat(64))).toBe(true);
    for (const text of ['', 'x'.repeat(65), 'has a space', 'has:colon', 'has.dot', 'has+plus', 'has/slash', 7, null]) {
      expect(isId(text)).toBe(false);
    }
  });
});

describe('typed fields', () => {
  test('the identity types line up with the encoding', () => {
    const patch: PatchId = {face: 0, level: 1, x: 2, y: 3};
    const brick: BrickId = {level: 0, i: -1, j: 2, k: -3};
    expect(parseRefText(refText({type: 'patch', id: patch, channels: ['height']}))).toEqual({
      type: 'patch',
      id: patch,
      channels: ['height'],
    });
    expect(parseRefText(refText({type: 'brick', id: brick, channels: ['density']}))).toEqual({
      type: 'brick',
      id: brick,
      channels: ['density'],
    });
  });
});
