# Hosting, transport and identity

## Recommendation
Host the viewer and service on one origin, behind a reverse proxy that speaks HTTP/3 to browsers. Sign users in with OpenID Connect, performed by the service, using Dex as a broker for many providers. Give the browser a session cookie, never tokens.

```
Browser -- HTTP/3 over QUIC (or HTTP/2 fallback) --> Proxy -- HTTP/1.1, private network --> Bun service

Sign-in:  Bun service <-- OpenID Connect --> Dex <--> GitHub, Discord (more later)
```

## Why QUIC fits
Streaming terrain means many independent downloads, where new requests matter more than old ones.

- A lost packet delays only the products it carried. With HTTP/2 over TCP it holds up everything on the connection.
- Aborting one stale patch does not disturb the others.
- Connections open in fewer round trips and can survive a change of network where client and server support it.

QUIC does not shorten the distance to the server or make generation faster. On a clean connection the gain may be small, so measure it against HTTP/2 with and without packet loss.

## Which way to use QUIC
Browsers do not give pages raw QUIC. There are two routes:

| Option | Strengths | Costs | Decision |
|---|---|---|---|
| HTTP/3 with fetch | Same code on every HTTP version; caching, cookies, compression and tools work; automatic fallback | Request/response, plus a one-way event stream | **Use** |
| WebTransport | Two-way streams and unreliable datagrams | Needs its own request, cache, sign-in and fallback layers; Bun documents no server support | Not now |
| WebSocket | Simple and widely supported | Runs over TCP in common deployments; one ordered stream | Not needed |

WebTransport reached all major browsers in March 2026 with Safari 26.4: https://webrtc.ventures/2026/04/webtransport-is-now-baseline-what-it-means-for-real-time-media/. Reconsider it if simultaneous players need frequent position updates, where dropping old data beats waiting for it.

## Where HTTP/3 ends
Bun has HTTP/3 support, but its documentation calls it experimental: https://bun.com/docs/runtime/http/server. The release that introduced it advised against production use: https://bun.com/blog/bun-v1.3.14.

Let a mature proxy handle public traffic. Caddy enables HTTP/3 by default and manages certificates: https://ma.ttias.be/running-http3-with-caddy-2026/. A managed load balancer or CDN with HTTP/3 also works. The final hop is short, so HTTP/1.1 there costs little. Re-evaluate direct HTTP/3 when Bun drops the experimental label.

A local test on Bun 1.5.0 sent 100 simultaneous 36 KB products, an edit by POST and a live event stream over both HTTP/1.1 and HTTP/3. All data arrived intact and events arrived as they were sent. This shows the protocol design works on both; it does not show production reliability or speed.

A second local test put Caddy 2.11.9 in front of Bun 1.5.0 and exaggerated the network delay between them, to make timing faults common. With default timeouts, 11 of 200 POSTs sent after a pause of about 10 to 15 seconds failed with a 502 error, and a quiet event stream was cut after 12 seconds. With the timeouts listed below, all 200 succeeded and the stream was still open when the test ended at 30 seconds.

**Deployment requirements**
- Open UDP and TCP port 443. If UDP is blocked, browsers fall back without a code change.
- Turn off proxy buffering for the event stream, and send a keep-alive message every 20 seconds. Exempt the stream from Bun's idle timeout with server.timeout(request, 0).
- Set Bun's idleTimeout to 180 seconds and the proxy's keep-alive to Bun to 60 seconds, so that the proxy always closes an idle connection first. By default Bun closes it after 10 seconds while Caddy reuses it for 2 minutes, and a POST sent as it closes fails with a 502 error: https://caddyserver.com/docs/caddyfile/directives/reverse_proxy
- When an edit fails with a 502 error or gets no answer, the client sends it again with the same edit ID. This is safe because the service applies each ID only once.
- Open only one event stream per page. HTTP/1.1 browsers allow few connections per site.
- QUIC early data (0-RTT) can be replayed by an attacker. Leave it off, or permit it only for product GETs. Caddy enables it by default; the server option 0rtt off disables it: https://caddyserver.com/docs/caddyfile/options
- Accept requests at the Bun service only from the proxy, and trust forwarded-address headers only from it.
- Bound how long a sign-out takes to reach an open event stream in another region. Either push session revocations to every region, or re-check the session on the stream at a stated interval; with the 60-second session cache in research note 05, a stream re-check every 30 seconds is the fallback. The checklist item below is written with that bound rather than as an open-ended promise.

## Identity
OpenID Connect answers "who is this user?". OAuth 2 is the authorization framework beneath it. Neither knows who owns a world: that remains the service's own check.

RFC 10017, the August 2026 best-practice standard for browser applications, ranks the backend-for-frontend pattern as the most secure of its three architectures: https://www.rfc-editor.org/rfc/rfc10017.html. This project already has a backend on the same origin, so it fits naturally.

**Sign-in flow**
1. The browser opens the service's login address.
2. The service redirects to Dex, where the user picks a provider, using the Authorization Code flow with PKCE, state and nonce.
3. Dex signs the user in with that provider, then returns its own code. The service exchanges it as a confidential client and checks the ID token's signature, issuer, audience, expiry and nonce.
4. The service looks up the login by **Dex issuer plus subject**, then finds or creates the user it belongs to.
5. The service creates a session, sets a cookie and discards Dex's tokens. The prototype calls no provider API, so it needs neither access nor refresh tokens afterwards.

Use a maintained OpenID Connect library in the service. Do not write the protocol, store passwords, or enable Dex's local password database outside development. Request the openid and federated:id scopes. The second adds the connector ID to the token, so the service can record which provider a login uses: https://dexidp.io/docs/configuration/custom-scopes-claims-clients/. The subject contains it too, but in a format private to Dex.

### Dex
Dex presents one OpenID Connect issuer and connects to other providers behind it: https://dexidp.io/docs/connectors/. The service therefore contains no provider-specific code, and adding a provider is a Dex configuration change.

Provider support varies. Dex currently lists:

| Status | Connectors relevant here |
|---|---|
| Stable | GitHub, LDAP, SAML |
| Beta | Generic OpenID Connect, GitLab, Microsoft, LinkedIn |
| Alpha | Google, generic OAuth 2, Bitbucket Cloud, Gitea |

- Launch with GitHub and Discord, described below. Add other providers later as configuration.
- If Google is added, choose between its own alpha connector and the generic beta one before users arrive, because switching connector IDs changes user subjects.
- Avoid SAML. Dex's repository has warned that the connector is unmaintained and likely vulnerable: https://github.com/dexidp/dex. Reassess only if an organization needs it.
- Require PKCE in Dex, register one confidential client with exact redirect addresses, and pin the Dex version. Release 2.46.1 (October 2026) was current when this was written.

#### GitHub
Use Dex's stable GitHub connector: https://dexidp.io/docs/connectors/github/.

- Leave useLoginAsID off. The default is GitHub's internal ID; usernames can change.
- Set no organizations, so any GitHub user can sign in.
- Dex always asks GitHub for email access. The service does not request email from Dex, so it never receives it. Dex may reject a GitHub account that has no verified primary email.

#### Discord
Dex has no Discord connector, but Discord publishes an OpenID Connect discovery document, so the generic connector applies: https://discord.com/.well-known/openid-configuration. The defaults do not fit:

| Dex default | Problem | Setting |
|---|---|---|
| Requests profile and email | Discord does not list a profile scope, and Dex rejects the login if a requested email is missing | scopes: identify |
| Reads the display name from a "name" claim | Dex rejects the login if the claim is absent, and Discord's claims use other names | userNameKey: sub |

Using sub as the name avoids depending on optional claims. The service does not use provider names; players choose a display name in the application.

These settings come from reading Dex 2.46.1's source and Discord's published endpoints. Community documentation supplied the scope and claim names: https://docs.discord.foundation/topics/oauth2. The configuration below loads in Dex 2.46.1 with unknown fields rejected, refuses sign-in without PKCE, and sends users to GitHub and Discord with the expected settings. That test used placeholder secrets and in-memory storage. **No real Discord login has been tested.** Do that early, alongside milestone 3a, checking that sub is the stable Discord user ID.

#### Starting configuration
```yaml
issuer: https://auth.example.com
storage:
  type: postgres
  config:
    host: dex-db.internal
    database: dex
    user: dex
    password: $DEX_DB_PASSWORD
    ssl:
      mode: verify-full
web:
  http: 0.0.0.0:5556        # reachable only from the proxy
oauth2:
  responseTypes: ["code"]
  skipApprovalScreen: true  # one first-party application
  pkce:
    enforce: true
    codeChallengeMethodsSupported: ["S256"]
enablePasswordDB: false
staticClients:
  - id: planet-service
    name: Planet
    secretEnv: PLANET_CLIENT_SECRET
    redirectURIs:
      - https://play.example.com/auth/callback
connectors:
  - type: github
    id: github              # permanent after launch
    name: GitHub
    config:
      clientID: $GITHUB_CLIENT_ID
      clientSecret: $GITHUB_CLIENT_SECRET
      redirectURI: https://auth.example.com/callback
  - type: oidc
    id: discord             # permanent after launch
    name: Discord
    config:
      issuer: https://discord.com
      clientID: $DISCORD_CLIENT_ID
      clientSecret: $DISCORD_CLIENT_SECRET
      redirectURI: https://auth.example.com/callback
      scopes: ["identify"]
      userNameKey: sub
```

Register separate GitHub and Discord applications for development and production, each with the exact Dex callback address.

**Subjects are permanent.** Dex builds the subject from the provider's user ID and the connector ID. Never rename a connector ID, change the issuer address or change the subject format after launch, or users lose access to their worlds.

**Linking accounts.** The same person signing in through GitHub and Discord receives two subjects. The service keeps its own user ID and a table of linked logins:

- users: userId, created
- logins: issuer, subject, userId, connector (from the federated:id scope), linkedAt
- loginAttempts: random ID, purpose (sign in or link), userId and session when linking, invitation if given, state, nonce, PKCE verifier, result, expiry
- invitations: hash of the code, expiry, userId that used it

To link a second login, the user signs in with it while already signed in, after a recent sign-in with the first. The callback ends a redirect chain that began on another site, so the browser may withhold the Strict session cookie. The callback must not depend on it:

1. When linking starts, the service checks the session and creates a login attempt that records the purpose, user and session. It expires after 10 minutes and works once.
2. The attempt's Lax cookie holds only its random ID. The callback uses it to find the attempt, validates the new login and stores it as pending. Nothing is linked yet.
3. The application asks the user to confirm. That same-site POST carries the session cookie, and the service links the login only if the session is still active and matches the attempt.

Never link automatically because email addresses match: providers differ in how they verify email, and addresses can be reassigned. Do not allow removal of the last login.

**Merging accounts.** People forget which provider they used and end up with two accounts. If the login being linked already belongs to another account, offer to merge the two, because the user has just proved control of both. Show which worlds and logins will move. After the user confirms, move them to the current account, end the other account's sessions and delete it, all in one transaction. If the account then holds more worlds than its cap allows, keep them all but let it create no more. Never merge without that confirmation.

**Invitations.** Until the milestone 10 release, creating an account needs an invitation. Anyone can open a GitHub or Discord account, so sign-in alone does not limit who can start expensive generation, and rate limits only slow strangers down. Use random single-use codes rather than a list of approved people, because someone's Dex subject is not known before their first sign-in. The service takes the code before redirecting to Dex, keeps it with the login attempt and uses it up when the callback creates the account. A new login without a valid code creates nothing.

**Running it.** Use PostgreSQL storage with its own database and at least two Dex instances behind one address. Test sign-in while one instance stops. One Dex location is enough at first: sign-in is infrequent, so distance costs little. Protect the database carefully, since it holds signing keys. Do not expose Dex's gRPC management interface publicly.

**Session rules**
- Cookie: Secure, HttpOnly, SameSite=Strict, path /, no Domain, and a __Host- name prefix. It holds a random session ID only.
- The short-lived cookie for the login attempt must be SameSite=Lax, because the redirect chain back through Dex begins on the provider's site. It holds only the ID of the server-side login attempt.
- Require a custom header and a matching Origin on every POST. SameSite alone is not a complete defense against cross-site requests.
- Issue a new session ID at sign-in. Apply idle and absolute expiry, and delete the session on the server at sign-out.
- An expired session pauses edits and asks for sign-in. Unconfirmed edits wait in browser storage and are sent afterwards, as described in [03-lazy-determinism.md](03-lazy-determinism.md).

**Authorization.** Store an owner for each world and check it on every product, edit, event stream, export and delete. Return the same "not found" response for a missing world and one the user cannot access.

**Deleting a world.** Deletion is owner-only and leaves a tombstone. The tombstone answers like an inaccessible world, keeps counting against the world cap until the world is purged, and outlives the edit retry window, so a resent edit or a stale client cannot reopen what was deleted. Without it, the 30-day retry window is a resurrection path.

**Browser caching.** The browser's own HTTP cache is consulted before any request reaches the service, so "authorize before any cache lookup" is a statement about the service's caches, not the browser's. On a shared browser profile an identical product URL could otherwise return the previous user's bytes. World-scoped responses therefore carry `Cache-Control: private, no-store`; only planet-scoped, unedited products may be cached privately for longer, and a shared or CDN cache stays out of the prototype.

**Local development.** A fixed development user is allowed only when the service listens on the loopback address. Startup fails if sign-in is disabled on any other address.

## Security checklist
Check every item that applies before the first invited user signs in at milestone 3b, and the whole list again before the milestone 10 release.

- [ ] Worlds with the same seed and edit revision never share edited products, and access is checked before any cache lookup on the service
- [ ] A product cached in one user's browser is never served to another user on the same browser profile; world-scoped responses carry `private, no-store`
- [ ] Another user's world cannot be read, edited, exported, streamed, deleted or detected by ID
- [ ] A deleted world cannot be reopened by a resent edit or a stale client, inside or after the edit retry window
- [ ] Altered state, nonce, issuer, audience, signature and expired tokens are rejected
- [ ] Linking works when the callback receives no session cookie, and completes only after confirmation in the session that started it
- [ ] Linking needs both logins, and matching email addresses alone never link accounts
- [ ] Merging accounts needs both logins and explicit confirmation
- [ ] Before release, nobody can create an account or start generation without an invitation, and each code works only once
- [ ] GitHub and Discord sign-in both work for accounts with no public email or display name
- [ ] Dex connector IDs and issuer address match the recorded launch values on every deployment
- [ ] Dex's management interface and database are private
- [ ] Cross-site POSTs are rejected; scripts cannot read the session cookie
- [ ] Sign-out and expiry close open event streams: immediately in the home region, and within the stated bound in every other region
- [ ] Login redirects return only to addresses within the application
- [ ] Oversized edits, imports and request floods meet limits before generation starts, and per-user caps on jobs and worlds hold
- [ ] Unconfirmed edits kept in a browser are never sent for a different user
- [ ] Imported worlds are parsed as data and fully validated
- [ ] Secrets and tokens never appear in logs, URLs or the client bundle
- [ ] The service is unreachable except through the proxy
- [ ] Encrypted backups exist and a restore has been tested

## Open choices
- Hosting provider and region: place the first region near the largest early group of players
- Requirements for several regions are in [05-distribution.md](05-distribution.md)
- Dated external claims in this note — RFC 10017, Dex 2.46.1 and its Discord settings, Bun 1.3.14 and 1.5.0, Caddy 2.11.9, the WebTransport baseline — are listed in [docs/verify-before-implementing.md](../docs/verify-before-implementing.md) and must be re-checked before they are relied on.
