// Runs the committed proxy and Dex configuration for real, on loopback, in front of the built
// service. It is a script and not a test because it needs downloaded programs and takes more than
// a minute; what can be checked without them is in tests/tools/deployment.test.ts.
//
//   bun run build
//   bun tests/service/deployment-live.ts --caddy <binary> [--dex <binary>] [--postgres <directory>]
//                                        [--chromium <binary>] [--quick]
//
// deploy/README.md, "Repeat the local run", says where the programs come from and how they were
// checked. Without --dex the issuer is tests/auth/fake-issuer.ts. --postgres is a directory with
// bin/ and lib/; without it Dex keeps its state in memory and only one instance runs. --quick
// shortens the pauses, and then the idle timeouts are not shown.
//
// What differs from a deployment is changed in `caddyConfig` and `dexConfig` and nowhere else.
import {spawn, type ChildProcess} from 'node:child_process';
import {createHash, X509Certificate} from 'node:crypto';
import {createSocket} from 'node:dgram';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {request as httpRequest} from 'node:http';
import {connect, createServer, type Server, type Socket} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {connect as connectTls} from 'node:tls';
import {parseArgs} from 'node:util';
import {DEV_SEED} from '@planet/core';
import {PROTOCOL_VERSION, type WorldResponse} from '@planet/protocol';
import {requestInvitation} from '@planet/service';
import {chromium} from 'playwright';
import {CLIENT_SECRET, FakeIssuer} from '../auth/fake-issuer.ts';
import {dig} from '../auth/harness.ts';
import {PLANET_DATA} from './digging.ts';

const {values: args} = parseArgs({
  options: {
    caddy: {type: 'string'},
    dex: {type: 'string'},
    postgres: {type: 'string'},
    chromium: {type: 'string'},
    quick: {type: 'boolean', default: false},
  },
});
if (args.caddy === undefined) throw new Error('--caddy <binary> is needed');
if (args.postgres !== undefined && args.dex === undefined) throw new Error('--postgres is for Dex, so it needs --dex');
const caddy = resolve(args.caddy);

const ROOT = resolve(import.meta.dir, '../..');
const CADDYFILE = join(ROOT, 'deploy/proxy/Caddyfile');
const SERVICE_BUNDLE = join(ROOT, 'dist/service/main.js');
const VIEWER = join(ROOT, 'dist/viewer');
for (const built of [SERVICE_BUNDLE, join(VIEWER, 'index.html')]) {
  if (!existsSync(built)) throw new Error(`${built} is missing: run \`bun run build\` first`);
}

const PLAY_HOST = 'play.localhost';
const AUTH_HOST = 'auth.localhost';
/** An address on this machine that Caddy does not listen on, so that no QUIC packet reaches it. */
const NO_UDP = '127.0.0.2';
const scratch = mkdtempSync(join(tmpdir(), 'deployment-'));
/** Where Caddy keeps the certificate authority it makes for names under .localhost. */
const AUTHORITY = join(scratch, 'caddy/pki/authorities/local/root.crt');

// --- Results ------------------------------------------------------------------------------------

let failures = 0;
function check(what: string, passed: boolean, detail = ''): void {
  if (!passed) failures++;
  console.log(`${passed ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : `  [${detail}]`}`);
}

// --- Processes and ports ------------------------------------------------------------------------

type Running = {readonly child: ChildProcess; output: string};
const children: Running[] = [];
const cleanups: (() => unknown)[] = [];

function run(command: string, argv: string[], env: Record<string, string> = {}, cwd = scratch): Running {
  const child = spawn(command, argv, {
    cwd,
    env: {PATH: process.env['PATH'] ?? '', HOME: scratch, ...env},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running: Running = {child, output: ''};
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk: Buffer) => (running.output += chunk.toString()));
  }
  children.push(running);
  return running;
}

async function finish(running: Running): Promise<string> {
  const code = await new Promise<number | null>(done => running.child.on('close', done));
  if (code !== 0) throw new Error(`${running.child.spawnargs.join(' ')} failed:\n${running.output}`);
  return running.output;
}

async function stop(running: Running): Promise<void> {
  if (running.child.exitCode !== null || running.child.signalCode !== null) return;
  const gone = new Promise(done => running.child.on('exit', done));
  running.child.kill('SIGTERM');
  if ((await Promise.race([gone, Bun.sleep(12_000).then(() => 'late')])) === 'late') running.child.kill('SIGKILL');
}

async function until(what: string, ready: () => unknown, withinMs = 30_000): Promise<void> {
  const deadline = Date.now() + withinMs;
  for (;;) {
    if (await Promise.resolve().then(ready).catch(() => false)) return;
    if (Date.now() > deadline) {
      const outputs = children.map(({child, output}) => `--- ${child.spawnfile}\n${output.slice(-2_000)}`);
      throw new Error(`${what} did not happen\n${outputs.join('\n')}`);
    }
    await Bun.sleep(100);
  }
}

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done((server.address() as {port: number}).port));
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server, 0, '127.0.0.1');
  await new Promise(done => server.close(done));
  return port;
}

// --- What the proxy sends to the service, byte for byte -------------------------------------------

type Tapped = {sent: string; requests: number; open: boolean; readonly openedAt: number; closedAt: number};

/** Passes bytes on in both directions and keeps what the first side sent. */
function tap(target: number, connections: Tapped[]): Server {
  return createServer(downstream => {
    const seen: Tapped = {sent: '', requests: 0, open: true, openedAt: Date.now(), closedAt: 0};
    connections.push(seen);
    const upstream = connect(target, '127.0.0.1');
    // A request that follows another's body begins in the middle of a line.
    downstream.on('data', (chunk: Buffer) => {
      const text = chunk.toString('latin1');
      seen.sent += text;
      seen.requests += text.match(/(GET|POST|DELETE) \/\S* HTTP\/1\.1\r\n/g)?.length ?? 0;
    });
    // Only the proxy's side closing counts: whether it is the first to close is what matters.
    downstream.on('end', () => {
      seen.open = false;
      seen.closedAt = Date.now();
    });
    join2(downstream, upstream);
  });
}

function join2(a: Socket, b: Socket): void {
  for (const [from, to] of [[a, b], [b, a]] as const) {
    from.pipe(to);
    from.on('error', () => to.destroy());
    from.on('close', () => to.destroy());
  }
}

// --- The configurations, with what loopback needs changed -----------------------------------------

type Json = {[key: string]: Json} & Json[] & string;

async function caddyConfig(name: string, ports: {https: number; http: number; tap: number; dex: number[]}): Promise<string> {
  const text = await finish(
    run(caddy, ['adapt', '--config', CADDYFILE, '--adapter', 'caddyfile'], {
      PLANET_PLAY_HOST: PLAY_HOST, // Caddy signs names under .localhost itself.
      PLANET_AUTH_HOST: AUTH_HOST,
      PLANET_VIEWER_ROOT: VIEWER,
      PLANET_SERVICE_UPSTREAM: `127.0.0.1:${ports.tap}`,
      PLANET_DEX_UPSTREAMS: ports.dex.map(port => `127.0.0.1:${port}`).join(' '),
    }),
  );
  const config = JSON.parse(text.split('\n').find(line => line.startsWith('{"admin"'))!) as {
    apps: Record<string, Record<string, unknown>>;
    logging: {logs: Record<string, unknown>};
  };
  const http = config.apps['http'] as {servers: Record<string, Record<string, unknown>>} & Record<string, unknown>;
  // Unprivileged ports on loopback, and no certificate authority added to this machine.
  http['http_port'] = ports.http;
  http['https_port'] = ports.https;
  http.servers['srv0']!['listen'] = [`127.0.0.1:${ports.https}`, `[::1]:${ports.https}`];
  config.apps['pki'] = {certificate_authorities: {local: {install_trust: false}}};
  // A log of requests, which a deployment does not have, to see which HTTP version each one used.
  http.servers['srv0']!['logs'] = {default_logger_name: 'access'};
  config.logging.logs['access'] = {
    include: ['http.log.access.access'],
    writer: {output: 'file', filename: join(scratch, `${name}.log`)},
    encoder: {format: 'json'},
  };
  (config.logging.logs['default'] as Record<string, unknown>)['exclude'] = ['http.log.access.access'];
  const path = join(scratch, `${name}.json`);
  writeFileSync(path, JSON.stringify(config));
  return path;
}

function dexConfig(issuer: string, playOrigin: string, port: number, database: number | null): string {
  const config = Bun.YAML.parse(readFileSync(join(ROOT, 'deploy/dex/config.yaml'), 'utf8')) as unknown as Json;
  config['issuer'] = issuer as Json;
  config['web']!['http'] = `127.0.0.1:${port}` as Json;
  config['staticClients']![0]!['redirectURIs'] = [`${playOrigin}/auth/callback`] as unknown as Json;
  for (const connector of config['connectors']!) connector['config']!['redirectURI'] = `${issuer}/callback` as Json;
  // Someone who can sign in without a provider. The two real connectors stay beside it.
  config['connectors']!.push({type: 'mockCallback', id: 'mock', name: 'Mock'} as unknown as Json);
  if (database === null) {
    config['storage'] = {type: 'memory'} as unknown as Json;
  } else {
    Object.assign(config['storage']!['config']!, {host: 'localhost', port: database});
    config['storage']!['config']!['ssl']!['caFile'] = join(scratch, 'db-ca.pem') as Json;
  }
  const path = join(scratch, `dex-${port}.json`);
  writeFileSync(path, JSON.stringify(config));
  return path;
}

/** PostgreSQL with a certificate for localhost, made the way deploy/README.md says. */
async function startDatabase(directory: string, port: number, password: string): Promise<void> {
  const files = {data: join(scratch, 'data'), password: join(scratch, 'pw'), key: join(scratch, 'db.key')};
  const authority = ['-keyout', join(scratch, 'db-ca.key'), '-out', join(scratch, 'db-ca.pem')];
  const openssl = (...argv: string[]): Promise<string> => finish(run('openssl', argv));
  await openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-subj', '/CN=dex-db authority', ...authority);
  await openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', files.key, '-out', join(scratch, 'db.csr'));
  await openssl('x509', '-req', '-in', join(scratch, 'db.csr'), '-CA', join(scratch, 'db-ca.pem'), '-CAkey', join(scratch, 'db-ca.key'), '-days', '3650', '-copy_extensions', 'copy', '-out', join(scratch, 'db.pem'));
  writeFileSync(files.password, password);
  const env = {LD_LIBRARY_PATH: join(directory, 'lib'), LC_ALL: 'C'};
  await finish(run(join(directory, 'bin/initdb'), ['-D', files.data, '-U', 'dex', '-A', 'scram-sha-256', '--pwfile', files.password], env));
  // The database `dex` does not exist yet, and the server's single-user mode is the only client here.
  const single = spawn(join(directory, 'bin/postgres'), ['--single', '-D', files.data, 'postgres'], {env, stdio: ['pipe', 'ignore', 'ignore']});
  single.stdin.end('CREATE DATABASE dex;\n');
  await new Promise(done => single.on('exit', done));
  const settings = {ssl: 'on', ssl_cert_file: join(scratch, 'db.pem'), ssl_key_file: files.key, unix_socket_directories: scratch};
  const server = run(
    join(directory, 'bin/postgres'),
    ['-D', files.data, '-p', String(port), ...Object.entries(settings).flatMap(([name, value]) => ['-c', `${name}=${value}`])],
    env,
  );
  await until('the database', () => server.output.includes('ready to accept connections'));
}

// --- A browser, as far as cookies and redirects go ------------------------------------------------

type Protocol = 'http1.1' | 'http2' | 'http3';

class Visitor {
  readonly #jar = new Map<string, Map<string, string>>();
  protocol: Protocol = 'http2';
  readonly #authority: string;
  /** What pages say they are from. The proxies beside the first have another port. */
  readonly #origin: string;

  constructor(authority: string, origin: string) {
    this.#authority = authority;
    this.#origin = origin;
  }

  cookies(host: string): string {
    return [...(this.#jar.get(host) ?? [])].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async fetch(address: string, init: RequestInit & {json?: unknown; protocol?: Protocol} = {}): Promise<Response> {
    const {json, protocol = this.protocol, ...rest} = init;
    const {hostname} = new URL(address);
    const headers = new Headers(rest.headers);
    const cookie = this.cookies(hostname);
    if (cookie !== '') headers.set('cookie', cookie);
    if (json !== undefined) {
      rest.method ??= 'POST';
      rest.body = JSON.stringify(json);
      headers.set('origin', this.#origin);
      headers.set('x-planet-request', '1');
    }
    const response = await fetch(address, {...rest, headers, protocol, redirect: 'manual', tls: {ca: this.#authority}});
    for (const line of response.headers.getSetCookie()) {
      const jar = this.#jar.get(hostname) ?? new Map<string, string>();
      this.#jar.set(hostname, jar);
      const pair = line.slice(0, line.includes(';') ? line.indexOf(';') : undefined);
      jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    }
    return response;
  }

  /** Signs in through Dex's own pages, or through the stand-in issuer. */
  async signIn(playOrigin: string, issuer: FakeIssuer | null, invitation?: string): Promise<number> {
    const started = await this.fetch(`${playOrigin}/auth/login`, {json: invitation === undefined ? {} : {invitation}});
    if (started.status !== 200) throw new Error(`/auth/login answered ${started.status}: ${await started.text()}`);
    let address = ((await started.json()) as {redirect: string}).redirect;
    if (issuer !== null) {
      return (await this.fetch(issuer.authorize(address, {subject: 'mock', connector: 'mock'}))).status;
    }
    for (let step = 0; step < 10; step++) {
      const response = await this.fetch(address);
      const atService = address.startsWith(`${playOrigin}/auth/callback?`);
      if (atService) return response.status;
      const location = response.headers.get('location');
      if (location !== null) {
        address = new URL(location, address).href;
        continue;
      }
      // The page on which one chooses a provider.
      const link = /href="([^"]*\/auth\/mock[^"]*)"/.exec(await response.text());
      if (link === null) throw new Error(`Dex answered ${response.status} without a way on at ${address}`);
      address = new URL(link[1]!.replaceAll('&#43;', '+').replaceAll('&amp;', '&'), address).href;
    }
    throw new Error('the sign-in did not come back to the service');
  }
}

/** Collects a stream until it ends or is aborted. */
function follow(response: Response): {text: string; ended: boolean} {
  const seen = {text: '', ended: false};
  void (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of response.body!) seen.text += decoder.decode(chunk, {stream: true});
    } catch {
      // Aborted here, or cut off; both are an end.
    }
    seen.ended = true;
  })();
  return seen;
}

type Proxy = {readonly running: Running; readonly https: number; readonly connections: Tapped[]; readonly log: string};

/** Caddy with the committed configuration, and the tap between it and the service. */
async function startProxy(name: string, servicePort: number, dex: number[]): Promise<Proxy> {
  const connections: Tapped[] = [];
  const tapServer = tap(servicePort, connections);
  const tapPort = await listen(tapServer, 0, '127.0.0.1');
  cleanups.push(() => tapServer.close());
  const [https, http] = [await freePort(), await freePort()];
  const config = await caddyConfig(name, {https, http, tap: tapPort, dex});
  // One data directory for all of them, so that they share a certificate authority.
  const running = run(caddy, ['run', '--config', config], {XDG_DATA_HOME: scratch, XDG_CONFIG_HOME: scratch});
  await until(`the proxy ${name}`, () => existsSync(AUTHORITY) && running.output.includes('serving initial configuration'));
  return {running, https, connections, log: join(scratch, `${name}.log`)};
}

// --- The run ----------------------------------------------------------------------------------------

async function main(): Promise<void> {
  const version = (await finish(run(caddy, ['version']))).split(' ')[0]!;
  const named = {PLANET_PLAY_HOST: 'play.example.com', PLANET_AUTH_HOST: 'auth.example.com'};
  const validated = await finish(run(caddy, ['validate', '--config', CADDYFILE, '--adapter', 'caddyfile'], named));
  check(`caddy ${version} validates the committed Caddyfile`, validated.includes('Valid configuration'));

  const dexPorts = args.postgres === undefined ? [await freePort()] : [await freePort(), await freePort()];
  const servicePort = await freePort();
  const {running: proxy, https, connections, log} = await startProxy('main', servicePort, dexPorts);
  const playOrigin = `https://${PLAY_HOST}:${https}`;
  const api = `${playOrigin}/api`;
  const authority = readFileSync(AUTHORITY, 'utf8');

  // Dex, or something that behaves as it is configured to.
  const secret = args.dex === undefined ? CLIENT_SECRET : crypto.randomUUID();
  const fake = args.dex === undefined ? new FakeIssuer() : null;
  if (fake !== null) cleanups.push(() => fake.stop());
  const issuer = fake?.url ?? `https://${AUTH_HOST}:${https}`;
  const dexes: Running[] = [];
  if (args.dex !== undefined) {
    let database: number | null = null;
    const password = `quoted " and \\ and ${crypto.randomUUID()}`;
    if (args.postgres !== undefined) {
      database = await freePort();
      await startDatabase(resolve(args.postgres), database, password);
    }
    const env = {
      DEX_DB_PASSWORD: password,
      PGS_OIDC_CLIENT_SECRET: secret,
      GITHUB_CLIENT_ID: 'github-id',
      GITHUB_CLIENT_SECRET: 'placeholder',
      DISCORD_CLIENT_ID: 'discord-id',
      DISCORD_CLIENT_SECRET: 'placeholder',
      ...Object.fromEntries(
        ['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy'].flatMap(name => {
          const value = process.env[name];
          return value === undefined ? [] : [[name, value]];
        }),
      ),
    };
    for (const port of dexPorts) {
      dexes.push(run(resolve(args.dex), ['serve', dexConfig(issuer, playOrigin, port, database)], env));
      await until('Dex', async () => (await fetch(`http://127.0.0.1:${port}/healthz`)).ok);
    }
  }

  const socket = join(scratch, 'operator.sock');
  const service = run(process.execPath, [SERVICE_BUNDLE], {
    PGS_HOST: '127.0.0.1',
    PGS_PORT: String(servicePort),
    PGS_WORKERS: '2',
    PGS_PLANET_DATA: PLANET_DATA,
    PGS_OIDC_ISSUER: issuer,
    PGS_OIDC_CLIENT_ID: 'planet-service',
    PGS_OIDC_CLIENT_SECRET: secret,
    PGS_PUBLIC_ORIGIN: playOrigin,
    PGS_PROXY_ADDRESSES: '127.0.0.1',
    PGS_OPERATOR_SOCKET: socket,
    NODE_EXTRA_CA_CERTS: AUTHORITY,
  });
  await until('the service', () => service.output.includes('service listening on'));

  const visitor = new Visitor(authority, playOrigin);
  const accessLog = (): {request: {proto: string; uri: string}; status: number}[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as {request: {proto: string; uri: string}; status: number});

  // One origin: the viewer's files, the API without its prefix, and the sign-in with its own path.
  const page = await visitor.fetch(`${playOrigin}/`);
  const html = await page.text();
  const asset = /assets\/[^"']+\.js/.exec(html)?.[0] ?? '';
  const script = await visitor.fetch(`${playOrigin}/${asset}`);
  check('the viewer is served', page.status === 200 && page.headers.get('cache-control') === 'no-cache');
  check('and its assets', script.status === 200 && (script.headers.get('cache-control') ?? '').includes('immutable'));
  const missing = await visitor.fetch(`${playOrigin}/assets/none.js`);
  check('a missing file is a 404 nobody may keep', missing.status === 404 && missing.headers.get('cache-control') === null);

  for (const [protocol, name] of [['http3', 'HTTP/3.0'], ['http2', 'HTTP/2.0'], ['http1.1', 'HTTP/1.1']] as const) {
    const response = await visitor.fetch(`${api}/health?${protocol}`, {protocol});
    let entry: ReturnType<typeof accessLog>[number] | undefined;
    await until('the log', () => (entry = accessLog().find(({request}) => request.uri.endsWith(`?${protocol}`))));
    const used = entry!.request.proto;
    check(`${name} reaches the service`, response.status === 200 && used === name, `status ${response.status}, ${used}`);
    if (protocol !== 'http3') check('  and is told of HTTP/3', (response.headers.get('alt-svc') ?? '').includes(`h3=":${https}"`));
  }

  await visitor.fetch(`${api}/health?forged`, {
    protocol: 'http1.1',
    headers: {
      'x-forwarded-for': '203.0.113.9, 127.0.0.1',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'gopher',
      forwarded: 'for=203.0.113.9',
      'x-real-ip': '203.0.113.9',
    },
  });
  const forged = connections.map(({sent}) => sent).join('').split('GET /health?forged HTTP/1.1\r\n')[1]?.split('\r\n\r\n')[0] ?? '';
  const forwarded = forged.split('\r\n').filter(line => /^(x-forwarded|forwarded|x-real)/i.test(line)).sort();
  check(
    'forged addresses are replaced, not added to',
    /^X-Forwarded-For: (127\.0\.0\.1|::1)$/m.test(forged.replaceAll('\r', '')) && forwarded.length === 3 && !/203\.0|evil|gopher/.test(forged),
    forwarded.join(' | '),
  );

  const direct = await new Promise<number | undefined>((done, fail) => {
    httpRequest({host: '127.0.0.1', port: servicePort, path: '/health', localAddress: NO_UDP}, response => done(response.statusCode))
      .on('error', fail)
      .end();
  });
  check('the service refuses everyone but the proxy', direct === 403, `status ${direct}`);

  // Sign-in, through Dex if there is one.
  const {code} = await requestInvitation(socket);
  const signedIn = await visitor.signIn(playOrigin, fake, code);
  const session = await visitor.fetch(`${playOrigin}/auth/session`);
  check(`signing in through ${fake === null ? 'Dex' : 'the stand-in issuer'}`, signedIn === 303 && session.status === 200, `status ${signedIn}, then ${session.status}`);
  check('/auth/callback reaches the service under that path', connections.some(({sent}) => sent.includes('GET /auth/callback?')));

  if (fake === null) await checkDex(visitor, issuer, playOrigin);

  const createWorld = async (): Promise<WorldResponse> =>
    (await (
      await visitor.fetch(`${api}/worlds`, {json: {protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}})
    ).json()) as WorldResponse;
  const quiet = await createWorld();
  const busy = await createWorld();

  // The long waits run beside the rest, each pause through a proxy of its own: nothing else may use
  // the connections it leaves idle.
  const idling = Promise.all([
    checkIdleStream(visitor, quiet.worldId, servicePort),
    ...PAUSES.map((pause, i) => checkPause(visitor, pause, busy.worldId, i, servicePort)),
  ]);
  idling.catch(() => {}); // Reported where it is awaited.

  // A stream arrives as it is sent, and one that is given up is given up behind the proxy too.
  for (const protocol of ['http3', 'http2', 'http1.1'] as const) {
    const abort = new AbortController();
    const before = connections.length;
    const started = performance.now();
    const response = await visitor.fetch(`${api}/events?worldId=${busy.worldId}&${protocol}`, {protocol, signal: abort.signal});
    const seen = follow(response);
    await until('the snapshot', () => seen.text.includes('snapshot'), 5_000);
    const took = Math.round(performance.now() - started);
    const carrier = connections.find(({sent}) => sent.includes(`&${protocol} HTTP/1.1`))!;
    abort.abort();
    const gone = await until('the end', () => !carrier.open, 5_000).then(() => true, () => false);
    check(`an event stream over ${protocol} starts at once and ends with its page`, took < 1_000 && gone, `${took} ms, ${connections.length - before} new connections`);
  }

  if (args.chromium !== undefined) {
    await checkBrowser(resolve(args.chromium), visitor, playOrigin, https, quiet.worldId);
  } else {
    console.log('skip the browser: no --chromium');
  }

  await idling;

  if (dexes.length > 0) {
    if (dexes.length > 1) {
      await stop(dexes[0]!);
      const again = await visitor.signIn(playOrigin, null);
      check('signing in works with one of two Dex instances stopped', again === 303, `status ${again}`);
    }
    for (const dex of dexes) await stop(dex);
    const still = await visitor.fetch(`${playOrigin}/auth/session`);
    check('sessions outlast Dex', still.status === 200, `status ${still.status}`);
    const logs = dexes.map(({output}) => output).join('');
    check('Dex logs a sign-in without a name or address', logs.includes('login successful') && !/kilgore/i.test(logs));
  }

  // Failures are logged by the proxy, and a callback's address holds the issuer's code.
  await stop(service);
  const failed = await visitor.fetch(`${playOrigin}/auth/callback?code=SECRETCODE&state=SECRETSTATE`, {
    headers: {referer: 'https://auth.localhost/?code=SECRETCODE'},
  });
  await until('the failure in the log', () => proxy.output.includes('/auth/callback'), 5_000);
  check('no code is in the proxy’s log', failed.status === 502 && !proxy.output.includes('SECRET'), `status ${failed.status}`);
}

/** How long POSTs wait, in seconds: before, around and after the proxy's 60. */
const PAUSES = args.quick ? [2] : [15, 59.9, 60, 60.1, 65];

/** Twenty POSTs at once, a pause, and twenty more on the connections that were kept. */
async function checkPause(visitor: Visitor, pause: number, worldId: string, index: number, servicePort: number): Promise<void> {
  const {https, connections} = await startProxy(`pause-${index}`, servicePort, [1]);
  const api = `https://${PLAY_HOST}:${https}/api`;
  const burst = async (after?: string): Promise<number[]> => {
    const jobs = Array.from({length: 19}, () =>
      visitor.fetch(`${api}/jobs`, {json: {kind: 'placeholder.checksum', seed: DEV_SEED, samples: 1_000}}),
    );
    const edit = after === undefined ? [] : [visitor.fetch(`${api}/edits`, {json: dig(worldId, after)})];
    return Promise.all(
      [...edit, ...jobs].map(async sent => {
        const response = await sent;
        await response.arrayBuffer();
        return response.status;
      }),
    );
  };
  await burst();
  const kept = connections.filter(({open}) => open);
  await Bun.sleep(pause * 1000);
  const statuses = await burst(`edit-after-${index}`);
  const answered = statuses.filter(status => status === 200).length;
  const reused = kept.filter(({requests}) => requests > 1).length;
  check(`an edit and 19 jobs after a pause of ${pause} s`, answered === 20, `${answered} answered 200; ${reused} of ${kept.length} idle connections used again`);
  if (pause > 60) {
    const early = kept.filter(({open, closedAt, openedAt}) => open || closedAt - openedAt < 59_000 || closedAt - openedAt > 63_000);
    check('  the proxy had closed every idle connection at 60 s', kept.length > 0 && early.length === 0, `${kept.length} connections`);
  }
}

/** A stream on which nothing happens but keep-alive messages. */
async function checkIdleStream(visitor: Visitor, worldId: string, servicePort: number): Promise<void> {
  const {https, connections} = await startProxy('idle', servicePort, [1]);
  const from = Date.now();
  const stream = follow(await visitor.fetch(`https://${PLAY_HOST}:${https}/api/events?worldId=${worldId}`, {protocol: 'http3'}));
  await Bun.sleep(args.quick ? 3_000 : 70_000);
  const keepAlives = stream.text.split('"keep-alive"').length - 1;
  const seconds = Math.round((Date.now() - from) / 1000);
  check(`an idle event stream is open after ${seconds} s`, !stream.ended && connections[0]!.open, `${keepAlives} keep-alive messages`);
}

/** What the committed Dex configuration refuses, and where its two connectors lead. */
async function checkDex(visitor: Visitor, issuer: string, playOrigin: string): Promise<void> {
  const discovery = (await (await visitor.fetch(`${issuer}/.well-known/openid-configuration`)).json()) as Record<string, unknown>;
  check('Dex names the issuer', discovery['issuer'] === issuer);
  check('and offers one grant', JSON.stringify(discovery['grant_types_supported']) === '["authorization_code"]', JSON.stringify(discovery['grant_types_supported']));

  const ask = (extra: Record<string, string>): string => {
    const query = new URLSearchParams({
      client_id: 'planet-service',
      response_type: 'code',
      scope: 'openid federated:id',
      redirect_uri: `${playOrigin}/auth/callback`,
      state: 'state',
      nonce: 'nonce',
      ...extra,
    });
    return `${issuer}/auth?${query.toString()}`;
  };
  const pkce = {code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256'};
  /** Where a sign-in ends that names its connector: outside Dex, or on a page of its own. */
  const outcome = async (from: string): Promise<string> => {
    let address = from;
    for (let step = 0; step < 4; step++) {
      const response = await visitor.fetch(address);
      const location = response.headers.get('location');
      if (location === null) return `${response.status} ${/Unregistered redirect_uri/.exec(await response.text())?.[0] ?? ''}`;
      address = new URL(location, address).href;
      if (!address.startsWith(issuer)) return address;
    }
    return address;
  };
  const withoutPkce = await outcome(ask({connector_id: 'github'}));
  check('Dex refuses a sign-in without PKCE', new URL(withoutPkce).searchParams.get('error') === 'invalid_request' && !withoutPkce.includes('github.com'), withoutPkce.split('?')[1]);
  const elsewhere = await outcome(ask({...pkce, connector_id: 'github', redirect_uri: `${playOrigin}/other`}));
  check('Dex refuses another redirect address', elsewhere === '400 Unregistered redirect_uri', elsewhere);

  for (const [id, target, scope] of [
    ['github', 'https://github.com/login/oauth/authorize', 'user:email'],
    ['discord', 'https://discord.com/api/oauth2/authorize', 'openid identify'],
  ] as const) {
    const address = await outcome(ask({...pkce, connector_id: id}));
    // The provider's address is looked at, never opened.
    const at = new URL(address);
    const get = (name: string): string | null => at.searchParams.get(name);
    check(
      `the ${id} connector leads to its provider`,
      `${at.origin}${at.pathname}` === target && get('client_id') === `${id}-id` && get('redirect_uri') === `${issuer}/callback` && get('scope') === scope,
      `${at.origin}${at.pathname} scope=${get('scope')} pkce=${get('code_challenge_method')}`,
    );
  }
}

/** Chromium with the ports as they are, and with nothing answering on UDP. */
async function checkBrowser(executablePath: string, visitor: Visitor, playOrigin: string, port: number, worldId: string): Promise<void> {
  const certificate = await new Promise<Buffer>((done, fail) => {
    const socket = connectTls({host: '127.0.0.1', port, servername: PLAY_HOST, rejectUnauthorized: false}, () => {
      done(socket.getPeerCertificate().raw);
      socket.destroy();
    }).on('error', fail);
  });
  const spki = createHash('sha256').update(new X509Certificate(certificate).publicKey.export({type: 'spki', format: 'der'})).digest('base64');

  // The same port on an address where TCP is passed on and UDP is swallowed, as a firewall does.
  let datagrams = 0;
  const blackHole = createSocket('udp4').on('message', () => datagrams++);
  await new Promise<void>(done => blackHole.bind(port, NO_UDP, done));
  const passOn = createServer(socket => join2(socket, connect(port, '127.0.0.1')));
  await listen(passOn, port, NO_UDP);
  cleanups.push(() => blackHole.close(), () => passOn.close());

  for (const [address, name, expected] of [['127.0.0.1', 'UDP open', 'h3'], [NO_UDP, 'UDP blocked', 'h2']] as const) {
    const browser = await chromium.launch({
      executablePath,
      args: [
        `--host-resolver-rules=MAP ${PLAY_HOST} ${address}`,
        `--ignore-certificate-errors-spki-list=${spki}`,
        // Chromium follows Alt-Svc to HTTP/3 only for a publicly trusted certificate, which this is
        // not, so where HTTP/3 should work it is told to use it. Where UDP is blocked it is not told:
        // it tries by itself because of Alt-Svc, and goes on over TCP.
        ...(address === NO_UDP ? [] : [`--origin-to-force-quic-on=${PLAY_HOST}:${port}`]),
      ],
    });
    try {
      const context = await browser.newContext();
      await context.addCookies(
        visitor.cookies(PLAY_HOST).split('; ').map(pair => ({
          name: pair.slice(0, pair.indexOf('=')),
          value: pair.slice(pair.indexOf('=') + 1),
          url: playOrigin,
          secure: true,
        })),
      );
      const page = await context.newPage();
      await page.goto(`${playOrigin}/auth/session`);
      const result = await page.evaluate(async (world: string) => {
        const statuses: number[] = [];
        let protocol = '';
        const stream = await fetch(`/api/events?worldId=${world}`);
        const first = new TextDecoder().decode((await stream.body!.getReader().read()).value);
        for (let i = 0; i < 20; i++) {
          const path = `/api/health?browser=${i}`;
          statuses.push((await fetch(path)).status);
          await new Promise(done => setTimeout(done, 100));
          const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
          protocol = entries.find(entry => entry.name.endsWith(path))?.nextHopProtocol ?? '';
        }
        const post = await fetch('/api/jobs', {method: 'POST', headers: {'x-planet-request': '1'}, body: '{"kind":"placeholder.checksum"}'});
        return {statuses, protocol, post: post.status, first};
      }, worldId);
      const worked = result.statuses.every(status => status === 200) && result.post === 200 && result.first.includes('snapshot');
      check(
        `Chromium ${browser.version()}, ${name}`,
        worked && result.protocol === expected && (address !== NO_UDP || datagrams > 0),
        `${result.protocol}, POST ${result.post}${address === NO_UDP ? `, ${datagrams} QUIC packets lost` : ''}`,
      );
    } finally {
      await browser.close();
    }
  }
}

mkdirSync(scratch, {recursive: true});
try {
  await main();
} catch (error) {
  failures++;
  console.error(error);
} finally {
  for (const running of [...children].reverse()) await stop(running);
  for (const cleanup of cleanups) await cleanup();
  rmSync(scratch, {recursive: true, force: true});
}
console.log(failures === 0 ? 'everything checked held' : `${failures} checks failed`);
process.exit(failures === 0 ? 0 : 1);
