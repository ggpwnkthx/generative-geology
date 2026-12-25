// An OpenID Connect issuer for tests, on loopback, that signs real tokens.
//
// It behaves as Dex is configured to: one confidential client with an exact redirect address, PKCE
// required, codes that work once. Whoever is "at the provider" is chosen by the test, and a test can
// change a token before it is signed, or sign it with a key nobody published.
import {createHash} from 'node:crypto';

export const CLIENT_ID = 'planet-service';
export const CLIENT_SECRET = 'fake-client-secret-that-must-not-be-logged';

export type Person = {readonly subject: string; readonly connector: string; readonly email?: string};

export type Forgery = {
  readonly claims?: (claims: Record<string, unknown>) => Record<string, unknown>;
  /** Sign with a key that is not in the published set, under the published key's id. */
  readonly foreignKey?: boolean;
  /** Send the token with an `alg` of `none` and no signature. */
  readonly unsigned?: boolean;
};

type Grant = {person: Person; nonce: string; challenge: string; redirectUri: string};

const RSA = {name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'};
const makeKey = (): Promise<CryptoKeyPair> => crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
// Making a key takes a while, and no test needs one of its own.
const published = makeKey();
const foreign = makeKey();

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

export class FakeIssuer {
  readonly #server: ReturnType<typeof Bun.serve>;
  readonly #grants = new Map<string, Grant>();
  /** Every token and code handed out, which no log may contain. */
  readonly secrets: string[] = [CLIENT_SECRET];
  /** The scopes the last sign-in asked for. */
  scope = '';
  forgery: Forgery = {};
  /** Awaited before a token is answered, so a test can make two exchanges overlap. */
  beforeToken: () => Promise<void> = () => Promise.resolve();

  constructor() {
    this.#server = Bun.serve({hostname: '127.0.0.1', port: 0, fetch: request => this.#answer(request)});
  }

  get url(): string {
    return `http://127.0.0.1:${this.#server.port}`;
  }

  async stop(): Promise<void> {
    await this.#server.stop(true);
  }

  /** What the provider's page does once the person has signed in: the address to go back to. */
  authorize(authorizationUrl: string, person: Person): string {
    const {origin, pathname, searchParams} = new URL(authorizationUrl);
    if (origin !== this.url || pathname !== '/authorize') throw new Error(`not an authorization: ${authorizationUrl}`);
    const get = (name: string): string => searchParams.get(name) ?? '';
    if (get('client_id') !== CLIENT_ID || get('response_type') !== 'code') throw new Error('not this client');
    if (get('code_challenge_method') !== 'S256' || get('code_challenge') === '') throw new Error('no PKCE');
    if (get('state') === '' || get('nonce') === '') throw new Error('no state or nonce');
    this.scope = get('scope');
    const code = crypto.randomUUID();
    this.secrets.push(code);
    this.#grants.set(code, {
      person,
      nonce: get('nonce'),
      challenge: get('code_challenge'),
      redirectUri: get('redirect_uri'),
    });
    const back = new URL(get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', get('state'));
    return back.href;
  }

  async #answer(request: Request): Promise<Response> {
    const {pathname} = new URL(request.url);
    if (pathname === '/.well-known/openid-configuration') {
      return Response.json({
        issuer: this.url,
        authorization_endpoint: `${this.url}/authorize`,
        token_endpoint: `${this.url}/token`,
        jwks_uri: `${this.url}/keys`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (pathname === '/keys') {
      const key = await crypto.subtle.exportKey('jwk', (await published).publicKey);
      return Response.json({keys: [{...key, kid: 'key-1', use: 'sig', alg: 'RS256'}]});
    }
    if (pathname === '/token' && request.method === 'POST') return this.#token(request);
    return new Response(null, {status: 404});
  }

  async #token(request: Request): Promise<Response> {
    const form = new URLSearchParams(await request.text());
    const code = form.get('code') ?? '';
    const grant = this.#grants.get(code);
    this.#grants.delete(code);
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    if (
      grant === undefined ||
      form.get('client_id') !== CLIENT_ID ||
      form.get('client_secret') !== CLIENT_SECRET ||
      form.get('redirect_uri') !== grant.redirectUri ||
      challenge !== grant.challenge
    ) {
      return Response.json({error: 'invalid_grant'}, {status: 400});
    }
    await this.beforeToken();
    const idToken = await this.#sign(grant);
    const accessToken = crypto.randomUUID();
    this.secrets.push(idToken, accessToken);
    return Response.json({access_token: accessToken, token_type: 'bearer', expires_in: 3600, id_token: idToken});
  }

  async #sign({person, nonce}: Grant): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      iss: this.url,
      aud: CLIENT_ID,
      sub: person.subject,
      iat: now,
      exp: now + 3600,
      nonce,
      federated_claims: {connector_id: person.connector, user_id: person.subject},
      ...(person.email === undefined ? {} : {email: person.email, email_verified: true}),
    };
    const {claims: change, foreignKey, unsigned} = this.forgery;
    const header = {alg: unsigned === true ? 'none' : 'RS256', kid: 'key-1'};
    const content = `${encode(header)}.${encode(change === undefined ? claims : change(claims))}`;
    if (unsigned === true) return `${content}.`;
    const {privateKey} = await (foreignKey === true ? foreign : published);
    const signature = await crypto.subtle.sign(RSA.name, privateKey, new TextEncoder().encode(content));
    return `${content}.${Buffer.from(signature).toString('base64url')}`;
  }
}
