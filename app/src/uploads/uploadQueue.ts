import AsyncStorage from '@react-native-async-storage/async-storage';

import { uploadPage } from '../api/collections';

const DEFAULT_STORAGE_KEY = 'openarchivist.uploadQueue';
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 5000;

export type QueuedUpload = {
  id: string;
  collectionId: string;
  imageUri: string;
  scannedBy: string;
  attempts: number;
};

type UploadQueueOptions = {
  maxAttempts?: number;
  retryDelayMs?: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** An AsyncStorage-backed array that is read once and then mutated in place. */
function persistedList(storageKey: string) {
  let loading: Promise<QueuedUpload[]> | undefined;

  // Every caller shares one read, so none can see (and then overwrite) a list
  // that hasn't finished loading.
  function load(): Promise<QueuedUpload[]> {
    loading ??= AsyncStorage.getItem(storageKey)
      .then((raw): QueuedUpload[] => (raw ? JSON.parse(raw) : []))
      .catch((error) => {
        loading = undefined;
        throw error;
      });
    return loading;
  }

  async function save(): Promise<void> {
    await AsyncStorage.setItem(storageKey, JSON.stringify(await load()));
  }

  return { load, save };
}

/**
 * A persisted FIFO queue of page uploads. Enqueueing returns as soon as the item
 * is saved; uploads and retries happen in the background, one at a time so pages
 * reach the server in scan order. Delivery is at-least-once: if the response to
 * a successful upload is lost, the retry adds the page a second time.
 */
export function createUploadQueue(storageKey: string, options: UploadQueueOptions = {}) {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const pending = persistedList(storageKey);
  // Uploads that used up their retries are kept so the UI can report them.
  const failed = persistedList(`${storageKey}.failed`);
  const listeners = new Set<() => void>();
  let processing = false;

  async function processQueue(): Promise<void> {
    if (processing) return;
    processing = true;
    try {
      const queue = await pending.load();
      while (queue.length > 0) {
        const item = queue[0];
        let uploaded = true;
        try {
          await uploadPage(item.collectionId, item.imageUri, item.scannedBy);
        } catch {
          uploaded = false;
          item.attempts += 1;
        }

        const gaveUp = !uploaded && item.attempts >= maxAttempts;
        if (gaveUp) {
          (await failed.load()).push(item);
          await failed.save();
        }
        if (uploaded || gaveUp) queue.shift();
        await pending.save();

        if (uploaded || gaveUp) {
          listeners.forEach((listener) => listener());
        } else {
          await sleep(retryDelayMs);
        }
      }
    } finally {
      processing = false;
    }
  }

  /** Starts draining the queue in the background, e.g. after an app restart. */
  function resume(): void {
    processQueue().catch((error) => console.warn('Upload queue stopped', error));
  }

  return {
    resume,

    async enqueue(collectionId: string, imageUri: string, scannedBy: string): Promise<void> {
      const queue = await pending.load();
      queue.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        collectionId,
        imageUri,
        scannedBy,
        attempts: 0,
      });
      await pending.save();
      resume();
    },

    async getPendingCount(collectionId: string): Promise<number> {
      return (await pending.load()).filter((item) => item.collectionId === collectionId).length;
    },

    /** Calls `listener` whenever an upload finishes or is given up on. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Items that exhausted all retry attempts for the given collection. */
    async getFailedUploads(collectionId: string): Promise<QueuedUpload[]> {
      return (await failed.load()).filter((item) => item.collectionId === collectionId);
    },

    /** Dismisses previously-surfaced permanent failures for a collection. */
    async clearFailedUploads(collectionId: string): Promise<void> {
      const items = await failed.load();
      const kept = items.filter((item) => item.collectionId !== collectionId);
      items.splice(0, items.length, ...kept);
      await failed.save();
    },
  };
}

export const uploadQueue = createUploadQueue(DEFAULT_STORAGE_KEY);
