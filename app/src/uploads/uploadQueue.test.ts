import AsyncStorage from '@react-native-async-storage/async-storage';
import { waitFor } from '@testing-library/react-native';

import { createUploadQueue } from './uploadQueue';
import * as collectionsApi from '../api/collections';
import { setNickname } from '../identity/nickname';

function fakePage(): collectionsApi.Page {
  return {
    id: 'p1',
    collection_id: 'c1',
    sequence_number: 1,
    image_path: '/data/c1/1.jpg',
    status: 'uploaded',
    scanned_by: 'alice',
    created_at: '2026-01-01T00:00:00',
  };
}

// Waits for the background worker to empty the queue for these collections.
async function drained(queue: ReturnType<typeof createUploadQueue>, ...collectionIds: string[]) {
  await waitFor(async () => {
    for (const id of collectionIds.length ? collectionIds : ['c1']) {
      expect(await queue.getPendingCount(id)).toBe(0);
    }
  });
}

describe('uploadQueue', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('enqueue persists immediately and uploads in the background', async () => {
    const uploadPage = jest.spyOn(collectionsApi, 'uploadPage').mockResolvedValue(fakePage());
    const queue = createUploadQueue('test-queue-1', { retryDelayMs: 10 });

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    await drained(queue);

    expect(uploadPage).toHaveBeenCalledWith('c1', 'file:///page1.jpg', 'alice');
  });

  test('retries a failed upload up to the configured cap, then drops it', async () => {
    const uploadPage = jest
      .spyOn(collectionsApi, 'uploadPage')
      .mockRejectedValue(new Error('network error'));
    const queue = createUploadQueue('test-queue-2', { maxAttempts: 3, retryDelayMs: 10 });

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    await drained(queue);

    expect(uploadPage).toHaveBeenCalledTimes(3);
  });

  test('a later successful attempt removes the item after prior failures', async () => {
    const uploadPage = jest
      .spyOn(collectionsApi, 'uploadPage')
      .mockRejectedValueOnce(new Error('network error'))
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(fakePage());
    const queue = createUploadQueue('test-queue-3', { maxAttempts: 3, retryDelayMs: 10 });

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    await drained(queue);

    expect(uploadPage).toHaveBeenCalledTimes(3);
  });

  test('survives being reconstructed from AsyncStorage (simulated app restart)', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockImplementation(
      () => new Promise(() => {}) // never resolves - simulates an in-flight upload at "restart" time
    );

    const firstInstance = createUploadQueue('test-queue-4', { retryDelayMs: 10 });
    await firstInstance.enqueue('c1', 'file:///page1.jpg', 'alice');
    await firstInstance.enqueue('c1', 'file:///page2.jpg', 'bob');

    // A fresh instance with the same storage key simulates the app
    // restarting and reloading the queue from AsyncStorage.
    const secondInstance = createUploadQueue('test-queue-4', { retryDelayMs: 10 });
    expect(await secondInstance.getPendingCount('c1')).toBe(2);
  });

  test('retains the scanned_by value captured at enqueue time, even if the nickname changes before a retry sends it', async () => {
    const uploadPage = jest
      .spyOn(collectionsApi, 'uploadPage')
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(fakePage());
    const queue = createUploadQueue('test-queue-5', { retryDelayMs: 10 });

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    // Simulate the device's nickname changing after the page was captured
    // but before the (retried) upload actually sends - the queue must not
    // re-read the nickname at send time, only what was captured at enqueue.
    await setNickname('bob');
    await drained(queue);

    expect(uploadPage).toHaveBeenCalledTimes(2);
    expect(uploadPage).toHaveBeenNthCalledWith(1, 'c1', 'file:///page1.jpg', 'alice');
    expect(uploadPage).toHaveBeenNthCalledWith(2, 'c1', 'file:///page1.jpg', 'alice');
  });

  test('does not share queued items across different storage keys', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockImplementation(() => new Promise(() => {}));
    const queueA = createUploadQueue('test-queue-a', { retryDelayMs: 10 });
    const queueB = createUploadQueue('test-queue-b', { retryDelayMs: 10 });

    await queueA.enqueue('c1', 'file:///page1.jpg', 'alice');

    expect(await queueB.getPendingCount('c1')).toBe(0);
  });

  test('a permanently-failed item is surfaced via getFailedUploads instead of silently dropped', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockRejectedValue(new Error('network error'));
    const queue = createUploadQueue('test-queue-6', { maxAttempts: 2, retryDelayMs: 10 });

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    await drained(queue);

    const failed = await queue.getFailedUploads('c1');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      collectionId: 'c1',
      imageUri: 'file:///page1.jpg',
      scannedBy: 'alice',
      attempts: 2,
    });
  });

  test('getFailedUploads only returns failures for the requested collection', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockRejectedValue(new Error('network error'));
    const queue = createUploadQueue('test-queue-7', { maxAttempts: 1, retryDelayMs: 10 });

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    await queue.enqueue('c2', 'file:///page2.jpg', 'bob');
    await drained(queue, 'c1', 'c2');

    expect(await queue.getFailedUploads('c1')).toHaveLength(1);
    expect(await queue.getFailedUploads('c2')).toHaveLength(1);
    expect(await queue.getFailedUploads('c3')).toHaveLength(0);
  });

  test('clearFailedUploads dismisses failures for a collection without affecting others', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockRejectedValue(new Error('network error'));
    const queue = createUploadQueue('test-queue-8', { maxAttempts: 1, retryDelayMs: 10 });

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    await queue.enqueue('c2', 'file:///page2.jpg', 'bob');
    await drained(queue, 'c1', 'c2');

    await queue.clearFailedUploads('c1');

    expect(await queue.getFailedUploads('c1')).toHaveLength(0);
    expect(await queue.getFailedUploads('c2')).toHaveLength(1);
  });

  test('persists failed uploads across a simulated app restart', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockRejectedValue(new Error('network error'));
    const firstInstance = createUploadQueue('test-queue-9', { maxAttempts: 1, retryDelayMs: 10 });

    await firstInstance.enqueue('c1', 'file:///page1.jpg', 'alice');
    await drained(firstInstance);

    const secondInstance = createUploadQueue('test-queue-9', { maxAttempts: 1, retryDelayMs: 10 });
    expect(await secondInstance.getFailedUploads('c1')).toHaveLength(1);
  });

  test('concurrent enqueues on a cold queue keep items already in storage', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockImplementation(() => new Promise(() => {}));
    await createUploadQueue('test-queue-10').enqueue('c1', 'file:///old.jpg', 'alice');

    const queue = createUploadQueue('test-queue-10');
    await Promise.all([
      queue.enqueue('c1', 'file:///a.jpg', 'alice'),
      queue.enqueue('c1', 'file:///b.jpg', 'alice'),
    ]);

    expect(await createUploadQueue('test-queue-10').getPendingCount('c1')).toBe(3);
  });

  test('resume() uploads items left over from a previous session', async () => {
    const uploadPage = jest
      .spyOn(collectionsApi, 'uploadPage')
      .mockImplementation(() => new Promise(() => {}));
    await createUploadQueue('test-queue-11').enqueue('c1', 'file:///page1.jpg', 'alice');
    uploadPage.mockReset().mockResolvedValue(fakePage());

    const queue = createUploadQueue('test-queue-11');
    queue.resume();
    await drained(queue);

    expect(uploadPage).toHaveBeenCalledWith('c1', 'file:///page1.jpg', 'alice');
  });

  test('notifies subscribers when an upload finishes, until they unsubscribe', async () => {
    jest.spyOn(collectionsApi, 'uploadPage').mockResolvedValue(fakePage());
    const queue = createUploadQueue('test-queue-12');
    const listener = jest.fn();
    const unsubscribe = queue.subscribe(listener);

    await queue.enqueue('c1', 'file:///page1.jpg', 'alice');
    await waitFor(() => expect(listener).toHaveBeenCalled());
    unsubscribe();
    await queue.enqueue('c1', 'file:///page2.jpg', 'alice');
    await drained(queue);

    expect(listener).toHaveBeenCalledTimes(1);
  });
});
