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
 * Throws `EditRequestError` when the service or a proxy answered with a status instead, and
 * anything else when no readable answer came. It must stop when the signal says so.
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
    if (!response.ok) {
      throw new EditRequestError(response.status, `the service answered ${response.status} for edit ${edit.editId}`);
    }
    const parsed = parseEditResponse(await response.json());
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
