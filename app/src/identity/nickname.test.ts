import AsyncStorage from '@react-native-async-storage/async-storage';

import { getNickname, setNickname } from './nickname';

describe('nickname storage', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  test('returns null when no nickname has been stored', async () => {
    await expect(getNickname()).resolves.toBeNull();
  });

  test('persists and returns a stored nickname', async () => {
    await setNickname('Matt');

    await expect(getNickname()).resolves.toBe('Matt');
  });
});
