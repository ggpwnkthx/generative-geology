# Protocol

The wire protocol shared by the service and the client: product keys, the shapes of every request
and response, and the event stream. Nothing here touches a platform API — no `fetch`, no `Headers`,
no `Buffer` — so the same code validates a request in the service and a response in a browser, and
the protocol cannot come to depend on which HTTP version carries it.

## What it defines

| Path | What it holds |
|---|---|
| `version.ts` | `PROTOCOL_VERSION`, the header names and the identifier alphabet |
| `revision.ts` | `(epoch, sequence)`, its comparison, and its one text form |
| `products.ts` | Product references, identities and cache keys |
| `edits.ts` | The edit request and response, what of a request is read whatever its version, and the predecessor's wire form |
| `edit-schemas.ts` | The operation, which is the core's dig in metres, the edit schema versions this build accepts, and how each becomes today's operation. It says what is due when a version is added |
| `cavities.ts` | The bricks natural cavities may open under a cell |
| `events.ts` | The stream's messages and their server-sent-event framing |
| `worlds.ts` | World creation and the world description |
| `base64.ts` | Canonical base64, for the product bytes an edit response carries |
| `timing.ts` | The `Server-Timing` header |
| `numbers.ts` | The integer ranges the parsers accept |

## Keys

A product no edit has touched is keyed by its planet; one an edit has touched is keyed by its world
and its product revision. The two carry distinct prefixes, so they cannot be confused:

```
p:<planetId>:<type>:<id>:<channels>
w:<worldId>:<type>:<id>:<channels>:<epoch>.<sequence>
```

The text is canonical — decimal digits without leading zeros, no `-0`, channels in the encoding's
own order — so one key has exactly one spelling, and `parseProductKey` refuses anything else. A key
can therefore be compared, logged and used as a map entry without a second normalization step.

The minimum world revision a request needs travels in a header and is not part of the key.

## Parsers

Every message has a parser that returns `{ok: true, value}` or `{ok: false, error}`, and every
parser refuses rather than guesses: an unknown protocol version, an unsupported edit schema
version, an identifier outside its alphabet, a field outside its range, bytes that are not
canonical base64. The service uses them on the way in and the client on the way out, so neither
side can accept a message the other would not have sent.

An edit is the one message that must outlive the version it was written in, because a browser may hold it
for 30 days. So `parseEditIdentity` reads its two ids whatever the version, and `unknownEditVersion` tells
an edit of a version this build does not know, which another may, from one that is malformed.
