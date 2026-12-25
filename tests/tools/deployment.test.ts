// The deployment files agree with each other and with the design, and the check that says so notices
// when they stop. Running them for real is tests/service/deployment-live.ts.
import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {parseEnv} from 'node:util';
import {loadConfig, assertListenAddress} from '@planet/service';
import {checkDeployment, checkLaunch, readDeployment, type DeploymentFiles} from '../../tools/deploy/check.ts';
import {parseCaddyfile} from '../../tools/deploy/caddyfile.ts';

const DEPLOY = resolve(import.meta.dir, '../../deploy');
const files = readDeployment();

/** What the check finds after one replacement, which has to find its place. */
function after(file: keyof DeploymentFiles, from: string, to: string): string[] {
  expect(files[file]).toContain(from);
  return checkDeployment({...files, [file]: files[file].replaceAll(from, to)});
}

test('the committed files are consistent', () => {
  expect(checkDeployment(files)).toEqual([]);
});

describe('the check notices', () => {
  test.each<[string, keyof DeploymentFiles, string, string, RegExp]>([
    ['another issuer', 'dex', 'issuer: https://auth.example.com', 'issuer: https://login.example.com', /recorded one/],
    ['another issuer on record', 'launchValues', 'https://auth.example.com', 'https://login.example.com', /recorded one/],
    ['an issuer with a final slash', 'launchValues', 'auth.example.com', 'auth.example.com/', /final slash/],
    ['a renamed connector', 'dex', 'id: discord', 'id: discord-2', /connectors/],
    ['a connector of another type', 'dex', 'type: github', 'type: oauth', /connectors/],
    ['a connector that returns elsewhere', 'dex', 'auth.example.com/callback', 'play.example.com/callback', /must return to/],
    ['PKCE that is not required', 'dex', 'enforce: true', 'enforce: false', /PKCE/],
    ['more grants', 'dex', '["authorization_code"]', '["authorization_code", "password"]', /grant/],
    ['local passwords', 'dex', 'enablePasswordDB: false', 'enablePasswordDB: true', /passwords/],
    ['the management interface', 'dex', 'enablePasswordDB: false', 'enablePasswordDB: false\ngrpc: {addr: "0.0.0.0:5557"}', /gRPC/],
    ['an unverified database', 'dex', 'verify-full', 'require', /certificate/],
    ['a secret in the configuration', 'dex', '$GITHUB_CLIENT_SECRET', 'gho_abc', /environment/],
    ['another callback', 'dex', '/auth/callback', '/api/auth/callback', /auth\/callback/],
    ['a request for a Discord profile', 'dex', '["identify"]', '["identify", "email"]', /identify/],
    ['0-RTT', 'caddyfile', '0rtt off', '', /0-RTT/],
    ['no HTTP/3', 'caddyfile', 'protocols h1 h2 h3', 'protocols h1 h2', /HTTP\/3/],
    ['trusted clients', 'caddyfile', '0rtt off', '0rtt off\ntrusted_proxies static 0.0.0.0/0', /trusted/],
    ['appended addresses', 'caddyfile', 'header_up -Forwarded', 'header_up +X-Forwarded-For {remote_host}', /overwrites/],
    ['a long keep-alive', 'caddyfile', 'keepalive 60s', 'keepalive 2m', /60s/],
    ['a buffered stream', 'caddyfile', 'versions 1.1', 'versions 1.1\n}\nresponse_buffers 1MB\ntransport http {', /buffered/],
    ['a prefix that is kept', 'caddyfile', 'handle_path /api/*', 'handle /api/*', /prefix/],
    ['a moved sign-in', 'caddyfile', 'handle /auth/*', 'handle_path /auth/*', /unchanged/],
    ['a compressed stream', 'caddyfile', 'import service', 'encode gzip\nimport service', /compress/],
    ['a published service', 'compose', 'user: "1000:1000"', 'ports: ["8787:8787"]', /service must not publish/],
    ['a reachable database', 'compose', 'database:\n    internal: true', 'database: {}', /database/],
    ['no UDP', 'compose', '- "443:443/udp"', '', /UDP/],
    ['planet data that is not mounted', 'compose', 'PGS_PLANET_DATA: /planet', 'PGS_PLANET_DATA: /planets', /planet data/],
    ['another proxy address', 'compose', 'PGS_PROXY_ADDRESSES: 172.30.8.2', 'PGS_PROXY_ADDRESSES: 172.30.8.9', /fixed address/],
    ['an image that can change', 'compose', '@sha256:ba54', '', /digest/],
    ['a secret in the compose file', 'compose', '${DEX_DB_PASSWORD:?}', 'hunter2', /environment/],
    ['a variable Dex is not given', 'dex', '$DISCORD_CLIENT_ID', '$DISCORD_ID', /DISCORD_ID/],
    ['a value in the example', 'envExample', 'GITHUB_CLIENT_SECRET=', 'GITHUB_CLIENT_SECRET=x', /must not have a value/],
    ['a variable the example lacks', 'envExample', 'DEX_DB_PASSWORD=', '', /DEX_DB_PASSWORD is missing/],
  ])('%s', (_what, file, from, to, problem) => {
    expect(after(file, from, to).join('\n')).toMatch(problem);
  });
});

describe('before a launch', () => {
  const env = Object.fromEntries(Object.keys(parseEnv(files.envExample)).map(name => [name, 'filled-in']));
  const hosts = {PLANET_PLAY_HOST: 'play.planet.test', PLANET_AUTH_HOST: 'auth.planet.test'};
  const decided: DeploymentFiles = {
    ...files,
    dex: files.dex.replaceAll('example.com', 'planet.test'),
    launchValues: files.launchValues.replace('example.com', 'planet.test').replace('null', '"2027-01-31"'),
  };

  test('what is committed is not ready, and says why', () => {
    const problems = checkLaunch(files, {}).join('\n');
    for (const name of Object.keys(env)) expect(problems).toContain(`${name} has no value`);
    expect(problems).toContain('https://auth.example.com is still a placeholder');
    expect(problems).toContain('recordedOn');
  });

  test('a complete one is ready', () => {
    expect([...checkDeployment(decided), ...checkLaunch(decided, {...env, ...hosts})]).toEqual([]);
  });

  test('host names have to be the configured ones, and no value is printed', () => {
    const secret = 'do-not-print-me';
    const problems = checkLaunch(decided, {...env, ...hosts, PLANET_AUTH_HOST: 'other.test', GITHUB_CLIENT_ID: '', DEX_DB_PASSWORD: secret});
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).not.toContain(secret);
  });
});

test('the service accepts the environment the compose file gives it', () => {
  const compose = Bun.YAML.parse(files.compose) as {services: {service: {environment: Record<string, string>}}};
  const values: Record<string, string> = {PLANET_PLAY_HOST: 'play.example.com', PLANET_AUTH_HOST: 'auth.example.com', PGS_OIDC_CLIENT_SECRET: 's'};
  const env = Object.fromEntries(
    Object.entries(compose.services.service.environment).map(([name, value]) => [
      name,
      value.replace(/\$\{([A-Z_]+):\?\}/g, (_, variable: string) => values[variable]!),
    ]),
  );
  const config = loadConfig(env, 4);
  expect(() => assertListenAddress(config)).not.toThrow();
  expect(config.signIn).toEqual({
    issuer: 'https://auth.example.com',
    clientId: 'planet-service',
    clientSecret: 's',
    publicOrigin: 'https://play.example.com',
  });
  expect(config.proxyAddresses).toEqual(['172.30.8.2']);
  // Every name it is given is one it reads: a misspelt one would be ignored without a word.
  const source = readFileSync(resolve(DEPLOY, '../src/service/config.ts'), 'utf8');
  for (const name of Object.keys(env)) expect(source).toContain(`'${name}'`);
});

test('no committed file in deploy/ holds a key or a filled-in environment', () => {
  const git = Bun.spawnSync(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '.'], {cwd: DEPLOY});
  const listed = git.success ? git.stdout.toString().trim().split('\n') : readdirSync(DEPLOY, {recursive: true}).map(String);
  expect(listed.filter(path => /\.(pem|key)$|(^|\/)\.env$/.test(path))).toEqual([]);
  for (const path of listed) expect(readFileSync(join(DEPLOY, path), 'utf8')).not.toContain('PRIVATE KEY-----');
});

describe('the Caddyfile reader', () => {
  test('reads words, comments, blocks and snippets', () => {
    const text = '(shared) {\n\tb "two words" # not this\n}\n{\n\ta\n}\nhost {\n\timport shared\n}\n';
    expect(parseCaddyfile(text)).toEqual([
      {words: [], body: [{words: ['a'], body: []}]},
      {words: ['host'], body: [{words: ['b', 'two words'], body: []}]},
    ]);
  });

  test('refuses what it cannot follow', () => {
    expect(() => parseCaddyfile('a {\n')).toThrow(/not closed/);
    expect(() => parseCaddyfile('}\n')).toThrow(/not opened/);
    expect(() => parseCaddyfile('a {\nimport gone\n}\n')).toThrow(/no snippet/);
  });
});
