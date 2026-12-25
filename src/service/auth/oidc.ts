// The OpenID Connect client: the only file that speaks the protocol, through openid-client.
//
// research/04-hosting-and-identity.md, "Sign-in flow": Authorization Code with PKCE, state and
// nonce, redeemed as a confidential client. The library checks the token's issuer, audience, expiry
// and nonce. It does not check the signature unless asked to, because the token comes straight from
// the issuer over TLS; the design wants it checked, so it is asked to.
//
// The tokens end here. Only who signed in leaves this file.
import * as client from 'openid-client';
import type {SignInConfig} from '../config.ts';
import type {VerifiedLogin} from './accounts.ts';

/** `federated:id` makes Dex say which connector a login came through. No email is asked for. */
const SCOPE = 'openid federated:id';
const ISSUER_TIMEOUT_SECONDS = 10;

/** The issuer could not be reached, so nobody can sign in just now. */
export class IssuerUnavailableError extends Error {
  constructor() {
    super('the sign-in service cannot be reached');
    this.name = 'IssuerUnavailableError';
  }
}

/** The issuer or the checks refused this login. The code is the library's and holds no secret. */
export class LoginRefusedError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`the login was refused (${code})`);
    this.name = 'LoginRefusedError';
    this.code = code;
  }
}

/** The secrets of one attempt, which only the service knows. */
export type LoginSecrets = {readonly state: string; readonly nonce: string; readonly codeVerifier: string};

export function newLoginSecrets(): LoginSecrets {
  return {
    state: client.randomState(),
    nonce: client.randomNonce(),
    codeVerifier: client.randomPKCECodeVerifier(),
  };
}

export class OidcClient {
  readonly #config: SignInConfig;
  #issuer: Promise<client.Configuration> | null = null;

  constructor(config: SignInConfig) {
    this.#config = config;
  }

  /** The exact address registered with the issuer. */
  get redirectUri(): string {
    return `${this.#config.publicOrigin}/auth/callback`;
  }

  /** Where to send the browser to sign in. */
  async authorizationUrl(secrets: LoginSecrets): Promise<string> {
    const issuer = await this.#discover();
    const url = client.buildAuthorizationUrl(issuer, {
      redirect_uri: this.redirectUri,
      scope: SCOPE,
      state: secrets.state,
      nonce: secrets.nonce,
      code_challenge: await client.calculatePKCECodeChallenge(secrets.codeVerifier),
      code_challenge_method: 'S256',
    });
    return url.href;
  }

  /** Exchanges the code a callback brought and checks the ID token. */
  async redeem(callbackQuery: string, secrets: LoginSecrets): Promise<VerifiedLogin> {
    const issuer = await this.#discover();
    let claims: client.IDToken | undefined;
    try {
      // The library takes the redirect address from this URL, so it is built from the public origin
      // and not from the request, which names the address behind the proxy.
      const callback = new URL(`${this.redirectUri}${callbackQuery}`);
      const tokens = await client.authorizationCodeGrant(issuer, callback, {
        expectedState: secrets.state,
        expectedNonce: secrets.nonce,
        pkceCodeVerifier: secrets.codeVerifier,
        idTokenExpected: true,
      });
      claims = tokens.claims();
    } catch (error) {
      throw new LoginRefusedError(errorCode(error));
    }
    if (claims === undefined) throw new LoginRefusedError('no-id-token');
    return {issuer: claims.iss, subject: claims.sub, connector: connectorOf(claims['federated_claims'])};
  }

  /**
   * The issuer's published configuration, fetched at the first sign-in and kept.
   *
   * Not at startup: a service that restarts while the issuer is down still has to serve. A failure
   * is not kept, so the next sign-in tries again.
   */
  #discover(): Promise<client.Configuration> {
    if (this.#issuer !== null) return this.#issuer;
    const issuer = new URL(this.#config.issuer);
    const discovery = client
      .discovery(issuer, this.#config.clientId, undefined, client.ClientSecretPost(this.#config.clientSecret), {
        timeout: ISSUER_TIMEOUT_SECONDS,
        execute: [
          client.enableNonRepudiationChecks,
          // The configuration allows a plain-HTTP issuer on the loopback address only.
          ...(issuer.protocol === 'http:' ? [client.allowInsecureRequests] : []),
        ],
      })
      .catch(error => {
        this.#issuer = null;
        console.error(`the OpenID Connect issuer cannot be used (${errorCode(error)})`);
        throw new IssuerUnavailableError();
      });
    this.#issuer = discovery;
    return discovery;
  }
}

/**
 * What may be logged about a failure. The message and the cause can quote the response, so only the
 * library's own code or the kind of error is taken.
 */
function errorCode(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const code = (error as {code?: unknown}).code;
  return typeof code === 'string' ? code : error.name;
}

function connectorOf(federated: unknown): string | null {
  if (typeof federated !== 'object' || federated === null) return null;
  const connector = (federated as Record<string, unknown>)['connector_id'];
  return typeof connector === 'string' ? connector : null;
}
