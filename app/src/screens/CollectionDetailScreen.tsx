import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import {
  type CollectionDetail,
  type Page,
  getCollectionDetail,
  markDone,
  reorderPages,
} from '../api/collections';
import { getNickname } from '../identity/nickname';
import { uploadQueue } from '../uploads/uploadQueue';

type Props = {
  collectionId: string;
};

export default function CollectionDetailScreen({ collectionId }: Props) {
  const router = useRouter();
  const [collection, setCollection] = useState<CollectionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markingDone, setMarkingDone] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [failedUploadCount, setFailedUploadCount] = useState(0);

  const refreshFailedUploads = useCallback(() => {
    uploadQueue
      .getFailedUploads(collectionId)
      .then((failed) => setFailedUploadCount(failed.length))
      .catch(() => {
        // Non-critical - worst case the banner just doesn't appear this time;
        // the next focus/refresh will try again.
      });
  }, [collectionId]);

  useEffect(() => {
    let cancelled = false;
    getCollectionDetail(collectionId)
      .then((detail) => {
        if (cancelled) return;
        setCollection(detail);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Couldn't load this collection - please try again.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  const refresh = useCallback(() => {
    getCollectionDetail(collectionId)
      .then(setCollection)
      .catch(() => {
        // Keep what's on screen; the mount effect above reports load errors.
      });
    refreshFailedUploads();
  }, [collectionId, refreshFailedUploads]);

  // Refresh on return from another screen, and whenever a background upload
  // finishes or fails while this one is showing.
  useFocusEffect(
    useCallback(() => {
      refresh();
      return uploadQueue.subscribe(refresh);
    }, [refresh])
  );

  const dismissFailedUploads = async () => {
    await uploadQueue.clearFailedUploads(collectionId);
    setFailedUploadCount(0);
  };

  const movePage = async (index: number, direction: -1 | 1) => {
    if (!collection) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= collection.pages.length) return;

    const reordered = [...collection.pages];
    [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
    const withSequenceNumbers = reordered.map((page, i) => ({ ...page, sequence_number: i + 1 }));

    setCollection({ ...collection, pages: withSequenceNumbers });
    setError(null);
    // One reorder at a time, so an older response can't overwrite a newer order.
    setReordering(true);

    try {
      const updated = await reorderPages(
        collectionId,
        withSequenceNumbers.map((page) => ({
          page_id: page.id,
          sequence_number: page.sequence_number,
        }))
      );
      setCollection((current) => (current ? { ...current, pages: updated } : current));
    } catch {
      setError("Couldn't save the new page order - please try again.");
      setCollection(collection);
      refresh();
    } finally {
      setReordering(false);
    }
  };

  const handleMarkDone = () => {
    if (!collection) return;
    Alert.alert(
      'Mark collection done?',
      'This locks the collection for everyone - no more pages can be added.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Mark done',
          style: 'destructive',
          onPress: async () => {
            setMarkingDone(true);
            setError(null);
            try {
              const pending = await uploadQueue.getPendingCount(collectionId);
              if (pending > 0) {
                // Marking done now would make the server reject those pages.
                setError(`Still uploading ${pending} page(s) - try again when they finish.`);
                return;
              }
              const nickname = (await getNickname()) ?? 'unknown';
              await markDone(collectionId, nickname);
              router.push(`/collection/${collectionId}/done`);
            } catch {
              setError("Couldn't mark this collection done - please try again.");
            } finally {
              setMarkingDone(false);
            }
          },
        },
      ]
    );
  };

  if (loading) {
    return <ActivityIndicator testID="detail-loading" style={styles.loading} />;
  }

  if (!collection) {
    return (
      <View style={styles.container}>
        <Text style={styles.error} testID="detail-error">
          {error ?? "Couldn't load this collection."}
        </Text>
      </View>
    );
  }

  const isOpen = collection.status === 'open';

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{collection.name}</Text>
      {error && (
        <Text style={styles.error} testID="detail-error">
          {error}
        </Text>
      )}
      {failedUploadCount > 0 && (
        <View style={styles.failedBanner} testID="failed-uploads-banner">
          <Text style={styles.failedBannerText}>
            {failedUploadCount === 1
              ? "1 page couldn't be uploaded - it was not saved. Please try scanning it again."
              : `${failedUploadCount} pages couldn't be uploaded - they were not saved. Please try scanning them again.`}
          </Text>
          <Pressable onPress={dismissFailedUploads} testID="dismiss-failed-uploads-button">
            <Text style={styles.failedBannerDismiss}>Dismiss</Text>
          </Pressable>
        </View>
      )}
      <ScrollView
        testID="pages-list"
        style={styles.list}
        contentContainerStyle={styles.listContent}
      >
        {collection.pages.length === 0 ? (
          <Text style={styles.empty}>No pages yet.</Text>
        ) : (
          collection.pages.map((page: Page, index: number) => (
            <View style={styles.row} key={page.id} testID={`page-row-${page.id}`}>
              {/* The API doesn't serve page images, so there are no thumbnails. */}
              <View style={styles.thumbnailPlaceholder}>
                <Text style={styles.thumbnailPlaceholderText}>{page.sequence_number}</Text>
              </View>
              <View style={styles.rowInfo}>
                <Text style={styles.rowCaption}>Page {page.sequence_number}</Text>
                <Text style={styles.rowSubtitle}>Scanned by {page.scanned_by}</Text>
              </View>
              {isOpen && (
                <View style={styles.reorderButtons}>
                  <Pressable
                    style={[styles.reorderButton, index === 0 && styles.reorderButtonDisabled]}
                    onPress={() => movePage(index, -1)}
                    disabled={reordering || index === 0}
                    testID={`page-move-up-${page.id}`}
                  >
                    <Text style={styles.reorderButtonText}>Up</Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.reorderButton,
                      index === collection.pages.length - 1 && styles.reorderButtonDisabled,
                    ]}
                    onPress={() => movePage(index, 1)}
                    disabled={reordering || index === collection.pages.length - 1}
                    testID={`page-move-down-${page.id}`}
                  >
                    <Text style={styles.reorderButtonText}>Down</Text>
                  </Pressable>
                </View>
              )}
            </View>
          ))
        )}
      </ScrollView>
      {isOpen ? (
        <>
          <Pressable
            style={styles.scanButton}
            onPress={() => router.push(`/collection/${collectionId}/scan`)}
            testID="scan-pages-button"
          >
            <Text style={styles.scanButtonText}>Scan pages</Text>
          </Pressable>
          <Pressable
            style={[styles.doneButton, collection.pages.length === 0 && styles.buttonDisabled]}
            onPress={handleMarkDone}
            disabled={collection.pages.length === 0 || markingDone}
            testID="mark-done-button"
          >
            <Text style={styles.doneButtonText}>{markingDone ? 'Marking done...' : 'Mark done'}</Text>
          </Pressable>
        </>
      ) : (
        <Text style={styles.statusText} testID="collection-status">
          Status: {collection.status}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  loading: {
    marginTop: 24,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    margin: 16,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    // Reserves room for the fixed scanButton/doneButton row rendered below
    // this ScrollView so the last page's reorder buttons are never obscured
    // by (or mistaken for) those fixed controls.
    paddingBottom: 140,
  },
  empty: {
    textAlign: 'center',
    color: '#666',
    fontSize: 14,
    marginTop: 24,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  thumbnailPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: '#eee',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbnailPlaceholderText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#999',
  },
  rowInfo: {
    flex: 1,
    marginLeft: 12,
  },
  rowCaption: {
    fontSize: 16,
    fontWeight: '600',
  },
  rowSubtitle: {
    marginTop: 2,
    fontSize: 13,
    color: '#666',
  },
  reorderButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  reorderButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: '#eee',
  },
  reorderButtonDisabled: {
    opacity: 0.3,
  },
  reorderButtonText: {
    fontSize: 13,
    fontWeight: '600',
  },
  error: {
    marginHorizontal: 16,
    marginBottom: 8,
    fontSize: 14,
    color: '#D93025',
    textAlign: 'center',
  },
  failedBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#FDECEA',
  },
  failedBannerText: {
    fontSize: 13,
    color: '#8C1D18',
  },
  failedBannerDismiss: {
    marginTop: 8,
    fontSize: 13,
    fontWeight: '600',
    color: '#8C1D18',
    textAlign: 'right',
  },
  scanButton: {
    marginHorizontal: 16,
    marginTop: 16,
    backgroundColor: '#1D76DB',
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  scanButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  doneButton: {
    margin: 16,
    backgroundColor: '#eee',
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  doneButtonText: {
    color: '#1D76DB',
    fontSize: 16,
    fontWeight: '600',
  },
  statusText: {
    margin: 16,
    textAlign: 'center',
    fontSize: 14,
    color: '#666',
  },
});
