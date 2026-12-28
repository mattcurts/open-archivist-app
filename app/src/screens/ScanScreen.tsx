import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { File, Paths } from 'expo-file-system';
import DocumentScanner, { ResponseType } from 'react-native-document-scanner-plugin';

import { getNickname } from '../identity/nickname';
import { uploadQueue } from '../uploads/uploadQueue';

type Props = {
  collectionId: string;
};

// On Android the scanner can return a content:// URI despite asking for a file
// path, so copy those into app storage before queueing them for upload.
async function ensureLocalFileUri(uri: string): Promise<string> {
  if (uri.startsWith('file://')) {
    return uri;
  }
  const source = new File(uri);
  const destination = new File(Paths.cache, `scan-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
  await source.copy(destination);
  return destination.uri;
}

export default function ScanScreen({ collectionId }: Props) {
  const router = useRouter();
  const [scanning, setScanning] = useState(false);
  const [queueing, setQueueing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startScan = async () => {
    setError(null);
    setScanning(true);
    let scannedImages: string[] | undefined;
    let status: string | undefined;
    try {
      // One call covers a whole session: the native UI lets the user add as many
      // pages as they like. Its per-page review step can't be turned off.
      const response = await DocumentScanner.scanDocument({
        responseType: ResponseType.ImageFilePath,
      });
      scannedImages = response.scannedImages;
      status = response.status;
    } catch {
      setScanning(false);
      setError("Couldn't open the scanner - please try again.");
      return;
    }
    setScanning(false);

    if (status !== 'success' || !scannedImages || scannedImages.length === 0) {
      return;
    }

    // Enqueueing only persists each item to the durable, retrying background
    // queue - it doesn't wait for the network, so the scan flow isn't blocked
    // on upload completion (that's the whole point of the queue).
    setQueueing(true);
    try {
      const nickname = (await getNickname()) ?? 'unknown';
      for (const imageUri of scannedImages) {
        const localUri = await ensureLocalFileUri(imageUri);
        await uploadQueue.enqueue(collectionId, localUri, nickname);
      }
      router.back();
    } catch {
      setError("Couldn't queue one or more pages for upload - please try scanning again.");
    } finally {
      setQueueing(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        {error && (
          <Text style={styles.error} testID="scan-error">
            {error}
          </Text>
        )}
        {queueing ? (
          <>
            <ActivityIndicator testID="upload-progress" />
            <Text style={styles.status}>Queuing pages for upload...</Text>
          </>
        ) : (
          <Pressable
            style={[styles.scanButton, scanning && styles.buttonDisabled]}
            onPress={startScan}
            disabled={scanning}
            testID="start-scan-button"
          >
            <Text style={styles.scanButtonText}>
              {scanning ? 'Opening camera...' : 'Start scan'}
            </Text>
          </Pressable>
        )}
      </View>
      {/* Always visible (even mid-scan/mid-queue, aside from being disabled
          while queueing) so there's an explicit, discoverable way to end a
          scanning session independent of the scan-another-page action. */}
      <Pressable
        style={[styles.doneButton, queueing && styles.buttonDisabled]}
        onPress={() => router.back()}
        disabled={queueing}
        testID="done-scanning-button"
      >
        <Text style={styles.doneButtonText}>Done</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    padding: 24,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: {
    marginTop: 12,
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
  },
  error: {
    marginBottom: 12,
    fontSize: 14,
    color: '#D93025',
    textAlign: 'center',
  },
  scanButton: {
    backgroundColor: '#1D76DB',
    borderRadius: 8,
    paddingVertical: 14,
    paddingHorizontal: 32,
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  scanButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  doneButton: {
    backgroundColor: '#eee',
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  doneButtonText: {
    color: '#1D76DB',
    fontSize: 16,
    fontWeight: '600',
  },
});
