import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';

import { getNickname } from '../src/identity/nickname';
import NicknameScreen from '../src/screens/NicknameScreen';
import { uploadQueue } from '../src/uploads/uploadQueue';

export default function RootLayout() {
  const [nickname, setNicknameState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Uploads left over from the last session continue as soon as the app opens.
  useEffect(() => uploadQueue.resume(), []);

  useEffect(() => {
    let cancelled = false;
    getNickname()
      .then((stored) => {
        if (cancelled) return;
        setNicknameState(stored);
      })
      .catch(() => {
        if (cancelled) return;
        setNicknameState(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return null;
  }

  if (!nickname) {
    return <NicknameScreen onSaved={setNicknameState} />;
  }

  return <Stack screenOptions={{ headerShown: false }} />;
}
