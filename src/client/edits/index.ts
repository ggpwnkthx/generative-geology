// Edits on their way to the service: the queue, where they wait, and how tabs share it.
export {IndexedDbEditStorage, type IndexedDbPlatform} from './indexeddb.ts';
export {
  DEFAULT_BACKOFF,
  DEFAULT_EDIT_TIMEOUT_MS,
  EDIT_RETRY_WINDOW_MS,
  EditQueue,
  MAX_UNANSWERED_EDITS,
  unconfirmedEdits,
  type EditQueueOptions,
  type EditQueueState,
  type EditSettlement,
} from './queue.ts';
export {MemoryEditStorage, type EditStorage, type EditStorageChange, type StoredEdit} from './storage.ts';
export {BrowserTabs, MemoryTabs, type EditTabs, type TabLink, type TabMessage} from './tabs.ts';
export {
  EditRequestError,
  editTransport,
  PageOutOfDateError,
  type EditTransport,
  type EditTransportOptions,
  type OutgoingEdit,
} from './transport.ts';
