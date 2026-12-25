# Discord sign-in: procedure and result

**Status: not done.** No Discord application is registered and nobody has signed in through Discord.
The section *Result* is empty until somebody has.

## Why it needs a person and a real account

Dex has no Discord connector. `deploy/dex/config.yaml` uses the generic OpenID Connect connector with
two settings that differ from its defaults, chosen by reading Dex's source and Discord's
documentation. What Discord really sends decides whether they are right.

Known without a login, on 2026-12-25:

- Discord's discovery document names the issuer `https://discord.com`, `RS256` and PKCE with `S256`.
- Dex 2.46.1 loads the configuration and sends the browser to
  `https://discord.com/api/oauth2/authorize` with the scopes `openid identify`, PKCE with `S256` and the
  right return address. The address was looked at and not opened.
- Community documentation (docs.discord.foundation) says `sub` is the user's ID and that a display name
  arrives as `nickname` and `preferred_username`, not `name`. Discord's own OAuth2 page does not
  describe the claims.

## Before you start

- A Discord account you may use for a test, and a second one without an email address or with an
  unverified one, if you can get it. Turn on Developer Mode (User Settings → Advanced), so that
  *Copy User ID* appears in the menu of an account.
- A **development** application at https://discord.com/developers/applications, never the production
  one. Under OAuth2, register exactly one redirect: `https://<auth host>/callback`.
- The stack of `deploy/README.md`, running under development host names with that application's ID and
  secret in `deploy/.env`. Do not record a launch date for it.
- An invitation (`deploy/README.md`, step 9).

## Steps

Write down what you see at each step, including what fails. Do not write down secrets, codes, tokens or
the address of a callback.

1. Open `https://<play host>/auth/session`. Expect 401.
2. Start a sign-in with the invitation (`deploy/README.md`, step 9). On Dex's page choose Discord.
3. On Discord's page, read which permissions it asks for. Expect the username, avatar and banner, and
   **no** email address.
4. Allow it. Expect to come back to the viewer's address, and `/auth/session` to answer with a user ID.
5. Open `https://<play host>/auth/logins` and note `connector` (expect `discord`) and `subject`.
6. Decode the subject. It holds Discord's user ID and the connector ID, and is not a secret, but it
   names a person: record whether it matches, not the ID.

   ```
   printf '%s' '<subject>' | basenc --base64url -d 2>/dev/null | strings
   ```

   Expect the ID that *Copy User ID* gives, and `discord`.
7. Sign out, change the account's display name, and sign in again without an invitation. Expect the
   same user ID from `/auth/session`. This is what shows that `sub` is stable.
8. Repeat steps 2 to 5 with the account that has no verified email address and with an account that
   has no display name. Expect both to work.
9. Start a sign-in and press *Cancel* on Discord's page. Expect an error page and no account.
10. Read Dex's log for the time of the test. Expect `login successful` with `connector_id` `discord`,
    and no name or email address.

## If it fails

Dex shows and logs the reason. The likely ones:

| Dex says | Meaning | Do |
|---|---|---|
| `missing "name" claim` | `userNameKey: sub` did not take effect | Compare the file in the container with the committed one |
| `missing "email" claim` | An email scope was asked for | `scopes` must be `["identify"]` |
| A failure to verify the ID token | Discord's token is not what the generic connector expects | Record the message; this is the case the fallback is for |

The fallback of BUILD_PLAN.md is Dex's generic OAuth 2 connector, then a small connector contributed to
Dex. Either may build the subject differently, so choose **before** the first real user signs in.

## Result

| Field | Value |
|---|---|
| Date | |
| Who | |
| Dex version | |
| Where it ran | |
| Permissions Discord asked for (step 3) | |
| Signed in (step 4) | |
| `connector` (step 5) | |
| Subject holds the Discord user ID (step 6) | |
| Same user after a change of name (step 7) | |
| Account without a verified email address (step 8) | |
| Account without a display name (step 8) | |
| Cancelled sign-in (step 9) | |
| Log without personal data (step 10) | |
| Deviations and messages | |
| Verdict | |
