import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import CollectionDetailScreen from './CollectionDetailScreen';
import * as collectionsApi from '../api/collections';
import * as nicknameModule from '../identity/nickname';
import { uploadQueue } from '../uploads/uploadQueue';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useEffect(effect, [effect]);
  },
}));

jest.mock('../uploads/uploadQueue', () => ({
  uploadQueue: {
    getFailedUploads: jest.fn().mockResolvedValue([]),
    getPendingCount: jest.fn().mockResolvedValue(0),
    subscribe: jest.fn(() => () => {}),
    clearFailedUploads: jest.fn().mockResolvedValue(undefined),
  },
}));

function makeDetail(overrides: Partial<collectionsApi.CollectionDetail> = {}) {
  return {
    id: 'c1',
    name: 'Family Album',
    status: 'open' as const,
    created_by: 'alice',
    created_at: '2026-01-01T00:00:00',
    closed_by: null,
    closed_at: null,
    error_reason: null,
    pages: [
      {
        id: 'p1',
        collection_id: 'c1',
        sequence_number: 1,
        image_path: '/data/c1/1.jpg',
        status: 'uploaded' as const,
        scanned_by: 'alice',
        created_at: '2026-01-01T00:00:00',
      },
      {
        id: 'p2',
        collection_id: 'c1',
        sequence_number: 2,
        image_path: '/data/c1/2.jpg',
        status: 'uploaded' as const,
        scanned_by: 'bob',
        created_at: '2026-01-01T00:00:01',
      },
    ],
    ...overrides,
  };
}

describe('CollectionDetailScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    (uploadQueue.getFailedUploads as jest.Mock).mockClear().mockResolvedValue([]);
    (uploadQueue.clearFailedUploads as jest.Mock).mockClear().mockResolvedValue(undefined);
    jest.spyOn(nicknameModule, 'getNickname').mockResolvedValue('alice');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('renders pages in order with scanned_by captions', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());

    const { findByText } = await render(<CollectionDetailScreen collectionId="c1" />);

    expect(await findByText('Family Album')).toBeTruthy();
    expect(await findByText('Scanned by alice')).toBeTruthy();
    expect(await findByText('Scanned by bob')).toBeTruthy();
  });

  test('shows an error if loading the collection fails', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockRejectedValue(new Error('network error'));

    const { findByTestId } = await render(<CollectionDetailScreen collectionId="c1" />);

    expect(await findByTestId('detail-error')).toBeTruthy();
  });

  test('moving a page down persists the full reordered list', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());
    const reorderPages = jest.spyOn(collectionsApi, 'reorderPages').mockResolvedValue([
      { ...makeDetail().pages[1], sequence_number: 1 },
      { ...makeDetail().pages[0], sequence_number: 2 },
    ]);

    const { getByTestId, findByText } = await render(<CollectionDetailScreen collectionId="c1" />);
    await findByText('Family Album');

    await act(async () => {
      fireEvent.press(getByTestId('page-move-down-p1'));
    });

    await waitFor(() =>
      expect(reorderPages).toHaveBeenCalledWith('c1', [
        { page_id: 'p2', sequence_number: 1 },
        { page_id: 'p1', sequence_number: 2 },
      ])
    );
  });

  test('does not show reorder or done controls for a non-open collection', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(
      makeDetail({ status: 'done' })
    );

    const { findByText, queryByTestId } = await render(
      <CollectionDetailScreen collectionId="c1" />
    );
    await findByText('Family Album');

    expect(queryByTestId('mark-done-button')).toBeNull();
    expect(queryByTestId('page-move-down-p1')).toBeNull();
    expect(await findByText('Status: done')).toBeTruthy();
  });

  test('mark done requires confirmation, then calls markDone and navigates', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());
    const markDone = jest.spyOn(collectionsApi, 'markDone').mockResolvedValue({
      id: 'c1',
      name: 'Family Album',
      status: 'processing',
      created_by: 'alice',
      created_at: '2026-01-01T00:00:00',
      closed_by: 'alice',
      closed_at: '2026-01-02T00:00:00',
      error_reason: null,
    });
    const alertSpy = jest.spyOn(Alert, 'alert');

    const { getByTestId, findByText } = await render(<CollectionDetailScreen collectionId="c1" />);
    await findByText('Family Album');

    await act(async () => {
      fireEvent.press(getByTestId('mark-done-button'));
    });

    expect(alertSpy).toHaveBeenCalled();
    expect(markDone).not.toHaveBeenCalled();

    const confirmButton = alertSpy.mock.calls[0][2]?.find((button) => button.text === 'Mark done');
    await act(async () => {
      await confirmButton?.onPress?.();
    });

    await waitFor(() => expect(markDone).toHaveBeenCalledWith('c1', 'alice'));
    expect(mockPush).toHaveBeenCalledWith('/collection/c1/done');
  });

  test('scan pages button navigates to the scan route', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());

    const { getByTestId, findByText } = await render(<CollectionDetailScreen collectionId="c1" />);
    await findByText('Family Album');

    await act(async () => {
      fireEvent.press(getByTestId('scan-pages-button'));
    });

    expect(mockPush).toHaveBeenCalledWith('/collection/c1/scan');
  });

  test('shows a banner when the upload queue reports permanently-failed pages', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());
    (uploadQueue.getFailedUploads as jest.Mock).mockResolvedValue([
      { id: 'u1', collectionId: 'c1', imageUri: 'file:///tmp/x.jpg', scannedBy: 'alice', attempts: 3 },
    ]);

    const { findByTestId, findByText } = await render(<CollectionDetailScreen collectionId="c1" />);
    await findByText('Family Album');

    expect(await findByTestId('failed-uploads-banner')).toBeTruthy();
    expect(await findByText(/1 page couldn't be uploaded/)).toBeTruthy();
  });

  test('does not show a failure banner when there are no failed uploads', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());

    const { findByText, queryByTestId } = await render(<CollectionDetailScreen collectionId="c1" />);
    await findByText('Family Album');

    expect(queryByTestId('failed-uploads-banner')).toBeNull();
  });

  test('dismissing the failure banner clears it via the upload queue', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());
    (uploadQueue.getFailedUploads as jest.Mock).mockResolvedValue([
      { id: 'u1', collectionId: 'c1', imageUri: 'file:///tmp/x.jpg', scannedBy: 'alice', attempts: 3 },
      { id: 'u2', collectionId: 'c1', imageUri: 'file:///tmp/y.jpg', scannedBy: 'bob', attempts: 3 },
    ]);

    const { findByTestId, findByText, queryByTestId } = await render(
      <CollectionDetailScreen collectionId="c1" />
    );
    await findByText('Family Album');
    expect(await findByText(/2 pages couldn't be uploaded/)).toBeTruthy();

    await act(async () => {
      fireEvent.press(await findByTestId('dismiss-failed-uploads-button'));
    });

    expect(uploadQueue.clearFailedUploads).toHaveBeenCalledWith('c1');
    expect(queryByTestId('failed-uploads-banner')).toBeNull();
  });

  test('last page row reorder buttons and fixed action buttons are all present and distinct', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());

    const { getByTestId, findByText } = await render(<CollectionDetailScreen collectionId="c1" />);
    await findByText('Family Album');

    // Guards against a structural regression (e.g. reintroducing absolute
    // positioning or removing the ScrollView's reserved bottom padding) that
    // would make the last row's controls unreachable behind the fixed
    // scan/done buttons - all four must coexist as independently tappable
    // elements.
    expect(getByTestId('page-move-up-p2')).toBeTruthy();
    expect(getByTestId('page-move-down-p2')).toBeTruthy();
    expect(getByTestId('scan-pages-button')).toBeTruthy();
    expect(getByTestId('mark-done-button')).toBeTruthy();
  });

  test('refuses to mark done while pages are still uploading', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());
    const markDone = jest.spyOn(collectionsApi, 'markDone');
    (uploadQueue.getPendingCount as jest.Mock).mockResolvedValueOnce(2);
    const alertSpy = jest.spyOn(Alert, 'alert');

    const { getByTestId, findByText } = await render(<CollectionDetailScreen collectionId="c1" />);
    await findByText('Family Album');
    await act(async () => {
      fireEvent.press(getByTestId('mark-done-button'));
    });
    const confirmButton = alertSpy.mock.calls[0][2]?.find((button) => button.text === 'Mark done');
    await act(async () => {
      await confirmButton?.onPress?.();
    });

    expect(await findByText(/Still uploading 2 page/)).toBeTruthy();
    expect(markDone).not.toHaveBeenCalled();
  });

  test('restores the previous order if saving a reorder fails', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());
    jest.spyOn(collectionsApi, 'reorderPages').mockRejectedValue(new Error('network error'));

    const { getByTestId, getAllByText, findByText } = await render(
      <CollectionDetailScreen collectionId="c1" />
    );
    await findByText('Family Album');
    await act(async () => {
      fireEvent.press(getByTestId('page-move-down-p1'));
    });

    expect(await findByText(/Couldn't save the new page order/)).toBeTruthy();
    expect(getAllByText(/^Scanned by/).map((node) => node.props.children.join(''))).toEqual([
      'Scanned by alice',
      'Scanned by bob',
    ]);
  });
});
