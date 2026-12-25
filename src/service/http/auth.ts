// The `/auth/` endpoints: sign-in, sign-out, and which logins an account has.
//
//   GET  /auth/session         who is signed in, or 401
//   GET  /auth/login           sends the browser to the issuer; ?returnTo= says where to come back to
//   POST /auth/login           the same for someone with an invitation, answering {redirect}
//   GET  /auth/callback        where the issuer sends the browser back to
//   POST /auth/logout          ends the session
//   GET  /auth/logins          the logins of the account
//   POST /auth/logins/remove   removes one, unless it is the last
//   POST /auth/link            starts linking another login, answering {redirect}
//   GET  /auth/link            what the user is asked to confirm
//   POST /auth/link/confirm    links the login or merges the accounts
//   POST /auth/link/cancel     forgets it
//
// An invitation code arrives in a body and never in an address, because addresses are logged and
// kept in histories. The steps themselves are in auth/sign-in.ts and auth/linking.ts.
import {HEADERS, PROTOCOL_VERSION} from '@planet/protocol';
import {confirmLink, linkOffer, removeLogin} from '../auth/linking.ts';
import {IssuerUnavailableError, LoginRefusedError} from '../auth/oidc.ts';
import type {LoginAttempt} from '../auth/attempts.ts';
import {DEFAULT_SESSION_ABSOLUTE_MS, type Session} from '../auth/sessions.ts';
import {DEVELOPMENT_CALLER, type Caller, type SignIn} from '../auth/sign-in.ts';
import {
  badRequest,
  forbidden,
  jsonError,
  methodNotAllowed,
  NO_STORE,
  notFound,
  signInRequired,
  type ServiceContext,
} from './context.ts';
import {
  ATTEMPT_COOKIE,
  attemptCookie,
  clearedAttemptCookie,
  clearedSessionCookie,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
} from './cookies.ts';

const MAX_INVITATION_LENGTH = 256;

/** Who a request comes from, or null when nobody is signed in. */
export function identify(request: Request, signIn: SignIn | null): Caller | null {
  if (signIn === null) return DEVELOPMENT_CALLER;
  const id = readCookie(request, SESSION_COOKIE);
  const session = id === null ? null : signIn.sessions.find(id);
  return session === null ? null : {user: {id: session.userId}, session};
}

function answer(body: Record<string, unknown>, cookies: readonly string[] = [], status = 200): Response {
  const headers = new Headers({...NO_STORE, [HEADERS.protocolVersion]: PROTOCOL_VERSION});
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return Response.json({protocolVersion: PROTOCOL_VERSION, ...body}, {status, headers});
}

/** Sends the browser on. The address it leaves holds the issuer's code, so no page is told of it. */
function redirect(location: string, cookies: readonly string[]): Response {
  const headers = new Headers({...NO_STORE, location, 'referrer-policy': 'no-referrer'});
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, {status: 303, headers});
}

function cookieFor(attempt: LoginAttempt): string {
  return attemptCookie(attempt.id, attempt.expiresAt - Date.now());
}

/** The JSON object in the body; an empty body is an empty object, and anything else is null. */
async function readObject(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text === '') return {};
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function handleAuth(
  request: Request,
  context: ServiceContext,
  address: string | null,
): Promise<Response> {
  const {pathname, search} = new URL(request.url);
  const {signIn} = context;
  const post = request.method === 'POST';
  const get = request.method === 'GET';

  if (pathname === '/auth/session') {
    if (!get) return methodNotAllowed('GET');
    const caller = identify(request, signIn);
    return caller === null ? signInRequired() : answer({userId: caller.user.id});
  }
  // The development user has no logins, no session to end and nowhere to sign in.
  if (signIn === null) return notFound();

  try {
    switch (pathname) {
      case '/auth/login':
        if (get || post) context.loginLimits.start(address);
        if (get) return await login(request, signIn);
        return post ? await loginWithInvitation(request, signIn) : methodNotAllowed('GET, POST');
      case '/auth/callback':
        return get ? await callback(request, search, signIn) : methodNotAllowed('GET');
      case '/auth/logout':
        return post ? logout(request, signIn) : methodNotAllowed('POST');
    }

    const allowed = SESSION_ROUTES[pathname];
    if (allowed === undefined) return notFound();
    const handler = allowed[request.method];
    if (handler === undefined) return methodNotAllowed(Object.keys(allowed).join(', '));
    const session = identify(request, signIn)?.session ?? null;
    if (session === null) return signInRequired();
    // A link starts an attempt as well, and all attempts share one bounded store.
    if (handler === startLink) context.loginLimits.start(address);
    return await handler(request, signIn, session);
  } catch (error) {
    if (error instanceof IssuerUnavailableError) return jsonError(error.message, 503);
    throw error;
  }
}

type SessionHandler = (request: Request, signIn: SignIn, session: Session) => Promise<Response> | Response;

/** The endpoints that need a session, by path and method. */
const SESSION_ROUTES: Readonly<Record<string, Readonly<Record<string, SessionHandler>>>> = {
  '/auth/logins': {GET: listLogins},
  '/auth/logins/remove': {POST: removeOneLogin},
  '/auth/link': {GET: showLink, POST: startLink},
  '/auth/link/confirm': {POST: confirmOneLink},
  '/auth/link/cancel': {POST: cancelLink},
};

async function login(request: Request, signIn: SignIn): Promise<Response> {
  const started = await signIn.startSignIn({
    returnTo: new URL(request.url).searchParams.get('returnTo'),
    invitation: null,
    current: identify(request, signIn)?.session ?? null,
  });
  return redirect(started.redirect, [cookieFor(started.attempt)]);
}

async function loginWithInvitation(request: Request, signIn: SignIn): Promise<Response> {
  const body = await readObject(request);
  if (body === null) return badRequest('the body must be a JSON object');
  const {invitation = null, returnTo} = body;
  if (invitation !== null && (typeof invitation !== 'string' || invitation.length > MAX_INVITATION_LENGTH)) {
    return badRequest('invitation must be a code');
  }
  const started = await signIn.startSignIn({
    returnTo,
    // Codes are copied and pasted, and the space that comes along is not part of one.
    invitation: invitation === null ? null : invitation.trim(),
    current: identify(request, signIn)?.session ?? null,
  });
  return answer({redirect: started.redirect}, [cookieFor(started.attempt)]);
}

async function callback(request: Request, search: string, signIn: SignIn): Promise<Response> {
  try {
    const result = await signIn.finish(readCookie(request, ATTEMPT_COOKIE), search);
    switch (result.kind) {
      case 'signed-in':
        return redirect(result.returnTo, [
          sessionCookie(result.sessionId, signIn.sessionAbsoluteMs ?? DEFAULT_SESSION_ABSOLUTE_MS),
          clearedAttemptCookie(),
        ]);
      case 'link-pending':
        // The attempt's cookie stays: the confirmation is about this attempt.
        return redirect(result.returnTo, []);
      case 'needs-invitation':
        return forbidden('there is no account for this login, and creating one needs an unused invitation');
      case 'unknown-attempt':
        return badRequest('this sign-in was not started here, has expired or was already completed; sign in again');
    }
  } catch (error) {
    if (!(error instanceof LoginRefusedError)) throw error;
    console.error(error.message);
    return badRequest('the sign-in could not be verified; sign in again');
  }
}

function logout(request: Request, signIn: SignIn): Response {
  const session = identify(request, signIn)?.session ?? null;
  if (session !== null) signIn.sessions.end(session.key);
  return answer({}, [clearedSessionCookie(), clearedAttemptCookie()]);
}

function listLogins(_request: Request, signIn: SignIn, session: Session): Response {
  const logins = signIn.accounts
    .loginsOf(session.userId)
    .map(({issuer, subject, connector, linkedAt}) => ({issuer, subject, connector, linkedAt}));
  return answer({logins});
}

async function removeOneLogin(request: Request, signIn: SignIn, session: Session): Promise<Response> {
  if (!signIn.isRecent(session)) return forbidden('sign in again before changing logins');
  const {issuer, subject} = (await readObject(request)) ?? {};
  if (typeof issuer !== 'string' || typeof subject !== 'string') return badRequest('issuer and subject name a login');
  switch (removeLogin(session.userId, {issuer, subject}, signIn.accounts)) {
    case 'unknown':
      return notFound();
    case 'last-login':
      return jsonError('the last login of an account cannot be removed', 409);
    case 'done':
      // A session that began with the removed login must not outlive it, and none says which did.
      signIn.sessions.endAll(session.userId, session.key);
      return answer({});
  }
}

async function startLink(request: Request, signIn: SignIn, session: Session): Promise<Response> {
  if (!signIn.isRecent(session)) return forbidden('sign in again before linking another login');
  const body = await readObject(request);
  if (body === null) return badRequest('the body must be a JSON object');
  const started = await signIn.startLink(session, body['returnTo']);
  return answer({redirect: started.redirect}, [cookieFor(started.attempt)]);
}

function showLink(request: Request, signIn: SignIn, session: Session): Response {
  const pending = signIn.pendingLink(readCookie(request, ATTEMPT_COOKIE), session);
  if (pending === null) return notFound();
  return answer({...linkOffer(session.userId, pending.login, signIn.linking)});
}

async function confirmOneLink(request: Request, signIn: SignIn, session: Session): Promise<Response> {
  const {action, offer} = (await readObject(request)) ?? {};
  // Reading the body took time, in which the session may have ended.
  if (identify(request, signIn)?.session?.key !== session.key) return signInRequired();
  const pending = signIn.pendingLink(readCookie(request, ATTEMPT_COOKIE), session);
  if (pending === null) return notFound();
  const result = confirmLink(session.userId, pending.login, {action, offer}, signIn.linking);
  if (result === 'changed') return jsonError('this is not what was offered; look at the offer again', 409);
  signIn.attempts.delete(pending.attempt.id);
  if (result === 'nothing-to-do') return jsonError('this login is linked to the account already', 409);
  return answer({userId: session.userId}, [clearedAttemptCookie()]);
}

function cancelLink(request: Request, signIn: SignIn, session: Session): Response {
  const pending = signIn.pendingLink(readCookie(request, ATTEMPT_COOKIE), session);
  if (pending !== null) signIn.attempts.delete(pending.attempt.id);
  return answer({}, [clearedAttemptCookie()]);
}
