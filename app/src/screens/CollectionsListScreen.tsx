import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import { type Collection, createCollection, listOpenCollections } from '../api/collections';
import { getNickname } from '../identity/nickname';

export default function CollectionsListScreen() {
  const router = useRouter();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  // Reload on every focus: collections are shared, and get closed or created
  // while this screen is in the background.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      listOpenCollections()
        .then((data) => {
          if (cancelled) return;
          setCollections(data);
          setError(null);
        })
        .catch(() => {
          if (cancelled) return;
          setError("Couldn't load collections - please try again.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, [])
  );

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setCreating(true);
    try {
      const nickname = (await getNickname()) ?? 'unknown';
      const collection = await createCollection(trimmed, nickname);
      setModalVisible(false);
      setNewName('');
      router.push(`/collection/${collection.id}`);
    } catch {
      setError("Couldn't create the collection - please try again.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <View style={styles.container}>
      {error && (
        <Text style={styles.error} testID="collections-error">
          {error}
        </Text>
      )}
      {loading ? (
        <ActivityIndicator testID="collections-loading" style={styles.loading} />
      ) : (
        <FlatList
          testID="collections-list"
          data={collections}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <Text style={styles.empty}>No open collections yet - create one to get started.</Text>
          }
          renderItem={({ item }) => (
            <Pressable
              style={styles.row}
              onPress={() => router.push(`/collection/${item.id}`)}
              testID={`collection-row-${item.id}`}
            >
              <Text style={styles.rowTitle}>{item.name}</Text>
              <Text style={styles.rowSubtitle}>Started by {item.created_by}</Text>
            </Pressable>
          )}
        />
      )}
      <Pressable
        style={styles.newButton}
        onPress={() => setModalVisible(true)}
        accessibilityRole="button"
        accessibilityLabel="New collection"
        testID="new-collection-button"
      >
        <Text style={styles.newButtonText}>New collection</Text>
      </Pressable>

      {modalVisible && (
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Name this collection</Text>
            <TextInput
              style={styles.input}
              value={newName}
              onChangeText={setNewName}
              placeholder="e.g. Grandma's photo album"
              autoFocus
              maxLength={200}
              testID="new-collection-name-input"
            />
            <View style={styles.modalButtons}>
              <Pressable
                style={styles.modalButtonSecondary}
                onPress={() => {
                  setModalVisible(false);
                  setNewName('');
                }}
                testID="new-collection-cancel"
              >
                <Text style={styles.modalButtonSecondaryText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalButtonPrimary, !newName.trim() && styles.buttonDisabled]}
                onPress={handleCreate}
                disabled={!newName.trim() || creating}
                testID="new-collection-create"
              >
                <Text style={styles.modalButtonPrimaryText}>
                  {creating ? 'Creating...' : 'Create'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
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
  listContent: {
    padding: 16,
  },
  empty: {
    marginTop: 24,
    textAlign: 'center',
    color: '#666',
    fontSize: 14,
  },
  row: {
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  rowTitle: {
    fontSize: 17,
    fontWeight: '600',
  },
  rowSubtitle: {
    marginTop: 4,
    fontSize: 13,
    color: '#666',
  },
  error: {
    margin: 16,
    fontSize: 14,
    color: '#D93025',
    textAlign: 'center',
  },
  newButton: {
    margin: 16,
    backgroundColor: '#1D76DB',
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  newButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  modalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  modalCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 16,
    gap: 12,
  },
  modalButtonSecondary: {
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  modalButtonSecondaryText: {
    fontSize: 16,
    color: '#666',
  },
  modalButtonPrimary: {
    backgroundColor: '#1D76DB',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  modalButtonPrimaryText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});
