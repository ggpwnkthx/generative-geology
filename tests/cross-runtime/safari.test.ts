// The WebDriver client against a stub driver.
//
// The Safari leg's risk is the protocol, not the arithmetic: if the client sends the wrong path or
// the wrong body, the leg fails on a macOS runner where nobody can see why. This test pins every
// request the client makes, and pins what it does with an error answer and with a driver that is
// not there.
import {afterEach, describe, expect, test} from 'bun:test';
import {endSession, executeAsync, navigate, startSession, WebDriverError} from './webdriver.ts';

type Recorded = {method: string; path: string; body: unknown};

const recorded: Recorded[] = [];
let server: ReturnType<typeof Bun.serve> | null = null;

function startStub(answers: Record<string, unknown>): string {
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const text = await request.text();
      recorded.push({method: request.method, path: url.pathname, body: text.length === 0 ? undefined : JSON.parse(text)});
      const key = `${request.method} ${url.pathname}`;
      const answer = answers[key];
      if (answer === undefined) {
        return Response.json({value: {error: 'unknown command', message: key}}, {status: 404});
      }
      return Response.json({value: answer});
    },
  });
  return `http://127.0.0.1:${server.port}`;
}

afterEach(async () => {
  recorded.length = 0;
  if (server !== null) {
    await server.stop(true);
    server = null;
  }
});

const ANSWERS: Record<string, unknown> = {
  'POST /session': {sessionId: 'stub-1', capabilities: {browserName: 'safari', browserVersion: '26.4'}},
  'POST /session/stub-1/url': null,
  'POST /session/stub-1/execute/async': {rt: 'safari 26.4', arch: 'arm64', rows: {selftest: 'abc'}},
  'DELETE /session/stub-1': null,
};

describe('the WebDriver client', () => {
  test('opens a session, navigates, runs an asynchronous script and closes it', async () => {
    const driver = startStub(ANSWERS);

    const session = await startSession(driver, 'safari');
    expect(session.sessionId).toBe('stub-1');
    expect(session.capabilities['browserVersion']).toBe('26.4');

    await navigate(driver, session.sessionId, 'http://127.0.0.1:1234/');
    const result = await executeAsync<{rt: string; rows: Record<string, string>}>(
      driver,
      session.sessionId,
      'const done = arguments[arguments.length - 1]; done({});',
      ['arm64', 'safari 26.4'],
    );
    expect(result.rt).toBe('safari 26.4');
    expect(result.rows['selftest']).toBe('abc');

    await endSession(driver, session.sessionId);

    expect(recorded.map(entry => `${entry.method} ${entry.path}`)).toEqual([
      'POST /session',
      'POST /session/stub-1/url',
      'POST /session/stub-1/execute/async',
      'DELETE /session/stub-1',
    ]);
    expect(recorded[0]?.body).toEqual({capabilities: {alwaysMatch: {browserName: 'safari'}}});
    expect(recorded[1]?.body).toEqual({url: 'http://127.0.0.1:1234/'});
    expect(recorded[2]?.body).toEqual({
      script: 'const done = arguments[arguments.length - 1]; done({});',
      args: ['arm64', 'safari 26.4'],
    });
    // A DELETE carries no body, and the client must not send an empty JSON document for it.
    expect(recorded[3]?.body).toBeUndefined();
  });

  test('reports an error answer with its status and detail', async () => {
    const driver = startStub(ANSWERS);
    // The stub answers 404 for a session it does not know; the client must turn that into an error
    // that names the status and the driver's own message.
    const error = await executeAsync(driver, 'no-such-session', 'done(1);', []).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(WebDriverError);
    expect((error as WebDriverError).message).toContain('404');
    expect((error as WebDriverError).message).toContain('unknown command');
  });

  test('says what to do when there is no driver to talk to', async () => {
    // Port 1 is not listening, which is what a runner without safaridriver looks like.
    const error = await startSession('http://127.0.0.1:1', 'safari').then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(WebDriverError);
    expect((error as WebDriverError).message).toContain('cannot reach the WebDriver');
    expect((error as WebDriverError).message).toContain('safaridriver --enable');
  });
});
