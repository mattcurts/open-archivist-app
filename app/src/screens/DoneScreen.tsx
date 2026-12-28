import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { type CollectionDetail, getCollectionDetail, pdfDownloadUrl } from '../api/collections';

const POLL_INTERVAL_MS = 4000;

type Props = {
  collectionId: string;
};

export default function DoneScreen({ collectionId }: Props) {
  const [collection, setCollection] = useState<CollectionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  // Fetches once, then polls until assembly finishes. A failed request is
  // retried on the next tick; the effect stops once the status is done/error.
  const status = collection?.status;
  useEffect(() => {
    if (status === 'done' || status === 'error') return;

    let cancelled = false;
    const check = () => {
      getCollectionDetail(collectionId)
        .then((detail) => {
          if (cancelled) return;
          setCollection(detail);
          setError(null);
        })
        .catch(() => {
          if (!cancelled) setError("Couldn't check this collection's status - please try again.");
        });
    };
    if (!status) check();
    const intervalId = setInterval(check, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [collectionId, status]);

  const handleShare = async () => {
    setSharing(true);
    setError(null);
    try {
      const file = await File.downloadFileAsync(pdfDownloadUrl(collectionId), Paths.cache, {
        idempotent: true,
      });
      await Sharing.shareAsync(file.uri);
    } catch {
      setError("Couldn't download or share the PDF - please try again.");
    } finally {
      setSharing(false);
    }
  };

  if (!collection) {
    return (
      <View style={styles.container}>
        <ActivityIndicator testID="done-loading" />
        {error && (
          <Text style={styles.error} testID="done-error">
            {error}
          </Text>
        )}
      </View>
    );
  }

  if (collection.status === 'error') {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Assembly failed</Text>
        <Text style={styles.error} testID="assembly-error">
          {collection.error_reason ?? 'Something went wrong while assembling this collection.'}
        </Text>
      </View>
    );
  }

  if (collection.status === 'done') {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>{collection.name}</Text>
        <Text style={styles.subtitle}>Your PDF is ready.</Text>
        {error && (
          <Text style={styles.error} testID="done-error">
            {error}
          </Text>
        )}
        <Pressable
          style={[styles.button, sharing && styles.buttonDisabled]}
          onPress={handleShare}
          disabled={sharing}
          testID="share-pdf-button"
        >
          <Text style={styles.buttonText}>{sharing ? 'Preparing...' : 'Download & Share PDF'}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ActivityIndicator testID="processing-spinner" />
      <Text style={styles.subtitle}>Assembling your PDF - this can take a minute...</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
  },
  subtitle: {
    marginTop: 12,
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
  },
  error: {
    marginTop: 12,
    fontSize: 14,
    color: '#D93025',
    textAlign: 'center',
  },
  button: {
    marginTop: 24,
    backgroundColor: '#1D76DB',
    borderRadius: 8,
    paddingVertical: 14,
    paddingHorizontal: 24,
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});
