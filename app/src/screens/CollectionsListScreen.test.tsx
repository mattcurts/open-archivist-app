import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import CollectionsListScreen from './CollectionsListScreen';
import * as collectionsApi from '../api/collections';
import * as nicknameModule from '../identity/nickname';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useEffect(effect, [effect]);
  },
}));

describe('CollectionsListScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    jest.spyOn(nicknameModule, 'getNickname').mockResolvedValue('alice');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('renders fetched open collections', async () => {
    jest.spyOn(collectionsApi, 'listOpenCollections').mockResolvedValue([
      {
        id: '1',
        name: 'Family Album',
        status: 'open',
        created_by: 'alice',
        created_at: '2026-01-01T00:00:00',
        closed_by: null,
        closed_at: null,
        error_reason: null,
      },
    ]);

    const { findByText } = await render(<CollectionsListScreen />);

    expect(await findByText('Family Album')).toBeTruthy();
    expect(await findByText('Started by alice')).toBeTruthy();
  });

  test('shows an empty state when there are no open collections', async () => {
    jest.spyOn(collectionsApi, 'listOpenCollections').mockResolvedValue([]);

    const { findByText } = await render(<CollectionsListScreen />);

    expect(await findByText(/No open collections yet/)).toBeTruthy();
  });

  test('shows an error if loading collections fails', async () => {
    jest.spyOn(collectionsApi, 'listOpenCollections').mockRejectedValue(new Error('network error'));

    const { findByTestId } = await render(<CollectionsListScreen />);

    expect(await findByTestId('collections-error')).toBeTruthy();
  });

  test('creates a collection and navigates to its detail route', async () => {
    jest.spyOn(collectionsApi, 'listOpenCollections').mockResolvedValue([]);
    const createCollection = jest.spyOn(collectionsApi, 'createCollection').mockResolvedValue({
      id: 'new-id',
      name: 'Vacation Photos',
      status: 'open',
      created_by: 'alice',
      created_at: '2026-01-01T00:00:00',
      closed_by: null,
      closed_at: null,
      error_reason: null,
    });

    const { getByTestId, findByText } = await render(<CollectionsListScreen />);
    await findByText(/No open collections yet/);

    await act(async () => {
      fireEvent.press(getByTestId('new-collection-button'));
    });
    await act(async () => {
      fireEvent.changeText(getByTestId('new-collection-name-input'), 'Vacation Photos');
    });
    await act(async () => {
      fireEvent.press(getByTestId('new-collection-create'));
    });

    await waitFor(() => expect(createCollection).toHaveBeenCalledWith('Vacation Photos', 'alice'));
    expect(mockPush).toHaveBeenCalledWith('/collection/new-id');
  });

  test('tapping a collection navigates to its detail route', async () => {
    jest.spyOn(collectionsApi, 'listOpenCollections').mockResolvedValue([
      {
        id: '42',
        name: 'Family Album',
        status: 'open',
        created_by: 'alice',
        created_at: '2026-01-01T00:00:00',
        closed_by: null,
        closed_at: null,
        error_reason: null,
      },
    ]);

    const { findByTestId } = await render(<CollectionsListScreen />);
    const row = await findByTestId('collection-row-42');

    await act(async () => {
      fireEvent.press(row);
    });

    expect(mockPush).toHaveBeenCalledWith('/collection/42');
  });
});
