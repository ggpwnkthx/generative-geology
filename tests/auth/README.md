# auth

Sign-in, invitations, authorization, sessions. The tests run a real service against `fake-issuer.ts`,
an OpenID Connect issuer on loopback that signs real tokens and can be told to forge them.

| File | Shows |
|---|---|
| `tokens.test.ts` | Sign-in, altered answers and tokens, callbacks, return addresses |
| `invitations.test.ts` | One account per invitation, nothing for anonymous requests, the operator's command, no secrets in logs |
| `access.test.ts` | A second user and deleted worlds against every endpoint; requests from other sites |
| `linking.test.ts` | Linking, merging, removing a login |
| `sessions.test.ts` | Cookies, how sessions end, streams that end with them, the issuer being down |
| `limits.test.ts` | Several users at once: floods, job slots, edits, egress, worlds, sign-ins by address, what `/health` tells |
| `startup.test.ts` | Configuration, listening addresses, the proxy, and the service without sign-in |

No real provider is tested here. The real Discord sign-in, `discord.test.ts`, needs credentials.
