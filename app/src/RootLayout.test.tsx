import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

// Lives outside app/: Expo Router treats every file there as a route, so a test
// in that directory gets bundled into the app and breaks the build.
import RootLayout from '../app/_layout';
import * as nicknameModule from './identity/nickname';

jest.mock('expo-router', () => ({
  Stack: () => null,
}));

describe('RootLayout nickname gate', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  test('shows the nickname screen when no nickname is stored', async () => {
    const { getByTestId } = await render(<RootLayout />);

    await waitFor(() => expect(getByTestId('nickname-input')).toBeTruthy());
  });

  test('bypasses the gate when a nickname is already stored', async () => {
    await AsyncStorage.setItem('openarchivist.nickname', 'Matt');

    const { queryByTestId } = await render(<RootLayout />);

    await waitFor(() => expect(queryByTestId('nickname-input')).toBeNull());
  });

  test('bypasses the gate after a nickname is entered and saved', async () => {
    const { getByTestId, queryByTestId } = await render(<RootLayout />);

    await waitFor(() => expect(getByTestId('nickname-input')).toBeTruthy());

    fireEvent.changeText(getByTestId('nickname-input'), 'Matt');
    await waitFor(() => expect(getByTestId('nickname-input').props.value).toBe('Matt'));
    await act(async () => {
      fireEvent.press(getByTestId('nickname-continue'));
    });

    await waitFor(() => expect(queryByTestId('nickname-input')).toBeNull());
    await expect(AsyncStorage.getItem('openarchivist.nickname')).resolves.toBe('Matt');
  });

  test('falls back to the nickname screen if reading storage rejects', async () => {
    jest.spyOn(nicknameModule, 'getNickname').mockRejectedValueOnce(new Error('storage unavailable'));

    const { getByTestId } = await render(<RootLayout />);

    await waitFor(() => expect(getByTestId('nickname-input')).toBeTruthy());
  });
});
