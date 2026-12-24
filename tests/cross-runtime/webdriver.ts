// A minimal W3C WebDriver client, for the one browser Playwright cannot drive.
//
// Playwright drives Chromium, Firefox and its own WebKit build. It cannot drive Safari: Safari
// speaks W3C WebDriver through `safaridriver`, which ships with macOS, and nothing else. This
// client speaks just enough of that protocol — a session, one navigation, one asynchronous script
// — to run the cross-runtime harness in real Safari, and it adds no dependency: `fetch` and JSON
// are enough.
//
// The protocol is the risk in this leg, not the arithmetic, so `safari.test.ts` drives this client
// against a stub driver and checks every request it makes.

/** Thrown when the driver answers with an error, or is not there at all. */
export class WebDriverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebDriverError';
  }
}

export type WebDriverSession = {
  readonly sessionId: string;
  readonly capabilities: Record<string, unknown>;
};

async function call<T>(driverUrl: string, path: string, method: string, body?: unknown): Promise<T> {
  let response: Response;
  const init: RequestInit = {method};
  if (body !== undefined) {
    init.headers = {'content-type': 'application/json'};
    init.body = JSON.stringify(body);
  }
  try {
    response = await fetch(`${driverUrl}${path}`, init);
  } catch (error) {
    throw new WebDriverError(
      `cannot reach the WebDriver at ${driverUrl}: ${(error as Error).message}. ` +
        'Safari needs macOS with `sudo safaridriver --enable` and a running `safaridriver -p 4445`.',
    );
  }
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text.length === 0 ? undefined : JSON.parse(text);
  } catch {
    throw new WebDriverError(`${method} ${path} answered ${response.status} with text that is not JSON`);
  }
  if (!response.ok) {
    const detail =
      typeof payload === 'object' && payload !== null && 'value' in payload
        ? JSON.stringify((payload as {value: unknown}).value)
        : text;
    throw new WebDriverError(`${method} ${path} answered ${response.status}: ${detail}`);
  }
  return (payload as {value: T}).value;
}

/** Opens a session on the named browser and returns its id and capabilities. */
export async function startSession(driverUrl: string, browserName: string): Promise<WebDriverSession> {
  const value = await call<{sessionId: string; capabilities: Record<string, unknown>}>(
    driverUrl,
    '/session',
    'POST',
    {capabilities: {alwaysMatch: {browserName}}},
  );
  return {sessionId: value.sessionId, capabilities: value.capabilities};
}

/** Navigates the session to a URL and waits for the page to load. */
export async function navigate(driverUrl: string, sessionId: string, url: string): Promise<void> {
  await call<null>(driverUrl, `/session/${sessionId}/url`, 'POST', {url});
}

/**
 * Runs a script in the page and waits for it to call back.
 *
 * The script receives `args` followed by a callback as its last argument; whatever it passes to
 * that callback is returned here. The value has to survive JSON, which the harness report does.
 */
export async function executeAsync<T>(
  driverUrl: string,
  sessionId: string,
  script: string,
  args: readonly unknown[],
): Promise<T> {
  return call<T>(driverUrl, `/session/${sessionId}/execute/async`, 'POST', {script, args});
}

/** Closes the session. A failure here is reported, not swallowed. */
export async function endSession(driverUrl: string, sessionId: string): Promise<void> {
  await call<null>(driverUrl, `/session/${sessionId}`, 'DELETE');
}
