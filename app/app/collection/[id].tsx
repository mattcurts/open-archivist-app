import { useLocalSearchParams } from 'expo-router';

import CollectionDetailScreen from '../../src/screens/CollectionDetailScreen';

export default function CollectionDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CollectionDetailScreen collectionId={id} />;
}
