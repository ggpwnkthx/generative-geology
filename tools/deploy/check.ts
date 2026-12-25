#!/usr/bin/env bun
// Checks the files in deploy/ against each other and against what the design demands of them.
//
//   bun tools/deploy/check.ts                              what is committed
//   bun tools/deploy/check.ts --launch --env deploy/.env   what is about to be started
//
// The issuer and the connector IDs are permanent after launch (research/04-hosting-and-identity.md,
// "Subjects are permanent"), so deploy/dex/launch-values.json records them and the first form fails
// when the Dex configuration says something else. The second form also wants real host names, a
// recorded launch and a value for every variable. It prints the names of variables, never values.
//
// It needs nothing but the repository. `caddy validate` and `docker compose config` say more, and
// tests/service/deployment-live.ts runs the result.
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {parseArgs, parseEnv} from 'node:util';
import {DEFAULT_IDLE_TIMEOUT_SECONDS} from '../../src/service/http/server.ts';
import {allDirectives, parseCaddyfile, type Directive} from './caddyfile.ts';

const REPO_ROOT = resolve(import.meta.dir, '../..');

export type LaunchValues = {
  /** The day the values became permanent, as YYYY-MM-DD, or null before that. */
  recordedOn: string | null;
  issuer: string;
  connectors: {id: string; type: string}[];
};

/** The text of every file that is checked. Tests change one and look at what is found. */
export type DeploymentFiles = {
  launchValues: string;
  dex: string;
  caddyfile: string;
  compose: string;
  envExample: string;
};

export function readDeployment(root = REPO_ROOT): DeploymentFiles {
  const read = (path: string): string => readFileSync(join(root, 'deploy', path), 'utf8');
  return {
    launchValues: read('dex/launch-values.json'),
    dex: read('dex/config.yaml'),
    caddyfile: read('proxy/Caddyfile'),
    compose: read('compose.yaml'),
    envExample: read('.env.example'),
  };
}

// The parts of the two YAML files that are looked at. Anything may be missing.
type DexConfig = {
  issuer?: string;
  storage?: {type?: string; config?: {password?: string; ssl?: {mode?: string}}};
  grpc?: unknown;
  telemetry?: unknown;
  oauth2?: {
    grantTypes?: string[];
    responseTypes?: string[];
    pkce?: {enforce?: boolean; codeChallengeMethodsSupported?: string[]};
  };
  enablePasswordDB?: boolean;
  staticPasswords?: unknown;
  staticClients?: {id?: string; secret?: string; secretEnv?: string; public?: boolean; redirectURIs?: string[]}[];
  connectors?: {
    id?: string;
    type?: string;
    config?: {clientID?: string; clientSecret?: string; redirectURI?: string; scopes?: string[]; userNameKey?: string};
  }[];
};

type Container = {
  image?: string;
  ports?: string[];
  environment?: Record<string, string>;
  volumes?: string[];
  networks?: string[] | Record<string, {ipv4_address?: string} | null>;
};
type Compose = {services?: Record<string, Container>; networks?: Record<string, {internal?: boolean} | null>};

/** Everything wrong with the committed files; empty when nothing is. */
export function checkDeployment(files: DeploymentFiles): string[] {
  const launch = JSON.parse(files.launchValues) as LaunchValues;
  const dex = Bun.YAML.parse(files.dex) as DexConfig;
  const compose = Bun.YAML.parse(files.compose) as Compose;
  return [
    ...checkLaunchValues(launch, dex),
    ...checkDex(dex),
    ...checkCaddyfile(files.caddyfile),
    ...checkCompose(compose),
    ...checkEnvExample(files),
  ];
}

function checkLaunchValues(launch: LaunchValues, dex: DexConfig): string[] {
  const problems: string[] = [];
  const url = URL.canParse(launch.issuer) ? new URL(launch.issuer) : null;
  // The proxy gives Dex a whole host, and the issuer is compared as text: no path, no final slash.
  if (url?.protocol !== 'https:' || url.origin !== launch.issuer) {
    problems.push('launch-values.json: the issuer must be https:// and a host, without a path or a final slash');
  }
  if (dex.issuer !== launch.issuer) {
    problems.push(`dex: the issuer is ${dex.issuer}, and the recorded one is ${launch.issuer}`);
  }
  const listed = (connectors: {id?: string; type?: string}[]): string =>
    connectors.map(({id, type}) => `${id} (${type})`).sort().join(', ');
  if (listed(dex.connectors ?? []) !== listed(launch.connectors)) {
    problems.push(`dex: the connectors are ${listed(dex.connectors ?? [])}, and the recorded ones are ${listed(launch.connectors)}`);
  }
  for (const {id, config} of dex.connectors ?? []) {
    if (config?.redirectURI !== `${launch.issuer}/callback`) {
      problems.push(`dex: connector ${id} must return to ${launch.issuer}/callback`);
    }
  }
  return problems;
}

const isVariable = (value: string | undefined): boolean => /^\$[A-Z][A-Z0-9_]*$/.test(value ?? '');

function checkDex(dex: DexConfig): string[] {
  const problems: string[] = [];
  const demand = (holds: boolean, problem: string): void => {
    if (!holds) problems.push(`dex: ${problem}`);
  };
  const {storage, oauth2} = dex;
  demand(dex.grpc === undefined, 'the gRPC management interface must stay off');
  demand(dex.telemetry === undefined, 'the telemetry interface must stay off');
  demand(storage?.type === 'postgres', 'the state must be in PostgreSQL, which both instances share');
  demand(storage?.config?.ssl?.mode === 'verify-full', 'the database’s certificate must be verified');
  demand(isVariable(storage?.config?.password), 'the database password must come from the environment');
  demand(dex.enablePasswordDB === false && dex.staticPasswords === undefined, 'there must be no local passwords');
  demand(oauth2?.grantTypes?.join() === 'authorization_code', 'the only grant must be authorization_code');
  demand(oauth2?.responseTypes?.join() === 'code', 'the only response type must be code');
  demand(
    oauth2?.pkce?.enforce === true && oauth2.pkce.codeChallengeMethodsSupported?.join() === 'S256',
    'PKCE with S256 must be required',
  );

  const [client, ...others] = dex.staticClients ?? [];
  demand(client?.id === 'planet-service' && others.length === 0, 'planet-service must be the only client');
  demand(client?.public !== true && client?.secret === undefined, 'the client’s secret must come from the environment');
  demand(client?.secretEnv === 'PGS_OIDC_CLIENT_SECRET', 'the client’s secret must be the variable the service reads');
  const [redirect = '', ...more] = client?.redirectURIs ?? [];
  demand(/^https:\/\/[^/*]+\/auth\/callback$/.test(redirect) && more.length === 0, 'the client must return to one https address ending in /auth/callback');

  for (const {id, type, config} of dex.connectors ?? []) {
    demand(isVariable(config?.clientID) && isVariable(config?.clientSecret), `connector ${id} must take its client from the environment`);
    if (id === 'discord') {
      demand(type === 'oidc' && config?.scopes?.join() === 'identify', 'Discord must be asked for the identify scope only');
      demand(config?.userNameKey === 'sub', 'Discord sends no name claim, so userNameKey must be sub');
    }
  }
  return problems;
}

function checkCaddyfile(text: string): string[] {
  const problems: string[] = [];
  const demand = (holds: boolean, problem: string): void => {
    if (!holds) problems.push(`proxy: ${problem}`);
  };
  const blocks = parseCaddyfile(text);
  const everything = allDirectives(blocks);
  const named = (name: string, among: readonly Directive[] = everything): Directive[] => among.filter(directive => directive.words[0] === name);
  const line = (directive: Directive | undefined): string => directive?.words.slice(1).join(' ') ?? '';

  const servers = named('servers', blocks.find(({words}) => words.length === 0)?.body ?? []);
  const options = servers.length === 1 && servers[0]!.words.length === 1 ? servers[0]!.body : [];
  demand(line(named('0rtt', options)[0]) === 'off', '0-RTT must be off for every server');
  demand(line(named('protocols', options)[0]) === 'h1 h2 h3', 'HTTP/1.1, HTTP/2 and HTTP/3 must all be served');
  demand(line(named('admin')[0]) === 'off', 'the administration endpoint must be off');
  demand(named('trusted_proxies').length === 0, 'no client may be trusted to say where a request came from');
  demand(
    named('header_up').every(({words}) => words[1]?.startsWith('-')),
    'forwarded-address headers must be left to Caddy, which overwrites them',
  );

  const proxies = named('reverse_proxy');
  demand(proxies.length > 0, 'nothing is passed on');
  for (const proxy of proxies) {
    const body = allDirectives(proxy.body);
    const keepAlive = /^(\d+)s$/.exec(line(named('keepalive', body)[0]))?.[1];
    const target = proxy.words[1];
    demand(keepAlive === '60', `connections to ${target} must be kept for 60s`);
    demand(Number(keepAlive) < DEFAULT_IDLE_TIMEOUT_SECONDS, `the service must keep connections longer than the proxy does`);
    demand(line(named('versions', body)[0]) === '1.1', `${target} must be spoken to in HTTP/1.1`);
    demand(
      ['-Forwarded', '-X-Real-IP'].every(name => named('header_up', body).some(({words}) => words[1] === name)),
      `the address headers Caddy does not write must not reach ${target}`,
    );
    const flush = line(named('flush_interval', body)[0]);
    demand(named('response_buffers', body).length === 0 && (flush === '' || flush === '-1'), `responses from ${target} must not be buffered`);
  }

  // One origin for the viewer and the service, and the paths each side expects.
  const play = blocks.find(({words}) => words[0] === '{$PLANET_PLAY_HOST}')?.body ?? [];
  const toService = (directive: Directive | undefined): boolean =>
    named('reverse_proxy', allDirectives(directive?.body ?? [])).some(({words}) => words[1]?.startsWith('{$PLANET_SERVICE_UPSTREAM'));
  const route = (name: string, path: string | undefined): Directive | undefined => named(name, play).find(({words}) => words[1] === path);
  demand(toService(route('handle_path', '/api/*')), '/api/* must reach the service without its prefix');
  demand(toService(route('handle', '/auth/*')), '/auth/* must reach the service unchanged');
  demand(named('file_server', route('handle', undefined)?.body ?? []).length === 1, 'the viewer must be served from the same origin');
  demand(
    named('encode').every(encode => named('encode', route('handle', undefined)?.body ?? []).includes(encode)),
    'only the viewer’s files may be compressed here: compressing holds a stream back',
  );
  return problems;
}

function checkCompose(compose: Compose): string[] {
  const problems: string[] = [];
  const demand = (holds: boolean, problem: string): void => {
    if (!holds) problems.push(`compose: ${problem}`);
  };
  const services = compose.services ?? {};
  const networksOf = (name: string): string[] => {
    const networks = services[name]?.networks ?? [];
    return (Array.isArray(networks) ? networks : Object.keys(networks)).toSorted();
  };
  for (const [name, {image = '', ports, environment = {}}] of Object.entries(services)) {
    if (name !== 'proxy') demand(ports === undefined, `${name} must not publish a port`);
    demand(/@sha256:[0-9a-f]{64}$/.test(image), `the image of ${name} must be pinned by digest`);
    for (const [variable, value] of Object.entries(environment)) {
      if (/SECRET|PASSWORD/.test(variable)) {
        demand(/^\$\{[A-Z0-9_]+:\?\}$/.test(value), `${variable} of ${name} must come from the environment, and be demanded`);
        demand(name !== 'proxy', `the proxy must not be given ${variable}`);
      }
    }
  }
  const ports = services['proxy']?.ports ?? [];
  demand(ports.includes('443:443/tcp') && ports.includes('443:443/udp'), 'port 443 must be published over TCP and UDP');

  const internal = (name: string): boolean => compose.networks?.[name]?.internal === true;
  demand(networksOf('service').join() === 'app' && internal('app'), 'the service must be on the internal network app only');
  demand(networksOf('dex-db').join() === 'database' && internal('database'), 'the database must be on the internal network database only');
  const reach = (network: string): string => Object.keys(services).filter(name => networksOf(name).includes(network)).sort().join();
  demand(reach('app') === 'proxy,service', 'only the proxy may share a network with the service');
  demand(reach('database') === 'dex-1,dex-2,dex-db', 'only Dex may share a network with its database');

  const app = services['proxy']?.networks;
  const address = app === undefined || Array.isArray(app) ? undefined : app['app']?.ipv4_address;
  const environment = services['service']?.environment ?? {};
  const planetData = environment['PGS_PLANET_DATA'];
  demand(
    planetData !== undefined && (services['service']?.volumes ?? []).some(volume => volume.endsWith(`:${planetData}:ro`)),
    'the service must be given planet data, and PGS_PLANET_DATA must be where it is mounted',
  );
  demand(address !== undefined && environment['PGS_PROXY_ADDRESSES'] === address, 'PGS_PROXY_ADDRESSES must be the proxy’s fixed address');
  return problems;
}

function checkEnvExample({envExample, compose, dex}: DeploymentFiles): string[] {
  const problems: string[] = [];
  const example = parseEnv(envExample) as Record<string, string>;
  for (const [name, value] of Object.entries(example)) {
    if (value !== '') problems.push(`.env.example: ${name} must not have a value`);
  }
  const wanted = new Set([...compose.matchAll(/\$\{([A-Z0-9_]+)/g)].map(match => match[1]!));
  for (const name of wanted) if (!(name in example)) problems.push(`.env.example: ${name} is missing`);
  for (const name of Object.keys(example)) if (!wanted.has(name)) problems.push(`.env.example: nothing reads ${name}`);

  // Dex takes an unset variable for an empty value and says nothing.
  const given = (Bun.YAML.parse(compose) as Compose).services?.['dex-1']?.environment ?? {};
  const uncommented = dex.replace(/#.*$/gm, '');
  for (const [, name] of uncommented.matchAll(/(?:\$|secretEnv: )([A-Z][A-Z0-9_]+)/g)) {
    if (!(name! in given)) problems.push(`compose: Dex reads ${name} and is not given it`);
  }
  return problems;
}

/** What else must hold before the first start: real names, a recorded launch, nothing left empty. */
export function checkLaunch(files: DeploymentFiles, env: Record<string, string | undefined>): string[] {
  const problems: string[] = [];
  const launch = JSON.parse(files.launchValues) as LaunchValues;
  const dex = Bun.YAML.parse(files.dex) as DexConfig;
  for (const name of Object.keys(parseEnv(files.envExample))) {
    if ((env[name] ?? '') === '') problems.push(`environment: ${name} has no value`);
  }
  if (`https://${env['PLANET_AUTH_HOST']}` !== launch.issuer) {
    problems.push(`environment: PLANET_AUTH_HOST is not the host of the recorded issuer ${launch.issuer}`);
  }
  const redirect = dex.staticClients?.[0]?.redirectURIs?.[0] ?? '';
  if (`https://${env['PLANET_PLAY_HOST']}/auth/callback` !== redirect) {
    problems.push(`environment: PLANET_PLAY_HOST is not the host Dex sends browsers back to (${redirect})`);
  }
  for (const address of [launch.issuer, redirect]) {
    if (/\/\/([^/]*\.)?example\.(com|net|org)(\/|$)/.test(address)) problems.push(`${address} is still a placeholder`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(launch.recordedOn ?? '')) {
    problems.push('launch-values.json: recordedOn must be the day the values became permanent');
  }
  return problems;
}

if (import.meta.main) {
  const {values} = parseArgs({options: {launch: {type: 'boolean', default: false}, env: {type: 'string'}}});
  const files = readDeployment();
  const problems = checkDeployment(files);
  if (values.launch) {
    problems.push(...checkLaunch(files, values.env === undefined ? process.env : parseEnv(readFileSync(values.env, 'utf8'))));
  }
  for (const problem of problems) console.error(problem);
  console.log(problems.length === 0 ? 'deploy/ is consistent' : `${problems.length} problems in deploy/`);
  process.exit(problems.length === 0 ? 0 : 1);
}
