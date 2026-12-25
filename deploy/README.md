# Deployment runbook

How to bring up the hosted service: the proxy, the service and Dex, behind one address for players and
one for sign-in.

**Nothing here has been deployed.** No provider, domain or credentials have been chosen. The proxy and
Dex configurations have been run on loopback, see *What has been checked*. `compose.yaml` **has not been
run**: there was no container runtime where it was written.

**Do not invite players yet.** Accounts, invitations, sessions and worlds are in the service's memory
until sprint 21. Every restart of the service loses all of them.

## What is here

| File | What it is |
|---|---|
| `proxy/Caddyfile` | The proxy: HTTP/3, HTTP/2 and HTTP/1.1, certificates, the viewer's files, `/api` and `/auth/` |
| `dex/config.yaml` | Dex: one issuer, GitHub and Discord |
| `dex/launch-values.json` | The issuer and the connector IDs, **permanent after launch** |
| `compose.yaml` | The whole stack on one machine |
| `.env.example` | The names of all values that are chosen or secret |

```
                     443 tcp+udp, 80 tcp
Browser ───────────────────► proxy ──HTTP/1.1──► service       network app, internal
                               └────HTTP/1.1──► dex-1, dex-2   network identity
                                                  └──TLS──► dex-db   network database, internal
```

`https://<play host>/api/…` reaches the service without `/api`, `https://<play host>/auth/…` unchanged,
and everything else there is a file of the viewer. `https://<auth host>` is Dex. The service gets a
request only from the proxy, and believes `X-Forwarded-For` only from there.

## What a person has to do

The rest of this file explains each step.

1. Choose a hosting provider, a region and a machine.
2. Choose a domain and two host names in it. **The sign-in host name is permanent.**
3. Point DNS at the machine and open TCP 80, TCP 443 and **UDP 443**.
4. Register an OAuth application with GitHub and one with Discord.
5. Replace the placeholder names in the committed files, record the launch, and commit.
6. Make the secrets and the database's certificate, on the machine.
7. Build, check and start.
8. Check it from outside.
9. Create an invitation and sign in, with GitHub and with Discord.
10. Set up backups, and restore one as a test.

## Steps

### 1. Machine

Linux on x64 or ARM64 with Docker Engine and Compose, near the first players (note 04, *Open
choices*). `docs/numbers.md` has the assumed prices. Let quic-go, which Caddy uses, have the UDP buffers
it asks for, or HTTP/3 is slower than it could be:

```
printf 'net.core.rmem_max=7500000\nnet.core.wmem_max=7500000\n' | sudo tee /etc/sysctl.d/60-quic.conf
sudo sysctl --system
```

### 2. Names

One for the viewer and the service, like `play.example.com`, and one for sign-in, like
`auth.example.com`. A user's identity is built from the issuer's address and the connector ID. If either
changes after launch, everyone loses their worlds. Choose a domain you will keep.

### 3. DNS and firewall

`A` records for both names, and `AAAA` only if the machine really is reachable over IPv6. Open TCP 80 and
443 and UDP 443, in the provider's firewall as well as on the machine. With UDP closed everything works,
but over HTTP/2. Do not put a CDN or another proxy in front: the prototype has no shared cache, and Caddy
would take that proxy's address for the player's.

### 4. OAuth applications

Separate ones for development and production. In each, the return address is exactly
`https://<auth host>/callback` — Dex's address, not the service's.

| Provider | Where | Notes |
|---|---|---|
| GitHub | Settings → Developer settings → OAuth Apps | An *OAuth App*, not a *GitHub App*. Homepage: `https://<play host>` |
| Discord | https://discord.com/developers/applications → OAuth2 | No bot, no privileged intents. Then follow [docs/reviews/discord-signin.md](../docs/reviews/discord-signin.md), on the development application first |

### 5. Permanent values

Replace `auth.example.com` and `play.example.com`:

- `dex/launch-values.json`: `issuer`, and `recordedOn`, the day of the launch
- `dex/config.yaml`: `issuer`, the client's `redirectURIs`, and `redirectURI` of both connectors

Commit the change. `bun tools/deploy/check.ts` fails if the two files differ, and so does the test suite.
From then on never change the issuer, a connector's `id` or its `type`. Adding a connector is safe: add it
to both files. For a development stack, use other names on a branch and leave `recordedOn` at `null`;
`--launch` then reports that one problem.

### 6. Secrets

On the machine only:

```
cd deploy
cp .env.example .env && chmod 600 .env     # then fill in every line
```

`PGS_OIDC_CLIENT_SECRET` and `DEX_DB_PASSWORD` are each `openssl rand -hex 32`. Compose gives each
container only the values it needs; the proxy gets no secret.

Dex refuses a database whose certificate it cannot verify, so the database needs one:

```
mkdir -p dex/tls && cd dex/tls && umask 077
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj '/CN=dex-db authority' \
  -keyout ca.key -out db-ca.pem
openssl req -newkey rsa:2048 -nodes -subj '/CN=dex-db.internal' \
  -addext 'subjectAltName=DNS:dex-db.internal' -keyout db.key -out db.csr
openssl x509 -req -in db.csr -CA db-ca.pem -CAkey ca.key -days 3650 -copy_extensions copy -out db.pem
rm ca.key db.csr
chmod 644 db-ca.pem db.pem
sudo chown 999 db.key      # the postgres user of the image; PostgreSQL refuses a key others can read
```

`.gitignore` covers `.env`, `*.pem` and `*.key`. With a managed PostgreSQL instead, change `host` and
`caFile` in `dex/config.yaml`, remove `dex-db` from the compose file, and keep `verify-full`.

### 7. Build, check, start

From the repository root, with the pinned Bun 1.5.0:

```
bun install --frozen-lockfile
bun run build
bun tools/deploy/check.ts --launch --env deploy/.env
docker compose -f deploy/compose.yaml config -q
docker compose -f deploy/compose.yaml up -d
docker compose -f deploy/compose.yaml logs -f
```

Expect `certificate obtained successfully` from the proxy for both names, `listening on` from both Dex
instances, and `service listening on http://0.0.0.0:8787` from the service. While you are trying things
out, use Let's Encrypt's staging authority (`acme_ca` in the Caddyfile's global block): the real one
limits how often it issues.

The compose file has never been started, so look first at what could not be checked: that PostgreSQL can
read `db.key`, that the service can write its socket in `/run/planet`, and that both Dex instances reach
the database.

### 8. Check from outside

From another machine, on another network:

| Check | Expect |
|---|---|
| `curl -sI https://<play host>/` | 200, and `alt-svc: h3=":443"` |
| `curl --http3-only -s https://<play host>/api/health` (a curl built with HTTP/3) | 200. A time-out means UDP 443 is closed |
| The browser's network panel, *Protocol* column, after a reload | `h3` |
| The same with UDP 443 blocked on your side | `h2`, and everything works |
| `curl https://<auth host>/.well-known/openid-configuration` | `issuer` exactly as recorded |
| `curl -s -o /dev/null -w '%{http_code}' https://<play host>/api/products` | 401 |
| `nc -vz <machine> 8787`, and the same for 5556, 5557, 5432 and 2019 | Refused, or no answer |
| `curl -H 'X-Forwarded-For: 127.0.0.1' https://<play host>/api/health` | `"debug":{"allowed":false}` |
| An open world left alone for 5 minutes, then a dig | The stream is still open, and the edit succeeds |

Docker can hide where a connection came from, for example from IPv6 clients when its networks have none.
Limits per address would then treat everyone as one. Before relying on the address, capture a request on
the network `app` with `tcpdump` and compare its `X-Forwarded-For` with the address you came from.

### 9. Invite and sign in

```
docker compose -f deploy/compose.yaml exec service bun /app/main.js invite 48
```

It prints one code, usable once within 48 hours. It is not logged, so copy it now. The viewer has no
sign-in page yet. Until it has, open `https://<play host>/` and run this in the browser's console:

```js
const answer = await fetch('/auth/login', {
  method: 'POST',
  headers: {'x-planet-request': '1'},
  body: JSON.stringify({invitation: prompt('Invitation')}),
});
location.href = (await answer.json()).redirect;
```

Then `/auth/session` answers with a user ID. Someone who has an account opens `/auth/login`.

Sign in once with each provider, and with accounts that have no public email address or display name.
Record Discord in `docs/reviews/discord-signin.md`. Then go through the security checklist in research
note 04.

### 10. Backups

Dex's database holds its signing keys and refers to nothing else, so a backup is as secret as `.env`:
encrypt it.

```
docker compose -f deploy/compose.yaml exec -T dex-db pg_dump -U dex -Fc dex | <encrypt> > dex.dump
```

Losing that database costs only the sign-ins in progress: the issuer and the connectors are in the
committed configuration, and subjects are computed from the provider's user ID, not stored. Keep a copy
of `.env` in a password manager. The service has nothing to back up until sprint 21.

## Running it

| To | Do | Costs |
|---|---|---|
| Release a new version | `bun run build`, then `docker compose restart service proxy` | **All accounts, invitations, sessions and worlds**, until sprint 21 |
| Change the Caddyfile | Edit, commit, `docker compose restart proxy`. There is no reload, because the administration endpoint is off | Open streams reconnect |
| Change Dex | Edit, commit, restart `dex-1`, wait until it listens, then `dex-2` | Nothing: one instance is enough |
| Change a provider's secret | New secret at the provider, `.env`, `docker compose up -d dex-1`, then `dex-2` | Sign-ins through it, in between |
| Change the client secret | `.env`, then `docker compose up -d dex-1 dex-2 service` | As a new version |
| Update an image | New tag **and** digest in `compose.yaml`; repeat the local run with that version first | As for the container |

| What you see | Likely reason |
|---|---|
| 502 on `/api` and `/auth` | The service is down. The client sends edits again with the same ID |
| 403 `requests are accepted from the proxy only` | `PGS_PROXY_ADDRESSES` is not the proxy's address in the network `app` |
| 403 on every POST | The page's origin is not `PGS_PUBLIC_ORIGIN` |
| 503 on `/auth/login` | The service cannot reach the issuer: Dex is down, or the auth host does not lead to the proxy inside the network `app` |
| 400 after signing in, `the login was refused` in the service's log | The client secret or the issuer differ between Dex and the service |
| Dex: `Unregistered redirect_uri` | `redirectURIs` is not `https://<play host>/auth/callback` |
| New sign-ins fail and players go on | Dex or its database is down. Sessions do not need them |

The proxy logs failures and not requests, and cuts the query off their addresses, because a callback's
holds a one-time code. Dex logs each sign-in with a user ID and the connector, without a name or email
address. Whoever adds a request log has to do the same with it.

## What has been checked

On 2026-12-25, on x64 Linux, without containers and without a public name:

| What | How |
|---|---|
| The files agree with each other and with the design | `bun test tests/tools/deployment.test.ts`; needs no download |
| `caddy validate`, HTTP/3, fallback, streams, pauses, forged headers, what is logged | `tests/service/deployment-live.ts`, Caddy 2.11.9 |
| Dex loads the configuration; PKCE and return addresses are enforced; both connectors lead to their provider; the service signs a user in through it | The same, Dex 2.46.1 with a third, mock connector |
| Two Dex instances share PostgreSQL over verified TLS; sign-in works with one stopped; sessions work with both stopped | The same, PostgreSQL 18.7 |
| The compose file is well-formed, and refuses to start with a value missing | `docker compose config`, Compose 5.8.1 |

[Decision 0003](../docs/decisions/0003-transport.md) has the measurements and what they do not show.

**Not checked:** a container of any kind; a public certificate; a real firewall or network; a login at
GitHub or Discord; ARM64; the commands in steps 1 and 10.

### Repeat the local run

Keep the programs outside the repository.

- **Caddy:** `caddy_2.11.9_linux_amd64.tar.gz` and `caddy_2.11.9_checksums.txt` from
  https://github.com/caddyserver/caddy/releases/tag/v2.11.9, compared with `sha512sum -c`.
- **Dex** publishes no programs, only images. With Docker, `docker create` and `docker cp` take
  `/usr/local/bin/dex` out of the image pinned in `compose.yaml`. Without it, fetch the manifest and the
  layers from `ghcr.io/v2/dexidp/dex/` and compare each with its SHA-256 digest, as was done here.
- **PostgreSQL**, optional: any 18 with `bin/` and `lib/`. The npm package
  `@embedded-postgres/linux-x64` was used; it is not an official build.
- **Chromium**, optional: `bunx playwright install chromium`, in `tests/`.

```
bun run build
bun tests/service/deployment-live.ts --caddy <caddy> --dex <dex> --postgres <directory> --chromium <chromium>
```

It takes a minute and a half, most of it waiting for idle connections to time out. It asks Discord for its
public discovery document and otherwise stays on this machine; nothing is registered and nobody signs in
at a provider. The names `play.localhost` and `auth.localhost` have to resolve to loopback, as they do with
systemd.
