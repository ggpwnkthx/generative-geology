// One edit on its way to the service, and what the answer teaches the client.
//
// The queue has to tell a refusal from a fault: a 401 pauses it, a 502 is sent again. So this
// reports the status, where `ProductClient.postEdit` only says that the request failed. What the
// answer carries — the index changes and the rebuilt products — goes to the client all the same.
import {HEADERS, parseEditResponse, PROTOCOL_VERSION, type EditRequest, type EditResponse} from '@planet/protocol';
import type {ProductClient} from '../requests/client.ts';

/** An edit as the queue hands it over. */
export type OutgoingEdit = Omit<EditRequest, 'protocolVersion' | 'worldId'>;

/**
 * Sends one edit and returns the service's answer.
 *
 * Throws `PageOutOfDateError` when the service speaks another version than this page,
 * `EditRequestError` when it or a proxy answered with a status instead, and anything else when no
 * readable answer came. It must stop when the signal says so.
 */
export type EditTransport = (edit: OutgoingEdit, signal: AbortSignal) => Promise<EditResponse>;

/** The service, or a proxy before it, answered an edit with an HTTP error. */
export class EditRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'EditRequestError';
    this.status = status;
  }
}

/**
 * The page and the service have different versions of the protocol or of the edit schema. The service
 * did not say what became of the edit, or said it in a way this page cannot read.
 */
export class PageOutOfDateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageOutOfDateError';
  }
}

/** What the service answers to an edit in a version it does not know. */
const UNKNOWN_VERSION = 426;

/** True for a message that says it is in another version of the protocol. */
function speaksOtherVersion(body: unknown): boolean {
  const version = (body as {protocolVersion?: unknown} | null)?.protocolVersion;
  return typeof version === 'string' && version !== PROTOCOL_VERSION;
}

/** The header every POST carries, which a page of another site cannot send. */
const REQUEST_HEADER = {[HEADERS.request]: '1'};

export type EditTransportOptions = {
  readonly baseUrl: string;
  /** The client of the world the edits are for. It learns what each answer says. */
  readonly client: Pick<ProductClient, 'worldId' | 'applyEditResponse' | 'recordBytesSent'>;
  /** Injected for tests; the platform `fetch` by default. */
  readonly fetch?: typeof fetch | undefined;
};

/** Posts edits to the service over HTTP. */
export function editTransport(options: EditTransportOptions): EditTransport {
  const {client} = options;
  const url = `${options.baseUrl.replace(/\/$/, '')}/edits`;
  return async (edit, signal) => {
    const body = JSON.stringify({protocolVersion: PROTOCOL_VERSION, worldId: client.worldId, ...edit});
    client.recordBytesSent(body.length);
    const init = {method: 'POST', headers: {'content-type': 'application/json', ...REQUEST_HEADER}, body, signal};
    // The platform fetch is called where it stands, never through a copy: see `ProductClient`.
    const override = options.fetch;
    const response = await (override === undefined ? fetch(url, init) : override(url, init));
    if (response.status === UNKNOWN_VERSION) {
      throw new PageOutOfDateError(`the service does not know the version of edit ${edit.editId}`);
    }
    if (!response.ok) {
      throw new EditRequestError(response.status, `the service answered ${response.status} for edit ${edit.editId}`);
    }
    const answer: unknown = await response.json();
    // A recorded outcome is given whatever the version of the request, but in the service's own.
    if (speaksOtherVersion(answer)) throw new PageOutOfDateError(`the service answered edit ${edit.editId} in another version`);
    const parsed = parseEditResponse(answer);
    if (!parsed.ok) throw new Error(`the service answered an edit unreadably: ${parsed.error}`);
    if (parsed.value.editId !== edit.editId || parsed.value.worldId !== client.worldId) {
      throw new Error(`the service answered for edit ${parsed.value.editId} instead of ${edit.editId}`);
    }
    // This throws when a rebuilt product is damaged. The edit is then sent again like any other
    // without a readable answer, and the recorded outcome comes back without products.
    await client.applyEditResponse(parsed.value);
    return parsed.value;
  };
}
