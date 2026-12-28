import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import DoneScreen from './DoneScreen';
import * as collectionsApi from '../api/collections';

jest.mock('expo-file-system', () => ({
  File: { downloadFileAsync: jest.fn() },
  Paths: { cache: {} },
}));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));

function makeDetail(overrides: Partial<collectionsApi.CollectionDetail> = {}) {
  return {
    id: 'c1',
    name: 'Family Album',
    status: 'processing' as const,
    created_by: 'alice',
    created_at: '2026-01-01T00:00:00',
    closed_by: 'alice',
    closed_at: '2026-01-01T00:01:00',
    error_reason: null,
    pages: [],
    ...overrides,
  };
}

describe('DoneScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('shows a spinner while the collection is processing', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail());

    const { findByTestId } = await render(<DoneScreen collectionId="c1" />);

    expect(await findByTestId('processing-spinner')).toBeTruthy();
  });

  test('shows an error if the initial status check fails', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockRejectedValue(new Error('network error'));

    const { findByTestId } = await render(<DoneScreen collectionId="c1" />);

    expect(await findByTestId('done-error')).toBeTruthy();
  });

  test('keeps retrying after a failed status check and clears the error', async () => {
    jest.useFakeTimers();
    jest
      .spyOn(collectionsApi, 'getCollectionDetail')
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValue(makeDetail({ status: 'done' }));

    const { findByTestId, queryByTestId } = await render(<DoneScreen collectionId="c1" />);
    await findByTestId('done-error');

    await act(async () => {
      jest.advanceTimersByTime(4000);
    });

    expect(await findByTestId('share-pdf-button')).toBeTruthy();
    expect(queryByTestId('done-error')).toBeNull();
  });

  test('polls while processing and switches to the download button once done', async () => {
    jest.useFakeTimers();
    const getCollectionDetail = jest
      .spyOn(collectionsApi, 'getCollectionDetail')
      .mockResolvedValueOnce(makeDetail())
      .mockResolvedValueOnce(makeDetail({ status: 'done' }));

    const { findByTestId } = await render(<DoneScreen collectionId="c1" />);
    await findByTestId('processing-spinner');

    await act(async () => {
      jest.advanceTimersByTime(4000);
    });

    await waitFor(() => expect(getCollectionDetail).toHaveBeenCalledTimes(2));
    expect(await findByTestId('share-pdf-button')).toBeTruthy();
  });

  test('stops polling once the collection is done', async () => {
    jest.useFakeTimers();
    const getCollectionDetail = jest
      .spyOn(collectionsApi, 'getCollectionDetail')
      .mockResolvedValue(makeDetail({ status: 'done' }));

    const { findByTestId } = await render(<DoneScreen collectionId="c1" />);
    await findByTestId('share-pdf-button');

    await act(async () => {
      jest.advanceTimersByTime(20000);
    });

    expect(getCollectionDetail).toHaveBeenCalledTimes(1);
  });

  test('shows the assembly failure reason when status is error', async () => {
    jest
      .spyOn(collectionsApi, 'getCollectionDetail')
      .mockResolvedValue(makeDetail({ status: 'error', error_reason: 'disk full' }));

    const { findByTestId } = await render(<DoneScreen collectionId="c1" />);

    const errorText = await findByTestId('assembly-error');
    expect(errorText.props.children).toBe('disk full');
  });

  test('falls back to a generic message when error_reason is missing', async () => {
    jest
      .spyOn(collectionsApi, 'getCollectionDetail')
      .mockResolvedValue(makeDetail({ status: 'error', error_reason: null }));

    const { findByTestId } = await render(<DoneScreen collectionId="c1" />);

    const errorText = await findByTestId('assembly-error');
    expect(errorText.props.children).toMatch(/went wrong/i);
  });

  test('downloads and shares the PDF when the share button is pressed', async () => {
    jest.spyOn(collectionsApi, 'getCollectionDetail').mockResolvedValue(makeDetail({ status: 'done' }));
    (File.downloadFileAsync as jest.Mock).mockResolvedValue({ uri: 'file:///cache/output.pdf' });
    (Sharing.shareAsync as jest.Mock).mockResolvedValue(undefined);

    const { findByTestId, getByTestId } = await render(<DoneScreen collectionId="c1" />);
    await findByTestId('share-pdf-button');

    await act(async () => {
      fireEvent.press(getByTestId('share-pdf-button'));
    });

    await waitFor(() =>
      expect(File.downloadFileAsync).toHaveBeenCalledWith(
        'http://localhost:8000/collections/c1/pdf',
        {},
        { idempotent: true }
      )
    );
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/output.pdf');
  });
});
