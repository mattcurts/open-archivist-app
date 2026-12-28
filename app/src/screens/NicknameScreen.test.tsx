import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import NicknameScreen from './NicknameScreen';
import * as nicknameModule from '../identity/nickname';

describe('NicknameScreen', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  test('does not call onSaved for a blank nickname', async () => {
    const onSaved = jest.fn();
    const { getByTestId } = await render(<NicknameScreen onSaved={onSaved} />);

    fireEvent.press(getByTestId('nickname-continue'));

    expect(onSaved).not.toHaveBeenCalled();
  });

  test('persists a trimmed nickname and calls onSaved', async () => {
    const onSaved = jest.fn();
    const { getByTestId } = await render(<NicknameScreen onSaved={onSaved} />);

    fireEvent.changeText(getByTestId('nickname-input'), '  Matt  ');
    await waitFor(() => expect(getByTestId('nickname-input').props.value).toBe('  Matt  '));
    await act(async () => {
      fireEvent.press(getByTestId('nickname-continue'));
    });

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Matt'));
    await expect(AsyncStorage.getItem('openarchivist.nickname')).resolves.toBe('Matt');
  });

  test('shows an error and does not call onSaved if saving the nickname fails', async () => {
    jest.spyOn(nicknameModule, 'setNickname').mockRejectedValueOnce(new Error('storage unavailable'));
    const onSaved = jest.fn();
    const { getByTestId } = await render(<NicknameScreen onSaved={onSaved} />);

    fireEvent.changeText(getByTestId('nickname-input'), 'Matt');
    await waitFor(() => expect(getByTestId('nickname-input').props.value).toBe('Matt'));
    await act(async () => {
      fireEvent.press(getByTestId('nickname-continue'));
    });

    await waitFor(() => expect(getByTestId('nickname-error')).toBeTruthy());
    expect(onSaved).not.toHaveBeenCalled();
  });
});
