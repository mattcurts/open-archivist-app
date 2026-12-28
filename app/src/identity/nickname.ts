import AsyncStorage from '@react-native-async-storage/async-storage';

const NICKNAME_KEY = 'openarchivist.nickname';

export async function getNickname(): Promise<string | null> {
  return AsyncStorage.getItem(NICKNAME_KEY);
}

export async function setNickname(nickname: string): Promise<void> {
  await AsyncStorage.setItem(NICKNAME_KEY, nickname);
}
