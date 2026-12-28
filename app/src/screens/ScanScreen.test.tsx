import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import DocumentScanner from 'react-native-document-scanner-plugin';

import ScanScreen from './ScanScreen';
import * as nicknameModule from '../identity/nickname';
import { uploadQueue } from '../uploads/uploadQueue';

const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack }),
}));

jest.mock('react-native-document-scanner-plugin', () => ({
  __esModule: true,
  default: { scanDocument: jest.fn() },
  ResponseType: { ImageFilePath: 'imageFilePath', Base64: 'base64' },
}));

jest.mock('../uploads/uploadQueue', () => ({
  uploadQueue: { enqueue: jest.fn() },
}));

// A minimal stand-in for expo-file-system's `File`/`Paths` covering only
// what ScanScreen's ensureLocalFileUri() uses: constructing a File from an
// arbitrary source URI, and copying it to a destination built from
// `Paths.cache` + a filename.
const mockCopy = jest.fn().mockResolvedValue(undefined);
jest.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    constructor(...args: unknown[]) {
      this.uri = typeof args[0] === 'string' ? (args[0] as string) : 'file:///cache/scan-mock.jpg';
    }
    copy(destination: MockFile) {
      return mockCopy(this.uri, destination.uri);
    }
  }
  return { File: MockFile, Paths: { cache: {} } };
});

describe('ScanScreen', () => {
  beforeEach(() => {
    mockBack.mockClear();
    mockCopy.mockClear();
    (uploadQueue.enqueue as jest.Mock).mockClear();
    jest.spyOn(nicknameModule, 'getNickname').mockResolvedValue('alice');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('enqueues each scanned page and navigates back on success', async () => {
    (DocumentScanner.scanDocument as jest.Mock).mockResolvedValue({
      status: 'success',
      scannedImages: ['file:///tmp/page1.jpg', 'file:///tmp/page2.jpg'],
    });
    (uploadQueue.enqueue as jest.Mock).mockResolvedValue(undefined);

    const { getByTestId } = await render(<ScanScreen collectionId="c1" />);

    await act(async () => {
      fireEvent.press(getByTestId('start-scan-button'));
    });

    await waitFor(() => expect(uploadQueue.enqueue).toHaveBeenCalledTimes(2));
    expect(uploadQueue.enqueue).toHaveBeenNthCalledWith(1, 'c1', 'file:///tmp/page1.jpg', 'alice');
    expect(uploadQueue.enqueue).toHaveBeenNthCalledWith(2, 'c1', 'file:///tmp/page2.jpg', 'alice');
    expect(mockBack).toHaveBeenCalled();
  });

  test('does not enqueue anything if the user cancels the scan', async () => {
    (DocumentScanner.scanDocument as jest.Mock).mockResolvedValue({
      status: 'cancel',
      scannedImages: [],
    });

    const { getByTestId } = await render(<ScanScreen collectionId="c1" />);

    await act(async () => {
      fireEvent.press(getByTestId('start-scan-button'));
    });

    expect(uploadQueue.enqueue).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  test('shows an error if the scanner itself fails to open', async () => {
    (DocumentScanner.scanDocument as jest.Mock).mockRejectedValue(new Error('camera unavailable'));

    const { getByTestId, findByTestId } = await render(<ScanScreen collectionId="c1" />);

    await act(async () => {
      fireEvent.press(getByTestId('start-scan-button'));
    });

    expect(await findByTestId('scan-error')).toBeTruthy();
  });

  test('shows an error if queuing a page fails', async () => {
    (DocumentScanner.scanDocument as jest.Mock).mockResolvedValue({
      status: 'success',
      scannedImages: ['file:///tmp/page1.jpg', 'file:///tmp/page2.jpg'],
    });
    (uploadQueue.enqueue as jest.Mock)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('storage full'));

    const { getByTestId, findByTestId } = await render(<ScanScreen collectionId="c1" />);

    await act(async () => {
      fireEvent.press(getByTestId('start-scan-button'));
    });

    expect(await findByTestId('scan-error')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  test('Done button is visible before any scan and navigates back when pressed', async () => {
    const { getByTestId } = await render(<ScanScreen collectionId="c1" />);

    const doneButton = getByTestId('done-scanning-button');
    expect(doneButton).toBeTruthy();

    fireEvent.press(doneButton);

    expect(mockBack).toHaveBeenCalled();
    expect(uploadQueue.enqueue).not.toHaveBeenCalled();
  });

  test('Done button is disabled while a page is queuing', async () => {
    (DocumentScanner.scanDocument as jest.Mock).mockResolvedValue({
      status: 'success',
      scannedImages: ['file:///tmp/page1.jpg'],
    });
    let resolveEnqueue: () => void = () => {};
    (uploadQueue.enqueue as jest.Mock).mockReturnValue(
      new Promise<void>((resolve) => {
        resolveEnqueue = resolve;
      })
    );

    const { getByTestId, findByTestId } = await render(<ScanScreen collectionId="c1" />);

    await act(async () => {
      fireEvent.press(getByTestId('start-scan-button'));
    });

    const doneButton = await findByTestId('done-scanning-button');
    expect(doneButton.props.accessibilityState?.disabled).toBe(true);

    fireEvent.press(doneButton);
    expect(mockBack).not.toHaveBeenCalled();

    await act(async () => {
      resolveEnqueue();
    });
  });

  test('leaves an already-local file:// URI untouched and does not copy it', async () => {
    (DocumentScanner.scanDocument as jest.Mock).mockResolvedValue({
      status: 'success',
      scannedImages: ['file:///tmp/page1.jpg'],
    });
    (uploadQueue.enqueue as jest.Mock).mockResolvedValue(undefined);

    const { getByTestId } = await render(<ScanScreen collectionId="c1" />);

    await act(async () => {
      fireEvent.press(getByTestId('start-scan-button'));
    });

    await waitFor(() => expect(uploadQueue.enqueue).toHaveBeenCalledTimes(1));
    expect(mockCopy).not.toHaveBeenCalled();
    expect(uploadQueue.enqueue).toHaveBeenCalledWith('c1', 'file:///tmp/page1.jpg', 'alice');
  });

  test('copies a content:// URI to local storage before enqueueing it', async () => {
    (DocumentScanner.scanDocument as jest.Mock).mockResolvedValue({
      status: 'success',
      scannedImages: ['content://com.google.mlkit.docscan/scan_1/page1'],
    });
    (uploadQueue.enqueue as jest.Mock).mockResolvedValue(undefined);

    const { getByTestId } = await render(<ScanScreen collectionId="c1" />);

    await act(async () => {
      fireEvent.press(getByTestId('start-scan-button'));
    });

    await waitFor(() => expect(uploadQueue.enqueue).toHaveBeenCalledTimes(1));
    expect(mockCopy).toHaveBeenCalledWith(
      'content://com.google.mlkit.docscan/scan_1/page1',
      'file:///cache/scan-mock.jpg'
    );
    expect(uploadQueue.enqueue).toHaveBeenCalledWith('c1', 'file:///cache/scan-mock.jpg', 'alice');
  });
});
